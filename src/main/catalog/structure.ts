/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

// Catalog service — org structure (MIGRATION_WORKSPACE_PLAN.md §6.1, W-1).
// The one place that reads business groups and environments. Every other
// module asks here instead of calling /hierarchy or /environments itself.
//
// A read is served, in order, from:
//   1. the call already in flight for the same org (single-flight),
//   2. session memory (cleared on login),
//   3. the DB snapshot (catalog_objects, module 'structure'), when auto-sync is
//      off or the snapshot is younger than AUTO_SYNC_FRESH_MS,
//   4. live REST — the bare /hierarchy plus /environments per BG, never the
//      enriched org-detail fetch (that stays in Access Management's reconcile).
// Every read logs `catalog structure <role> source=memory|db|live`.

import { sessionExpired } from '../anypoint/authenticate'
import { authedGet, httpStatusOf, paginate, requireSession } from '../anypoint/httpClient'
import { logError, logInfo } from '../logging/logger'
import {
  getCatalogObjects,
  getCatalogRefresh,
  replaceCatalogUnit,
  upsertCatalogObject,
  type CatalogObjectRow,
  type OrgRole
} from '../db/repositories/catalog'

export interface CatalogBusinessGroup {
  id: string
  name: string
  parentId?: string
}

export interface CatalogEnvironment {
  id: string
  name: string
  bgId: string
  type?: string
  isProduction?: boolean
}

export interface OrgStructure {
  orgRole: OrgRole
  rootId: string
  // Root first, then by name.
  businessGroups: CatalogBusinessGroup[]
  environments: CatalogEnvironment[]
  refreshedAt: Date
  // Where this snapshot was read from this session (memory hits keep it).
  loadedFrom: 'db' | 'live'
}

const MODULE = 'structure'
const BG = 'business_group'
const ENV = 'environment'
const AUTO_SYNC_FRESH_MS = 10 * 60 * 1000
const ENV_FETCH_CONCURRENCY = 4

// §6.4 auto-sync toggle. On: the first read after login goes live unless the
// snapshot is fresh. Off: the DB snapshot is used whenever there is one.
let autoSync = true

export function setAutoSync(on: boolean): void {
  autoSync = on
}

export function isAutoSync(): boolean {
  return autoSync
}

const memory = new Map<OrgRole, { rootId: string; value: OrgStructure }>()
const inflight = new Map<OrgRole, { rootId: string; live: boolean; promise: Promise<OrgStructure> }>()
// Bumped on login so a read started before it can't repopulate memory after.
const generation: Record<OrgRole, number> = { source: 0, target: 0 }
let dbWarned = false

export function clearCatalogSession(orgRole: OrgRole): void {
  generation[orgRole]++
  memory.delete(orgRole)
  inflight.delete(orgRole)
}

export async function structure(orgRole: OrgRole, opts?: { refresh?: boolean }): Promise<OrgStructure> {
  const rootId = requireSession(orgRole).orgId
  const refresh = opts?.refresh ?? false

  const hit = memory.get(orgRole)
  if (!refresh && hit?.rootId === rootId) {
    logInfo(`catalog structure ${orgRole} source=memory`, orgRole)
    return hit.value
  }
  const running = inflight.get(orgRole)
  if (running?.rootId === rootId && (!refresh || running.live)) return running.promise

  const gen = generation[orgRole]
  // An explicit refresh only joins another explicit refresh, never a read
  // that may be served from the DB.
  const live = refresh
  const promise = load(orgRole, rootId, refresh)
    .then((value) => {
      if (generation[orgRole] === gen) memory.set(orgRole, { rootId, value })
      return value
    })
    .finally(() => {
      if (inflight.get(orgRole)?.promise === promise) inflight.delete(orgRole)
    })
  inflight.set(orgRole, { rootId, live, promise })
  return promise
}

async function load(orgRole: OrgRole, rootId: string, refresh: boolean): Promise<OrgStructure> {
  if (!refresh) {
    const stored = await readDb(orgRole, rootId)
    if (stored && (!autoSync || Date.now() - stored.refreshedAt.getTime() < AUTO_SYNC_FRESH_MS)) {
      logInfo(`catalog structure ${orgRole} source=db (${stored.businessGroups.length} BGs, ${stored.environments.length} envs)`, orgRole)
      return stored
    }
  }
  const value = await readLive(orgRole, rootId)
  await dbWrite(() =>
    replaceCatalogUnit(
      { orgRole, orgId: rootId, module: MODULE, unitKey: '', categories: [BG, ENV] },
      toRows(value),
      value.refreshedAt
    )
  )
  logInfo(`catalog structure ${orgRole} source=live (${value.businessGroups.length} BGs, ${value.environments.length} envs)`, orgRole)
  return value
}

// ---------------------------------------------------------------------------
// Live read
// ---------------------------------------------------------------------------

function childrenOf(node: Record<string, unknown>): Record<string, unknown>[] {
  const children = node.subOrganizations ?? node.subOrgs ?? node.organizations ?? node.children
  return Array.isArray(children) ? (children as Record<string, unknown>[]).filter((c) => c && typeof c === 'object') : []
}

async function readLive(orgRole: OrgRole, rootId: string): Promise<OrgStructure> {
  const tree = (await authedGet(orgRole, `/accounts/api/organizations/${rootId}/hierarchy`)) as Record<string, unknown>
  const businessGroups: CatalogBusinessGroup[] = []
  const walk = (node: Record<string, unknown>, parentId?: string): void => {
    const id = String(node.id ?? '')
    if (!id) return
    businessGroups.push({ id, name: String(node.name ?? id), parentId })
    for (const child of childrenOf(node)) walk(child, id)
  }
  walk(tree)

  const environments: CatalogEnvironment[] = []
  const seen = new Set<string>()
  const queue = [...businessGroups]
  let unreadable = 0
  let firstDenied: unknown
  const worker = async (): Promise<void> => {
    for (let bg = queue.shift(); bg; bg = queue.shift()) {
      let list: Record<string, unknown>[]
      try {
        list = await paginate(orgRole, `/accounts/api/organizations/${bg.id}/environments`, {}, 100)
      } catch (err) {
        // Users often can't see every business group: a 401 that survived the
        // token refresh, a 403 or a 404 lists that BG with no environments.
        // An expired session, or anything else (rate limit exhausted, 5xx,
        // network), fails the refresh and keeps the previous snapshot.
        const status = httpStatusOf(err)
        if ((status === 401 || status === 403 || status === 404) && !sessionExpired(orgRole)) {
          logError(`catalog: environments of business group ${bg.name} not readable (HTTP ${status}) — listed with none`, orgRole)
          unreadable++
          firstDenied ??= err
          continue
        }
        throw err
      }
      for (const env of list) {
        const id = String(env.id ?? '')
        // A parent's list can include its children's environments.
        const owner = String(env.organizationId ?? bg.id)
        if (!id || owner !== bg.id || seen.has(id)) continue
        seen.add(id)
        environments.push({
          id,
          name: String(env.name ?? id),
          bgId: bg.id,
          type: typeof env.type === 'string' ? env.type : undefined,
          isProduction: typeof env.isProduction === 'boolean' ? env.isProduction : undefined
        })
      }
    }
  }
  await Promise.all(Array.from({ length: ENV_FETCH_CONCURRENCY }, worker))
  // Not one BG readable: more likely the session than permissions.
  if (unreadable === businessGroups.length && firstDenied) throw firstDenied

  return sorted({ orgRole, rootId, businessGroups, environments, refreshedAt: new Date(), loadedFrom: 'live' })
}

function sorted(s: OrgStructure): OrgStructure {
  const byName = (a: { name: string }, b: { name: string }): number => a.name.localeCompare(b.name)
  return {
    ...s,
    businessGroups: [...s.businessGroups].sort((a, b) => (a.id === s.rootId ? -1 : b.id === s.rootId ? 1 : byName(a, b))),
    environments: [...s.environments].sort(byName)
  }
}

// ---------------------------------------------------------------------------
// DB snapshot
// ---------------------------------------------------------------------------

// The DB is optional (persistence can be declined); without it the catalog
// still works from memory and live reads.
async function dbWrite(fn: () => Promise<void>): Promise<void> {
  try {
    await fn()
  } catch (err) {
    warnDb(err)
  }
}

function warnDb(err: unknown): void {
  if (dbWarned) return
  dbWarned = true
  logError(`catalog: DB snapshot unavailable (${(err as Error).message}) — reading live, nothing saved`)
}

async function readDb(orgRole: OrgRole, rootId: string): Promise<OrgStructure | undefined> {
  try {
    const refresh = await getCatalogRefresh(orgRole, rootId, MODULE, '')
    if (!refresh) return undefined
    const rows = await getCatalogObjects({ orgRole, orgId: rootId, module: MODULE, categories: [BG, ENV] })
    const businessGroups: CatalogBusinessGroup[] = []
    const environments: CatalogEnvironment[] = []
    for (const r of rows) {
      if (r.category === BG) {
        businessGroups.push({ id: r.objectId, name: r.name ?? r.objectId, parentId: r.parentObjectId ?? undefined })
      } else {
        const summary = (r.summary ?? {}) as { type?: string; isProduction?: boolean }
        environments.push({
          id: r.objectId,
          name: r.name ?? r.objectId,
          bgId: r.bgId ?? '',
          type: summary.type,
          isProduction: summary.isProduction
        })
      }
    }
    if (!businessGroups.some((g) => g.id === rootId)) return undefined
    return sorted({ orgRole, rootId, businessGroups, environments, refreshedAt: refresh.refreshedAt, loadedFrom: 'db' })
  } catch (err) {
    warnDb(err)
    return undefined
  }
}

function bgRow(orgRole: OrgRole, rootId: string, bg: CatalogBusinessGroup, at: Date): CatalogObjectRow {
  return {
    orgRole,
    orgId: rootId,
    module: MODULE,
    category: BG,
    objectId: bg.id,
    bgId: bg.id,
    parentObjectId: bg.parentId ?? null,
    name: bg.name,
    naturalKey: bg.name.toLowerCase(),
    fetchedAt: at
  }
}

function envRow(orgRole: OrgRole, rootId: string, env: CatalogEnvironment, at: Date): CatalogObjectRow {
  return {
    orgRole,
    orgId: rootId,
    module: MODULE,
    category: ENV,
    objectId: env.id,
    bgId: env.bgId,
    envId: env.id,
    parentObjectId: env.bgId,
    name: env.name,
    naturalKey: env.name.toLowerCase(),
    summary: { type: env.type, isProduction: env.isProduction },
    fetchedAt: at
  }
}

function toRows(s: OrgStructure): CatalogObjectRow[] {
  return [
    ...s.businessGroups.map((g) => bgRow(s.orgRole, s.rootId, g, s.refreshedAt)),
    ...s.environments.map((e) => envRow(s.orgRole, s.rootId, e, s.refreshedAt))
  ]
}

// ---------------------------------------------------------------------------
// Write-through (§6.2): objects the tool creates go straight into memory and
// the DB, so the next mapping sees them without a re-read.
// ---------------------------------------------------------------------------

export async function recordCreatedBusinessGroup(orgRole: OrgRole, bg: CatalogBusinessGroup): Promise<void> {
  const rootId = requireSession(orgRole).orgId
  const hit = memory.get(orgRole)
  if (hit?.rootId === rootId && !hit.value.businessGroups.some((g) => g.id === bg.id)) {
    hit.value = sorted({ ...hit.value, businessGroups: [...hit.value.businessGroups, bg] })
  }
  await dbWrite(() => upsertCatalogObject(bgRow(orgRole, rootId, bg, new Date())))
  logInfo(`catalog: recorded new business group ${bg.name}`, orgRole)
  await recordEnvironmentsOf(orgRole, bg)
}

// Anypoint creates a new business group's environments itself (Design,
// Sandbox): read them now, so later steps of the same run pair with them. A
// failed read only logs; the next ↻ refresh picks them up.
async function recordEnvironmentsOf(orgRole: OrgRole, bg: CatalogBusinessGroup): Promise<void> {
  let list: Record<string, unknown>[]
  try {
    list = await paginate(orgRole, `/accounts/api/organizations/${bg.id}/environments`, {}, 100)
  } catch (err) {
    logError(`catalog: environments of new business group ${bg.name} not read: ${(err as Error).message} — use ↻ to refresh`, orgRole)
    return
  }
  for (const env of list) {
    const id = String(env.id ?? '')
    if (!id || String(env.organizationId ?? bg.id) !== bg.id) continue
    await recordCreatedEnvironment(orgRole, {
      id,
      name: String(env.name ?? id),
      bgId: bg.id,
      type: typeof env.type === 'string' ? env.type : undefined,
      isProduction: typeof env.isProduction === 'boolean' ? env.isProduction : undefined
    })
  }
}

export async function recordCreatedEnvironment(orgRole: OrgRole, env: CatalogEnvironment): Promise<void> {
  const rootId = requireSession(orgRole).orgId
  const hit = memory.get(orgRole)
  if (hit?.rootId === rootId && !hit.value.environments.some((e) => e.id === env.id)) {
    hit.value = sorted({ ...hit.value, environments: [...hit.value.environments, env] })
  }
  await dbWrite(() => upsertCatalogObject(envRow(orgRole, rootId, env, new Date())))
  logInfo(`catalog: recorded new environment ${env.name}`, orgRole)
}

// ---------------------------------------------------------------------------
// Source → target mapping
// ---------------------------------------------------------------------------

// "test3 / Design (42), test3 / Sandbox (23)": where source grants with no
// target counterpart point, by name, most first. Names come from the source
// snapshot in memory (bgMap / envMap have just loaded it), else the ids.
// No ';' (reconcile's detail splits fields on it).
export function describePlaces(refs: { org?: string; envId?: string }[]): string {
  const s = memory.get('source')?.value
  const bgName = new Map((s?.businessGroups ?? []).map((g) => [g.id, g.name]))
  const envName = new Map((s?.environments ?? []).map((e) => [e.id, e.name]))
  const counts = new Map<string, number>()
  for (const r of refs) {
    const bg = r.org ? (bgName.get(r.org) ?? `business group ${r.org}`) : 'no business group'
    const key = r.envId ? `${bg} / ${envName.get(r.envId) ?? `environment ${r.envId}`}` : bg
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  const list = [...counts].sort((a, b) => b[1] - a[1])
  const shown = list.slice(0, 10).map(([k, n]) => `${k} (${n})`).join(', ')
  return (list.length > 10 ? `${shown}, +${list.length - 10} more` : shown).replace(/;/g, ',')
}

export interface BusinessGroupPairing {
  sourceGroups: CatalogBusinessGroup[]
  // source BG id -> target BG, for the mapped ones
  targetFor: Map<string, CatalogBusinessGroup>
  // source BG id -> target BG id
  orgIdMapping: Map<string, string>
}

// The one pairing rule: roots always pair up (their names may differ); the
// rest match by name, case-insensitive. Unmapped source groups are absent
// from the maps. Pure, so a caller that has just read fresh lists (Access
// Management's business group reconcile) can pair them without a re-read.
export function pairBusinessGroups(
  source: { rootId: string; groups: CatalogBusinessGroup[] },
  target: { rootId: string; groups: CatalogBusinessGroup[] }
): BusinessGroupPairing {
  const targetByName = new Map(target.groups.map((g) => [g.name.toLowerCase(), g]))
  const targetRoot = target.groups.find((g) => g.id === target.rootId) ?? { id: target.rootId, name: 'Root organization' }
  const targetFor = new Map<string, CatalogBusinessGroup>()
  for (const g of source.groups) {
    const t = g.id === source.rootId ? targetRoot : targetByName.get(g.name.toLowerCase())
    if (t) targetFor.set(g.id, t)
  }
  return {
    sourceGroups: source.groups,
    targetFor,
    orgIdMapping: new Map([...targetFor].map(([s, t]) => [s, t.id]))
  }
}

export async function bgMap(): Promise<BusinessGroupPairing> {
  const [source, target] = await Promise.all([structure('source'), structure('target')])
  return pairBusinessGroups(
    { rootId: source.rootId, groups: source.businessGroups },
    { rootId: target.rootId, groups: target.businessGroups }
  )
}

// `${sourceBgId}:${sourceEnvId}` -> target env id, matched by name inside the
// mapped target BG.
export async function envMap(): Promise<Map<string, string>> {
  const [{ orgIdMapping }, source, target] = await Promise.all([bgMap(), structure('source'), structure('target')])
  const targetEnvByKey = new Map(target.environments.map((e) => [`${e.bgId}:${e.name.toLowerCase()}`, e.id]))
  const result = new Map<string, string>()
  for (const env of source.environments) {
    const targetBg = orgIdMapping.get(env.bgId)
    const targetEnvId = targetBg ? targetEnvByKey.get(`${targetBg}:${env.name.toLowerCase()}`) : undefined
    if (targetEnvId) result.set(`${env.bgId}:${env.id}`, targetEnvId)
  }
  return result
}
