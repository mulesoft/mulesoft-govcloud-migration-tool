/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { authedGet, authedPatch, authedPost, authedPut, httpStatusOf, paginate, requireSession } from './httpClient'
import { fetchInventory, fetchOpenInvites, InventoryCategoryKey, InventoryItem, roleNames, type OpenInvite } from './inventory'
import { logInfo } from '../logging/logger'
import { bgMap, describePlaces, envMap, recordCreatedBusinessGroup, recordCreatedEnvironment, structure, type OrgStructure } from '../catalog/structure'
import { buildEntitlementsForCreate, getPath, isEntitlementsPermissionError } from './businessGroupEntitlements'
import { getObjectMigrationMappingsForCategory, upsertObjectMigrationMapping } from '../db/repositories/objectMigrationMapping'
import type { StepDetails, StepDetailSection } from '../../shared/workspaceTypes'
import { BG_CREATE_ENTITLEMENTS, type BgCreateOverrides } from '../../shared/businessGroupCreate'

export interface ReplicateArgs {
  category: InventoryCategoryKey
  // Workspace Execute (W-4e): act only on these source ids. Others are left
  // alone (no create, no top-up, no result). Omitted = the whole category.
  sourceIds?: string[]
  // Business groups: entitlement values saved on the Plan drawer, by source BG id, sent instead of the source's.
  businessGroupOverrides?: Map<string, BgCreateOverrides>
}

type Only = ReadonlySet<string> | undefined
const outside = (only: Only, sourceId: string): boolean => only !== undefined && !only.has(sourceId)

export type ReplicateItemStatus = 'created' | 'invited' | 'updated' | 'skipped_exists' | 'skipped_unsupported' | 'failed'

export interface ReplicateItemResult {
  sourceId: string
  name: string
  status: ReplicateItemStatus
  targetId?: string
  // The one-line summary (the step's message).
  detail?: string
  // The full account, for the step's drawer: names, not counts.
  details?: StepDetails
}

export interface ReplicateResult {
  category: InventoryCategoryKey
  items: ReplicateItemResult[]
}

// Step details (StepDetails) name things the way the Anypoint UI does.
interface Names {
  source: OrgStructure
  target: OrgStructure
}

async function names(): Promise<Names> {
  const [source, target] = await Promise.all([structure('source'), structure('target')])
  return { source, target }
}

// "Root org › Business group / Environment"; the root org alone for the root.
export function placeName(s: OrgStructure, ref: { org?: string; envId?: string }): string {
  const bg = (id: string): string => s.businessGroups.find((g) => g.id === id)?.name ?? `business group ${id}`
  const root = bg(s.rootId)
  const where = !ref.org || ref.org === s.rootId ? root : `${root} › ${bg(ref.org)}`
  if (!ref.envId) return where
  return `${where} / ${s.environments.find((e) => e.id === ref.envId)?.name ?? `environment ${ref.envId}`}`
}

const roleName = (id: string): string => roleNames.get(id) ?? `role ${id}`

// Role names come with role groups' roles (inventory). Teams carry only ids, so when no role group was read yet, try
// the org's role list. Not confirmed via HAR: unreadable leaves "role <id>".
async function ensureRoleNames(): Promise<void> {
  if (roleNames.size > 0) return
  try {
    const roles = await paginate('source', `/accounts/api/organizations/${requireSession('source').orgId}/roles`, {}, 500)
    for (const role of roles) if (role.role_id && role.name) roleNames.set(String(role.role_id), String(role.name))
  } catch {
    // keep the ids
  }
}

// Entries grouped by where they apply: "Root › BG / Env: A, B". No org: "Not tied to a business group".
function byPlace(entries: { name: string; ref: { org?: string; envId?: string } }[], s: OrgStructure): string[] {
  const groups = new Map<string, Set<string>>()
  for (const e of entries) {
    const place = e.ref.org ? placeName(s, e.ref) : 'Not tied to a business group'
    groups.set(place, (groups.get(place) ?? new Set()).add(e.name))
  }
  return [...groups]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([place, list]) => `${place}: ${[...list].sort((a, b) => a.localeCompare(b)).join(', ')}`)
}

function section(title: string, kind: StepDetailSection['kind'], items: string[], note?: string, count = items.length): StepDetailSection[] {
  return items.length > 0 ? [{ title: `${title} (${count})`, kind, items, ...(note ? { note } : {}) }] : []
}

// Role grants by place; `s` is the org whose ids the entries carry.
function rolesSection(title: string, kind: StepDetailSection['kind'], entries: TeamRoleEntry[], s: OrgStructure, note?: string): StepDetailSection[] {
  const items = byPlace(entries.map((e) => ({ name: roleName(e.role_id), ref: e.context_params })), s)
  return section(title, kind, items, note, entries.length)
}

const errorSection = (errors: string[], note = 'Fix the cause, then re-plan and run again.'): StepDetailSection[] =>
  section('Error', 'manual', errors, note)

const MISSING_PLACE_NOTE =
  "Those business groups or environments aren't in the target yet: not migrated, or their step failed. Migrate them " +
  'first, then sync, re-plan and run again; these are added then.'

function childrenOf(node: Record<string, unknown>): Record<string, unknown>[] {
  const children =
    (node.subOrganizations as unknown[]) ??
    (node.subOrgs as unknown[]) ??
    (node.organizations as unknown[]) ??
    (node.children as unknown[])
  return Array.isArray(children) ? (children as Record<string, unknown>[]) : []
}

// Confirmed real request body (Postman "Create Organization") — no saved
// example response exists, so the created id is read defensively from
// whichever of these keys the live response actually uses.
// "Load balancers: 2 (source 4, changed in the plan)" for each entitlement a create sent.
function entitlementItems(sent: Record<string, unknown>, sourceRaw: Record<string, unknown>, overrides: BgCreateOverrides): string[] {
  return BG_CREATE_ENTITLEMENTS.filter((f) => getPath(sent, f.path) !== undefined).map((f) => {
    const value = getPath(sent, f.path)
    const shown = typeof value === 'boolean' ? (value ? 'yes' : 'no') : String(value)
    if (!(f.path in overrides)) return `${f.label}: ${shown}`
    const was = getPath(sourceRaw, `entitlements.${f.path}`)
    return `${f.label}: ${shown} (source ${typeof was === 'boolean' ? (was ? 'yes' : 'no') : String(was ?? 0)}, changed in the plan)`
  })
}

// 400s from the target parent not having the capacity asked for, e.g. load balancers or network connections.
const CAPACITY_ERROR = /quota|exceed|insufficient|not enough|available|capacity|cannot assign|greater than/i

async function replicateBusinessGroups(only?: Only, overridesById: Map<string, BgCreateOverrides> = new Map()): Promise<ReplicateItemResult[]> {
  const source = requireSession('source')
  const target = requireSession('target')

  const sourceTree = (await authedGet(
    'source',
    `/accounts/api/organizations/${source.orgId}/hierarchy`
  )) as Record<string, unknown>
  const targetTree = (await authedGet(
    'target',
    `/accounts/api/organizations/${target.orgId}/hierarchy`
  )) as Record<string, unknown>

  // The hierarchy tree's nodes only carry id/name — entitlements/capacity
  // live on the full org-detail object fetchInventory's business_groups
  // category already resolves (GET .../organizations/{id}, same source
  // reconcile.ts reads for drift display). Map by id so each hierarchy node
  // being created can look up its own source capacity.
  const sourceGroupsById = new Map(
    (await fetchInventory({ label: 'source', category: 'business_groups' })).items.map((g) => [g.id, g.raw])
  )

  const existingByName = new Map<string, string>()
  function indexExisting(node: Record<string, unknown>): void {
    existingByName.set(String(node.name ?? '').toLowerCase(), String(node.id ?? ''))
    for (const child of childrenOf(node)) indexExisting(child)
  }
  indexExisting(targetTree)

  const results: ReplicateItemResult[] = []
  const n = await names()

  // Paths are "Root › Parent › Group", by name, in each org. No targetParentId: the parent isn't in the target.
  async function walk(node: Record<string, unknown>, targetParentId: string | undefined, path: { source: string; target: string; parent: string }): Promise<void> {
    for (const child of childrenOf(node)) {
      const name = String(child.name ?? child.id ?? 'Unnamed business group')
      const sourceId = String(child.id ?? '')
      const existingId = existingByName.get(name.toLowerCase())
      const here = { source: `${path.source} › ${name}`, target: `${path.target} › ${name}`, parent: name }

      if (existingId) {
        results.push({ sourceId, name, status: 'skipped_exists', targetId: existingId, detail: 'already exists in target', details: { source: here.source, target: here.target, sections: [] } })
        await walk(child, existingId, here)
        continue
      }
      // Not in the target and not in this run: its sub-groups have no parent to go under.
      if (outside(only, sourceId)) {
        await walk(child, undefined, here)
        continue
      }
      if (!targetParentId) {
        results.push({
          sourceId,
          name,
          status: 'failed',
          detail: `not created: its parent business group "${path.parent}" isn't in the target`,
          details: {
            source: here.source,
            target: here.target,
            sections: errorSection(
              [`Its parent business group "${path.parent}" isn't in the target: its step failed, or it wasn't selected.`],
              `Fix "${path.parent}" first (see its step), then re-plan and run again.`
            )
          }
        })
        await walk(child, undefined, here)
        continue
      }

      const sourceRaw = sourceGroupsById.get(sourceId) ?? {}
      const overrides = overridesById.get(sourceId) ?? {}
      const sourceEntitlements = buildEntitlementsForCreate(sourceRaw, overrides)
      // Retry without entitlements only if the target identity can't set them at all.
      const attempts = sourceEntitlements ? [sourceEntitlements, undefined] : [undefined]

      let lastError = ''
      let createdId: string | undefined
      let sentEntitlements = false
      let lastSent: Record<string, unknown> | undefined
      for (const entitlements of attempts) {
        lastSent = entitlements
        try {
          const created = (await authedPost('target', '/accounts/api/organizations', {
            name,
            parentOrganizationId: targetParentId,
            ownerId: target.userId,
            ...(entitlements ? { entitlements } : {})
          })) as Record<string, unknown>
          createdId = String(created.id ?? created.organizationId ?? '')
          sentEntitlements = Boolean(entitlements)
          lastError = ''
          break
        } catch (err) {
          lastError = (err as Error).message
          if (!entitlements || !isEntitlementsPermissionError(lastError)) break
        }
      }

      if (lastError) {
        const capacity = Boolean(lastSent) && CAPACITY_ERROR.test(lastError)
        const sections = [
          ...errorSection(
            [lastError],
            capacity
              ? "The target parent business group doesn't have that much to give. On the Plan stage, open this step and lower the entitlements in Create request (it shows what the parent has free), or raise the parent's in the target. Then run again."
              : undefined
          ),
          ...section('Entitlements asked for', 'info', lastSent ? entitlementItems(lastSent, sourceRaw, overrides) : [])
        ]
        results.push({ sourceId, name, status: 'failed', detail: lastError, details: { source: here.source, target: here.target, sections } })
        await walk(child, undefined, here)
        continue
      }

      const fellBack = Boolean(sourceEntitlements) && !sentEntitlements
      results.push({
        sourceId,
        name,
        status: 'created',
        targetId: createdId || undefined,
        detail: fellBack ? 'created without entitlements — target identity cannot set them; inherited parent capacity' : undefined,
        details: {
          source: here.source,
          target: here.target,
          sections: fellBack
            ? section(
                'Entitlements not copied',
                'manual',
                ['Created without its own entitlements (vCores, load balancers, static IPs and so on): it shares its parent\'s capacity.'],
                "The signed-in target user can't set entitlements. If this business group needs its own, set them on it in the target's Access Management."
              )
            : sentEntitlements && sourceEntitlements
              ? section('Entitlements sent', 'done', entitlementItems(sourceEntitlements, sourceRaw, overrides))
              : []
        }
      })
      if (fellBack) logInfo(`business group "${name}" created without entitlements`, 'target')
      // Write-through so environments/teams in the same run map onto it.
      if (createdId) await recordCreatedBusinessGroup('target', { id: createdId, name, parentId: targetParentId })
      await walk(child, createdId || targetParentId, here)
    }
  }

  const root = { source: placeName(n.source, {}), target: placeName(n.target, {}), parent: placeName(n.source, {}) }
  await walk(sourceTree, target.orgId, root)
  if (!outside(only, source.orgId)) results.push(await syncRootOrgSettings(sourceGroupsById.get(source.orgId) ?? {}))
  return results
}

interface RetentionSetting {
  retentionPeriod?: number
  effectiveFrom?: string | null
}

function retentionSettings(raw: unknown): RetentionSetting[] {
  const data = (raw as { data?: unknown } | undefined)?.data
  return Array.isArray(data) ? (data as RetentionSetting[]) : []
}

// The list mixes the setting in force (effectiveFrom null or past) with
// scheduled changes (future effectiveFrom) — pick the one in force now.
function retentionInForce(raw: unknown): number | undefined {
  const now = Date.now()
  const inForce = retentionSettings(raw)
    .filter((s) => typeof s.retentionPeriod === 'number' && (!s.effectiveFrom || Date.parse(s.effectiveFrom) <= now))
    .sort((a, b) => (a.effectiveFrom ? Date.parse(a.effectiveFrom) : 0) - (b.effectiveFrom ? Date.parse(b.effectiveFrom) : 0))
  return inForce.at(-1)?.retentionPeriod
}

function utcMidnightInDays(days: number): string {
  const d = new Date()
  d.setUTCHours(0, 0, 0, 0)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString()
}

// Session timeout and audit-log retention are root-org-only settings
// (Access Management → root org), so they are copied root → root, never to
// sub-orgs. Source values come from the root org-detail and retentionSettings
// GETs fetchInventory already made. Request shapes confirmed via browser HAR:
// PUT /accounts/api/organizations/{rootId} (full org body, sessionTimeout as a
// string) and PUT /audit/v2/organizations/{rootId}/retentionSettings
// { effectiveFrom, retentionPeriod }.
async function syncRootOrgSettings(sourceRoot: Record<string, unknown>): Promise<ReplicateItemResult> {
  const source = requireSession('source')
  const target = requireSession('target')
  const name = `${String(sourceRoot.name ?? 'Root org')} (root org settings)`
  const done: string[] = []
  const errors: string[] = []

  const sourceTimeout = sourceRoot.sessionTimeout != null ? String(sourceRoot.sessionTimeout) : undefined
  if (sourceTimeout) {
    try {
      const targetRoot = (await authedGet('target', `/accounts/api/organizations/${target.orgId}`)) as Record<string, unknown>
      if (String(targetRoot.sessionTimeout ?? '') === sourceTimeout) {
        done.push(`session timeout already ${sourceTimeout} min`)
      } else {
        const entitlements = (targetRoot.entitlements ?? {}) as Record<string, unknown>
        await authedPut('target', `/accounts/api/organizations/${target.orgId}`, {
          id: targetRoot.id,
          name: targetRoot.name,
          domain: targetRoot.domain,
          sessionTimeout: sourceTimeout,
          ownerId: targetRoot.ownerId,
          properties: targetRoot.properties ?? {},
          entitlements: { createSubOrgs: entitlements.createSubOrgs, createEnvironments: entitlements.createEnvironments }
        })
        done.push(`session timeout set to ${sourceTimeout} min`)
      }
    } catch (err) {
      errors.push(`session timeout — ${(err as Error).message}`)
    }
  }

  const sourceRetention = retentionInForce(sourceRoot.auditRetention)
  if (sourceRetention !== undefined) {
    const path = `/audit/v2/organizations/${target.orgId}/retentionSettings`
    try {
      const targetSettings = retentionSettings(await authedGet('target', path))
      const scheduled = targetSettings.find((s) => s.effectiveFrom && Date.parse(s.effectiveFrom) > Date.now())
      if (retentionInForce({ data: targetSettings }) === sourceRetention && !scheduled) {
        done.push(`log retention already ${sourceRetention} days`)
      } else if (scheduled?.retentionPeriod === sourceRetention) {
        done.push(`log retention ${sourceRetention} days already scheduled from ${scheduled.effectiveFrom?.slice(0, 10)}`)
      } else {
        // The server enforces an undocumented minimum effectiveFrom (in the
        // HAR, +7 days was rejected and +16 accepted), so try the earliest
        // date first and move later only on that specific rejection.
        let lastError = ''
        for (const days of [1, 16, 31]) {
          const effectiveFrom = utcMidnightInDays(days)
          try {
            await authedPut('target', path, { effectiveFrom, retentionPeriod: sourceRetention })
            done.push(`log retention set to ${sourceRetention} days from ${effectiveFrom.slice(0, 10)}`)
            lastError = ''
            break
          } catch (err) {
            lastError = (err as Error).message
            if (!/earlier than minimum/i.test(lastError)) break
          }
        }
        if (lastError) errors.push(`log retention — ${lastError}`)
      }
    } catch (err) {
      errors.push(`log retention — ${(err as Error).message}`)
    }
  }

  if (!sourceTimeout && sourceRetention === undefined) done.push('source root org has no session timeout or log retention to copy')
  const detail = [...done, ...errors].join('; ')
  const n = await names()
  const details: StepDetails = {
    source: placeName(n.source, {}),
    target: placeName(n.target, {}),
    sections: [...section('Root org settings', 'done', done), ...errorSection(errors)]
  }
  if (errors.length > 0) return { sourceId: source.orgId, name, status: 'failed', targetId: target.orgId, detail, details }
  const changed = done.some((d) => d.includes(' set to '))
  return { sourceId: source.orgId, name, status: changed ? 'updated' : 'skipped_exists', targetId: target.orgId, detail, details }
}

// Sync acts only on what the last reconcile left unresolved. Anything already
// exists / created / invited / differs_acknowledged is left alone. A source
// object with no mapping row yet (never reconciled) is treated as actionable.
const ACTIONABLE_STATUSES: ReadonlySet<string> = new Set(['pending', 'differs', 'failed'])

async function loadNeedsSync(category: InventoryCategoryKey): Promise<(sourceId: string) => boolean> {
  const source = requireSession('source')
  const target = requireSession('target')
  const rows = await getObjectMigrationMappingsForCategory(source.orgId, target.orgId, category)
  const statusById = new Map(rows.map((r) => [r.sourceObjectId, r.reconcileStatus]))
  return (sourceId) => {
    const status = statusById.get(sourceId)
    return status === undefined || ACTIONABLE_STATUSES.has(status)
  }
}

// Environments, teams, apps and role groups belong to a specific business
// group (their owning org_id), and ids differ between orgs. The BG mapping
// (bgMap) and the `${sourceBgId}:${sourceEnvId}` -> target env id mapping
// (envMap) come from the catalog — see catalog/structure.ts.

// Every business group has its own environments — replicate each business
// group's environments into its mapped target business group, not just the
// root org's. The per-BG env lists stay live here: this is the write path.
async function replicateEnvironments(only?: Only): Promise<ReplicateItemResult[]> {
  const [{ orgIdMapping, sourceGroups }, n] = await Promise.all([bgMap(), names()])
  const results: ReplicateItemResult[] = []
  // With a selection, only the groups its environments are in (by the
  // catalog), so a group the user can't read isn't called at all. An id the
  // catalog doesn't know yet means every group.
  const known = only && (await structure('source')).environments.filter((e) => only.has(e.id))
  const groupsOf = known && known.length === only.size ? new Set(known.map((e) => e.bgId)) : undefined

  for (const group of sourceGroups) {
    if (groupsOf && !groupsOf.has(group.id)) continue
    const targetOrgId = orgIdMapping.get(group.id)
    if (!targetOrgId) {
      results.push({
        sourceId: group.id,
        name: `${group.name} (environments)`,
        status: 'failed',
        detail: 'no matching business group in target org'
      })
      continue
    }

    let sourceEnvs: Awaited<ReturnType<typeof fetchInventory>>
    let targetEnvs: Awaited<ReturnType<typeof fetchInventory>>
    try {
      ;[sourceEnvs, targetEnvs] = await Promise.all([
        fetchInventory({ label: 'source', category: 'environments', orgId: group.id }),
        fetchInventory({ label: 'target', category: 'environments', orgId: targetOrgId })
      ])
    } catch (err) {
      // No access to this group (in either org): the other groups go on.
      const status = httpStatusOf(err)
      if (status !== 401 && status !== 403 && status !== 404) throw err
      results.push({
        sourceId: group.id,
        name: `${group.name} (environments)`,
        status: 'failed',
        detail: `environments not readable (HTTP ${status})`
      })
      continue
    }
    const existingByName = new Map(targetEnvs.items.map((e) => [e.name.toLowerCase(), e.id]))

    for (const env of sourceEnvs.items) {
      if (outside(only, env.id)) continue
      const where = (): StepDetails => ({
        source: placeName(n.source, { org: group.id, envId: env.id }),
        target: `${placeName(n.target, { org: targetOrgId })} / ${env.name}`,
        sections: []
      })
      const existingId = existingByName.get(env.name.toLowerCase())
      if (existingId) {
        results.push({ sourceId: env.id, name: env.name, status: 'skipped_exists', targetId: existingId, detail: 'already exists in target', details: where() })
        continue
      }
      const type = String(env.raw.type ?? (env.raw.isProduction ? 'production' : 'sandbox'))
      try {
        const created = (await authedPost('target', `/accounts/api/organizations/${targetOrgId}/environments`, {
          name: env.name,
          type
        })) as Record<string, unknown>
        const createdId = String(created.id ?? '') || undefined
        results.push({ sourceId: env.id, name: env.name, status: 'created', targetId: createdId, details: { ...where(), sections: section('Created', 'done', [`${type} environment`]) } })
        if (createdId) {
          await recordCreatedEnvironment('target', {
            id: createdId,
            name: env.name,
            bgId: targetOrgId,
            type,
            isProduction: type.toLowerCase() === 'production'
          })
        }
      } catch (err) {
        results.push({ sourceId: env.id, name: env.name, status: 'failed', detail: (err as Error).message, details: { ...where(), sections: errorSection([(err as Error).message]) } })
      }
    }
  }
  return results
}

export interface TeamRoleEntry {
  role_id: string
  context_params: { org: string; envId?: string }
}

// GET .../cs/.../teams/{id}/roles shape: data[] of { organization_id,
// environment_id|null, data: [{ product_id, role_ids[] }] }. Flattened to the
// POST .../teams/{id}/roles body shape (confirmed via browser HAR). role_ids
// are platform-wide, so only org/env ids need translating.
export function teamRoleEntries(raw: Record<string, unknown>): TeamRoleEntry[] {
  const blocks = Array.isArray(raw.roles) ? (raw.roles as Record<string, unknown>[]) : []
  const entries: TeamRoleEntry[] = []
  for (const block of blocks) {
    const org = block.organization_id ? String(block.organization_id) : ''
    if (!org) continue
    const envId = block.environment_id ? String(block.environment_id) : undefined
    const products = Array.isArray(block.data) ? (block.data as Record<string, unknown>[]) : []
    for (const product of products) {
      const roleIds = Array.isArray(product.role_ids) ? product.role_ids : []
      for (const roleId of roleIds) {
        entries.push({ role_id: String(roleId), context_params: envId ? { org, envId } : { org } })
      }
    }
  }
  return entries
}

export function teamRoleKey(entry: TeamRoleEntry): string {
  return [entry.role_id, entry.context_params.org, entry.context_params.envId ?? ''].join('|')
}

// Translates source role grants to target org/env ids (teams and role groups
// share the { role_id, context_params } shape). Shared with reconcile so it
// compares exactly what Sync would send.
export function mapRoleEntries(
  entries: TeamRoleEntry[],
  orgIdMapping: Map<string, string>,
  envIdMapping: Map<string, string>
): { mapped: TeamRoleEntry[]; unmapped: TeamRoleEntry[] } {
  const mapped = new Map<string, TeamRoleEntry>()
  const unmapped: TeamRoleEntry[] = []
  for (const entry of entries) {
    const { org, envId } = entry.context_params
    const targetOrg = orgIdMapping.get(org)
    const targetEnvId = envId ? envIdMapping.get(`${org}:${envId}`) : undefined
    if (!targetOrg || (envId && !targetEnvId)) {
      unmapped.push(entry)
      continue
    }
    const out: TeamRoleEntry = {
      role_id: entry.role_id,
      context_params: targetEnvId ? { org: targetOrg, envId: targetEnvId } : { org: targetOrg }
    }
    mapped.set(teamRoleKey(out), out)
  }
  return { mapped: [...mapped.values()], unmapped }
}

export function mapTeamRoles(
  raw: Record<string, unknown>,
  orgIdMapping: Map<string, string>,
  envIdMapping: Map<string, string>
): { mapped: TeamRoleEntry[]; unmapped: TeamRoleEntry[] } {
  return mapRoleEntries(teamRoleEntries(raw), orgIdMapping, envIdMapping)
}

// Assigns only the roles the target team doesn't already have, so re-runs
// never re-post existing grants. Returns what was added, what couldn't be, and a detail note, if any.
async function assignTeamRoles(
  sourceTeam: InventoryItem,
  targetOrgId: string,
  targetTeamId: string,
  targetTeamRaw: Record<string, unknown> | undefined,
  orgIdMapping: Map<string, string>,
  envIdMapping: Map<string, string>
): Promise<{ added: TeamRoleEntry[]; unmapped: TeamRoleEntry[]; note?: string }> {
  const { mapped, unmapped } = mapTeamRoles(sourceTeam.raw, orgIdMapping, envIdMapping)
  const existing = new Set((targetTeamRaw ? teamRoleEntries(targetTeamRaw) : []).map(teamRoleKey))
  const missing = mapped.filter((e) => !existing.has(teamRoleKey(e)))
  if (missing.length > 0) {
    await authedPost('target', `/accounts/api/organizations/${targetOrgId}/teams/${targetTeamId}/roles`, missing)
  }
  const note =
    unmapped.length > 0
      ? `${unmapped.length} role(s) skipped — target business group/environment not found: ${describePlaces(unmapped.map((e) => e.context_params))}`
      : undefined
  return { added: missing, unmapped, note }
}

function teamDetails(n: Names, team: InventoryItem, roles?: { added: TeamRoleEntry[]; unmapped: TeamRoleEntry[] }, errors: string[] = []): StepDetails {
  const sections = roles
    ? [
        ...rolesSection('Roles added', 'done', roles.added, n.target),
        ...rolesSection('Roles not added: business group or environment not in the target', 'manual', roles.unmapped, n.source, MISSING_PLACE_NOTE)
      ]
    : []
  if (roles && roles.added.length === 0 && roles.unmapped.length === 0) sections.push(...section('Roles', 'info', ['No roles were missing in the target.']))
  return {
    source: `${placeName(n.source, { org: String(team.raw.org_id ?? n.source.rootId) })} › team ${team.name}`,
    target: `${placeName(n.target, {})} › team ${team.name}`,
    sections: [...sections, ...errorSection(errors)]
  }
}

async function replicateTeams(only?: Only): Promise<ReplicateItemResult[]> {
  const [sourceTeams, targetTeams, { orgIdMapping }, envIdMapping, needsSync, n] = await Promise.all([
    fetchInventory({ label: 'source', category: 'teams' }),
    fetchInventory({ label: 'target', category: 'teams' }),
    bgMap(),
    envMap(),
    loadNeedsSync('teams'),
    names(),
    ensureRoleNames()
  ])
  const targetTeamById = new Map(targetTeams.items.map((t) => [t.id, t]))
  const sourceSession = requireSession('source')
  const targetSession = requireSession('target')

  const existingByName = new Map(targetTeams.items.map((t) => [t.name.toLowerCase(), t.id]))
  // Every org has a root "organization" team that new teams nest under by
  // default — fall back to the first team returned if none is tagged as such.
  const rootTeam =
    targetTeams.items.find((t) => String(t.raw.team_type ?? t.raw.type ?? '') === 'organization') ??
    targetTeams.items[0]

  const idMap = new Map<string, string>()
  const results: ReplicateItemResult[] = []
  const pending: InventoryItem[] = [...sourceTeams.items]
  let progressed = true

  while (pending.length && progressed) {
    progressed = false
    for (let i = pending.length - 1; i >= 0; i--) {
      const team = pending[i]
      // GET .../teams returns each team's upward chain as ancestor_team_ids
      // (root-first, ending with the immediate parent) — there is no
      // parent_team_id field on the read side; only the create body uses that name.
      const ancestorIds = Array.isArray(team.raw.ancestor_team_ids) ? (team.raw.ancestor_team_ids as unknown[]) : []
      const sourceParentId = ancestorIds.length > 0 ? String(ancestorIds[ancestorIds.length - 1]) : undefined
      if (sourceParentId && !idMap.has(sourceParentId)) continue

      const targetParentId = sourceParentId ? idMap.get(sourceParentId) : rootTeam?.id
      pending.splice(i, 1)
      progressed = true
      // Out of scope: untouched, but an existing one still parents in-scope children.
      if (outside(only, team.id)) {
        const existing = existingByName.get(team.name.toLowerCase())
        if (existing) idMap.set(team.id, existing)
        continue
      }

      const sourceOrgId = String(team.raw.org_id ?? sourceSession.orgId)
      const targetOrgId = orgIdMapping.get(sourceOrgId) ?? targetSession.orgId

      const existingId = existingByName.get(team.name.toLowerCase())
      if (existingId) {
        idMap.set(team.id, existingId)
        if (!needsSync(team.id)) {
          results.push({ sourceId: team.id, name: team.name, status: 'skipped_exists', targetId: existingId, detail: 'in sync (last reconcile)', details: teamDetails(n, team) })
          continue
        }
        // Exists but differs (e.g. missing permissions) — top up its roles.
        try {
          const existingTeam = targetTeamById.get(existingId)
          const roles = await assignTeamRoles(team, targetSession.orgId, existingId, existingTeam?.raw, orgIdMapping, envIdMapping)
          const summary = roles.added.length > 0 ? `${roles.added.length} role(s) added` : 'no roles missing'
          results.push({ sourceId: team.id, name: team.name, status: 'skipped_exists', targetId: existingId, detail: [summary, roles.note].filter(Boolean).join('; '), details: teamDetails(n, team, roles) })
        } catch (err) {
          const message = `roles not applied: ${(err as Error).message}`
          results.push({ sourceId: team.id, name: team.name, status: 'failed', targetId: existingId, detail: message, details: teamDetails(n, team, undefined, [message]) })
        }
        continue
      }

      let targetId = ''
      try {
        const created = (await authedPost('target', `/accounts/api/organizations/${targetOrgId}/teams`, {
          parent_team_id: targetParentId,
          team_name: team.name,
          team_type: 'internal'
        })) as Record<string, unknown>
        targetId = String(created.team_id ?? created.id ?? '')
        idMap.set(team.id, targetId)
      } catch (err) {
        results.push({ sourceId: team.id, name: team.name, status: 'failed', detail: (err as Error).message, details: teamDetails(n, team, undefined, [(err as Error).message]) })
        continue
      }

      try {
        const roles = targetId
          ? await assignTeamRoles(team, targetSession.orgId, targetId, undefined, orgIdMapping, envIdMapping)
          : undefined
        results.push({ sourceId: team.id, name: team.name, status: 'created', targetId: targetId || undefined, detail: roles?.note, details: teamDetails(n, team, roles) })
      } catch (err) {
        const message = `team created; roles not applied: ${(err as Error).message}`
        results.push({ sourceId: team.id, name: team.name, status: 'failed', targetId: targetId || undefined, detail: message, details: teamDetails(n, team, undefined, [message]) })
      }
    }
  }

  for (const team of pending) {
    if (outside(only, team.id)) continue
    results.push({
      sourceId: team.id,
      name: team.name,
      status: 'failed',
      detail: 'could not resolve parent team in target',
      details: teamDetails(n, team, undefined, ["Its parent team isn't in the target: the parent's step failed, or it wasn't selected."])
    })
  }

  return results
}

interface InviteTeam {
  team_id: string
  membership_type: string
}

// Source user's team memberships (GET .../users/{id}/teams, in raw.teams)
// translated to target team ids by team name, in the invite body shape
// confirmed via browser HAR: teams: [{ team_id, membership_type }].
// Skipped: the root "organization" team (implicit for every member) and
// memberships granted via IdP external-group mapping — those are re-derived
// from the user's SSO groups, not set directly.
function mapInviteTeams(
  user: InventoryItem,
  targetTeamIdByName: Map<string, string>
): { teams: InviteTeam[]; unmapped: string[]; external: string[] } {
  const memberships = Array.isArray(user.raw.teams) ? (user.raw.teams as Record<string, unknown>[]) : []
  const teams = new Map<string, InviteTeam>()
  const unmapped: string[] = []
  const external: string[] = []
  for (const m of memberships) {
    const name = String(m.team_name ?? '')
    if (!name || m.team_type === 'organization') continue
    if (m.is_assigned_via_external_groups === true) {
      external.push(name)
      continue
    }
    const targetTeamId = targetTeamIdByName.get(name.toLowerCase())
    if (!targetTeamId) {
      unmapped.push(name)
      continue
    }
    teams.set(targetTeamId, { team_id: targetTeamId, membership_type: String(m.membership_type ?? 'member') })
  }
  return { teams: [...teams.values()], unmapped, external }
}

interface InviteRoleGroup {
  role_group_id: string
  name: string
}

// Target role groups keyed by roleGroupMatchKey(bg, name). Header lists only
// (one call per business group) — the invite needs ids, not roles/members.
async function targetRoleGroupsByKey(): Promise<Map<string, InviteRoleGroup>> {
  const orgIds = (await structure('target')).businessGroups.map((g) => g.id)

  const byKey = new Map<string, InviteRoleGroup>()
  for (const orgId of orgIds) {
    const groups = await paginate('target', `/accounts/api/organizations/${orgId}/rolegroups`, { displayProviderId: true }, 500)
    for (const g of groups) {
      const name = String(g.name ?? '')
      const id = String(g.role_group_id ?? g.id ?? '')
      if (name && id) byKey.set(roleGroupMatchKey(String(g.org_id ?? orgId), name), { role_group_id: id, name })
    }
  }
  return byKey
}

// Source user's role groups (GET .../cs/users/{id}/rolegroups, in
// raw.roleGroups: { role_group_id, name, org_id }) translated to the target
// group with the same name in the mapped business group — invite body shape
// confirmed via browser HAR: role_groups: [{ role_group_id, name }]. Groups
// from any business group can go in the root-org invite.
function mapInviteRoleGroups(
  user: InventoryItem,
  orgIdMapping: Map<string, string>,
  targetRoleGroups: Map<string, InviteRoleGroup>
): { roleGroups: InviteRoleGroup[]; unmapped: string[]; matchedIn: { name: string; ref: { org?: string } }[]; unmappedIn: { name: string; ref: { org?: string } }[] } {
  const list = Array.isArray(user.raw.roleGroups) ? (user.raw.roleGroups as Record<string, unknown>[]) : []
  const roleGroups = new Map<string, InviteRoleGroup>()
  const unmapped: string[] = []
  // Where each group lives (target ids for matched, source ids for unmapped), for the step's details.
  const matchedIn: { name: string; ref: { org?: string } }[] = []
  const unmappedIn: { name: string; ref: { org?: string } }[] = []
  for (const rg of list) {
    const name = String(rg.name ?? '')
    if (!name) continue
    const sourceOrgId = String(rg.org_id ?? '')
    const targetOrgId = orgIdMapping.get(sourceOrgId)
    const match = targetOrgId ? targetRoleGroups.get(roleGroupMatchKey(targetOrgId, name)) : undefined
    if (!match) {
      unmapped.push(name)
      unmappedIn.push({ name, ref: { org: sourceOrgId || undefined } })
      continue
    }
    if (!roleGroups.has(match.role_group_id)) matchedIn.push({ name, ref: { org: targetOrgId } })
    roleGroups.set(match.role_group_id, match)
  }
  return { roleGroups: [...roleGroups.values()], unmapped, matchedIn, unmappedIn }
}

const IDP_TEAMS_NOTE =
  'These memberships come from an identity provider group mapped on the team (Teams › the team › External groups), ' +
  'not set on the user. The tool does not copy them: add the same group mapping to the team in the target, and the ' +
  "user gets the team when they sign in with SSO."

// 403 "Functionality not enabled": the target org doesn't allow email invites.
const INVITES_OFF_NOTE =
  "The target org doesn't allow email invites (403 Functionality not enabled). Add the user through the target's " +
  'identity provider instead (SSO sign-in creates them); the Discover › Users CSV lists who is missing. Then sync ' +
  'and run again to add their teams and role groups.'

function userDetails(
  n: Names,
  email: string,
  teamNames: { teams: InviteTeam[]; unmapped: string[]; external: string[] },
  teamNameById: Map<string, string>,
  rgs: ReturnType<typeof mapInviteRoleGroups>,
  sent: boolean,
  error?: string
): StepDetails {
  const teamItems = teamNames.teams.map(
    (t) => `${teamNameById.get(t.team_id) ?? t.team_id}${t.membership_type === 'maintainer' ? ' (maintainer)' : ''}`
  )
  const invitesOff = error !== undefined && /403|not enabled/i.test(error)
  return {
    source: `${placeName(n.source, {})} › user ${email}`,
    target: `${placeName(n.target, {})} › user ${email}`,
    sections: [
      ...(sent
        ? section('Invite sent', 'done', [email], 'The user shows as Invited in the target until they accept the email.')
        : []),
      ...section(sent ? 'Teams in the invite' : 'Teams the invite would add', sent ? 'done' : 'info', teamItems),
      ...section(sent ? 'Role groups in the invite' : 'Role groups the invite would add', sent ? 'done' : 'info', byPlace(rgs.matchedIn, n.target), undefined, rgs.matchedIn.length),
      ...section('Teams not in the target', 'manual', teamNames.unmapped, 'Migrate these teams first, then sync and add the user to them (or re-plan and run again before they accept).'),
      ...section('Role groups not in the target', 'manual', byPlace(rgs.unmappedIn, n.source), 'Migrate these role groups first, then sync, re-plan and run Role Groups again; it adds the user once they are a member.', rgs.unmappedIn.length),
      ...section('Team memberships from identity provider groups', 'manual', teamNames.external, IDP_TEAMS_NOTE),
      ...(error ? errorSection([error], invitesOff ? INVITES_OFF_NOTE : undefined) : [])
    ]
  }
}

async function replicateUsers(only?: Only): Promise<ReplicateItemResult[]> {
  const source = requireSession('source')
  const target = requireSession('target')
  const [sourceUsers, targetUsers, targetTeams, needsSync, { orgIdMapping }, targetRoleGroups, openInvites] = await Promise.all([
    fetchInventory({ label: 'source', category: 'users' }),
    fetchInventory({ label: 'target', category: 'users' }),
    fetchInventory({ label: 'target', category: 'teams' }),
    loadNeedsSync('users'),
    bgMap(),
    targetRoleGroupsByKey(),
    // Unreadable: the Discover sync's statuses still keep users with an open invite out of the run.
    fetchOpenInvites('target').catch(() => new Map<string, OpenInvite>())
  ])
  const targetTeamIdByName = new Map(targetTeams.items.map((t) => [t.name.toLowerCase(), t.id]))
  const teamNameById = new Map(targetTeams.items.map((t) => [t.id, t.name]))
  const n = await names()

  const existingEmails = new Set(
    targetUsers.items.map((u) => String(u.raw.email ?? u.detail ?? '').toLowerCase()).filter(Boolean)
  )

  const results: ReplicateItemResult[] = []
  for (const user of sourceUsers.items) {
    if (outside(only, user.id)) continue
    const email = String(user.raw.email ?? user.detail ?? '')
    if (!email) {
      results.push({ sourceId: user.id, name: user.name, status: 'failed', detail: 'source user has no email to invite' })
      continue
    }
    if (existingEmails.has(email.toLowerCase())) {
      results.push({ sourceId: user.id, name: user.name, status: 'skipped_exists', detail: 'already a member of target org' })
      continue
    }
    if (openInvites.has(email.toLowerCase())) {
      results.push({ sourceId: user.id, name: user.name, status: 'skipped_exists', detail: 'invite already pending in the target' })
      continue
    }
    if (!needsSync(user.id)) {
      results.push({ sourceId: user.id, name: user.name, status: 'skipped_exists', detail: 'in sync or invited (last reconcile)' })
      continue
    }
    const teamMap = mapInviteTeams(user, targetTeamIdByName)
    const rgMap = mapInviteRoleGroups(user, orgIdMapping, targetRoleGroups)
    try {
      // Confirmed real body shape (Postman "Invite users") is an array —
      // sent one invite per call so a single bad address doesn't fail the batch.
      const { teams, unmapped, external } = teamMap
      const { roleGroups, unmapped: unmappedRoleGroups } = rgMap
      await authedPost('target', `/accounts/api/organizations/${target.orgId}/invites`, [
        { email, teams, role_groups: roleGroups }
      ])
      // An invite is not a created user — Anypoint only writes a users/
      // user_organizations row once the invitee accepts the email. Reporting
      // this as 'created' would claim the target org already has the user
      // when it actually only has a pending invite.
      const notes = [`invite sent to ${email} with ${teams.length} team(s) and ${roleGroups.length} role group(s), pending acceptance`]
      if (unmapped.length > 0) notes.push(`teams not in target (sync Teams first): ${unmapped.join(', ')}`)
      if (unmappedRoleGroups.length > 0) notes.push(`role groups not in target (sync Role Groups first): ${unmappedRoleGroups.join(', ')}`)
      if (external.length > 0) notes.push(`via IdP group mapping, not set directly: ${external.join(', ')}`)
      const detail = notes.join('; ')
      results.push({ sourceId: user.id, name: user.name, status: 'invited', detail, details: userDetails(n, email, teamMap, teamNameById, rgMap, true) })
      // Persisted so reconcile counts the invite as done — the user won't be
      // in the target's member list until they accept.
      await upsertObjectMigrationMapping({
        sourceOrgId: source.orgId,
        targetOrgId: target.orgId,
        phase: 'access_management',
        category: 'users',
        sourceObjectId: user.id,
        sourceObjectName: user.name,
        matchKey: email.toLowerCase(),
        targetObjectId: null,
        targetObjectName: null,
        reconcileStatus: 'invited',
        detail,
        acknowledgedAt: null,
        lastReconciledAt: new Date()
      })
    } catch (err) {
      const message = (err as Error).message
      results.push({ sourceId: user.id, name: user.name, status: 'failed', detail: message, details: userDetails(n, email, teamMap, teamNameById, rgMap, false, message) })
    }
  }
  return results
}

export interface ScopeEntry {
  scope: string
  context_params?: { org?: string; envId?: string }
}

// Scopes the target rejects on PATCH .../scopes with 400 "Context parameters
// are invalid for this scope and domain" — never sent, and left out of the
// reconcile scope comparison. Confirmed live: manage:client_application.
export const UNASSIGNABLE_SCOPES: ReadonlySet<string> = new Set(['manage:client_application'])

// GovCloud scopes GovCloud Plus doesn't have (no Design Center or Flow Designer there). Confirmed by browser HAR: the
// target rejects them with 400 "invalid scope" (on the create for user-acting apps, on PATCH .../scopes otherwise), and
// one of them fails the whole request. Left out of both, and of the reconcile comparison.
export const TARGET_UNAVAILABLE_SCOPES: ReadonlySet<string> = new Set([
  'create:design_center',
  'edit:design_center',
  'view:design_center',
  'edit:flow_designer'
])
const TARGET_UNAVAILABLE_NOTE = "GovCloud Plus has no Design Center, so these scopes don't exist there and aren't sent."

export interface MappedPermissionScopes {
  mapped: ScopeEntry[]
  // source entries whose business group / environment has no target counterpart
  unmapped: ScopeEntry[]
  // source entries in UNASSIGNABLE_SCOPES
  skipped: ScopeEntry[]
  // source entries in TARGET_UNAVAILABLE_SCOPES
  notInTarget: ScopeEntry[]
}

// Translates a source app's permission scopes to target org/env ids. Shared
// with reconcile so it compares exactly what Sync would send.
export function mapPermissionScopes(
  raw: Record<string, unknown>,
  orgIdMapping: Map<string, string>,
  envIdMapping: Map<string, string>
): MappedPermissionScopes {
  const result: MappedPermissionScopes = { mapped: [], unmapped: [], skipped: [], notInTarget: [] }
  for (const entry of permissionScopeEntries(raw)) {
    if (UNASSIGNABLE_SCOPES.has(entry.scope)) {
      result.skipped.push(entry)
      continue
    }
    if (TARGET_UNAVAILABLE_SCOPES.has(entry.scope)) {
      result.notInTarget.push(entry)
      continue
    }
    const sourceOrg = entry.context_params?.org
    const sourceEnvId = entry.context_params?.envId
    // Scopes with no org context (e.g. "profile") are sent with {} as-is.
    if (!sourceOrg) {
      result.mapped.push({ scope: entry.scope, context_params: {} })
      continue
    }
    const targetOrg = orgIdMapping.get(sourceOrg)
    if (!targetOrg) {
      result.unmapped.push(entry)
      continue
    }
    if (!sourceEnvId) {
      result.mapped.push({ scope: entry.scope, context_params: { org: targetOrg } })
      continue
    }
    const targetEnvId = envIdMapping.get(`${sourceOrg}:${sourceEnvId}`)
    if (!targetEnvId) {
      result.unmapped.push(entry)
      continue
    }
    result.mapped.push({ scope: entry.scope, context_params: { org: targetOrg, envId: targetEnvId } })
  }
  return result
}

// Two kinds of connected app scopes:
// - app.raw.scopes: flat scope-name list for apps acting on behalf of a user
//   (authorization_code/password/jwt-bearer) — sent as-is in the create body.
// - app.raw.permissionScopes: org/env-scoped grants for apps acting on their
//   own behalf (client_credentials), each with context_params.org/envId —
//   assigned after create via PATCH .../scopes.
function flatScopeNames(raw: Record<string, unknown>): string[] {
  return Array.isArray(raw.scopes) ? raw.scopes.filter((s): s is string => typeof s === 'string') : []
}

// The flat scopes the create sends: the source's, less the ones the target doesn't have.
const sendableScopeNames = (raw: Record<string, unknown>): string[] =>
  flatScopeNames(raw).filter((s) => !TARGET_UNAVAILABLE_SCOPES.has(s))

export function permissionScopeEntries(raw: Record<string, unknown>): ScopeEntry[] {
  const list = Array.isArray(raw.permissionScopes) ? (raw.permissionScopes as Record<string, unknown>[]) : []
  return list.map((entry) => ({
    scope: String(entry.scope ?? ''),
    context_params: (entry.context_params as { org?: string; envId?: string } | undefined) ?? {}
  }))
}

// Confirmed (browser HAR + Postman): one PATCH on the app's owning org with
// {"scopes":[...]} covers every business group — entries carry their own
// context_params.org, so sub-org grants don't need a per-org call.
async function assignAppScopes(targetOrgId: string, targetClientId: string, entries: ScopeEntry[]): Promise<void> {
  if (entries.length === 0) return
  await authedPatch(
    'target',
    `/accounts/api/organizations/${targetOrgId}/connectedApplications/${targetClientId}/scopes`,
    { scopes: entries }
  )
}

// Create body shape confirmed for both app kinds (browser HAR). client_uri /
// policy_uri / tos_uri are only sent when the source has them set.
function buildConnectedAppCreateBody(app: InventoryItem): Record<string, unknown> {
  const raw = app.raw
  const body: Record<string, unknown> = {
    client_name: app.name,
    grant_types: Array.isArray(raw.grant_types) ? raw.grant_types : ['client_credentials'],
    redirect_uris: Array.isArray(raw.redirect_uris) ? raw.redirect_uris : [],
    scopes: sendableScopeNames(raw),
    public_keys: Array.isArray(raw.public_keys) ? raw.public_keys : [],
    audience: typeof raw.audience === 'string' && raw.audience ? raw.audience : 'internal'
  }
  for (const key of ['client_uri', 'policy_uri', 'tos_uri']) {
    if (typeof raw[key] === 'string' && raw[key]) body[key] = raw[key]
  }
  return body
}

async function replicateConnectedApps(only?: Only): Promise<ReplicateItemResult[]> {
  const target = requireSession('target')
  const [sourceApps, targetApps, { orgIdMapping }, envIdMapping, needsSync, n] = await Promise.all([
    fetchInventory({ label: 'source', category: 'connected_apps' }),
    fetchInventory({ label: 'target', category: 'connected_apps' }),
    bgMap(),
    envMap(),
    loadNeedsSync('connected_apps'),
    names()
  ])
  const where = (app: InventoryItem): Pick<StepDetails, 'source' | 'target'> => ({
    source: `${placeName(n.source, {})} › connected app ${app.name}`,
    target: `${placeName(n.target, {})} › connected app ${app.name}`
  })
  const scopeItems = (entries: ScopeEntry[], s: OrgStructure): string[] =>
    byPlace(entries.map((e) => ({ name: e.scope, ref: e.context_params ?? {} })), s)

  const existingByName = new Map(targetApps.items.map((a) => [a.name.toLowerCase(), a.id]))
  const results: ReplicateItemResult[] = []

  for (const app of sourceApps.items) {
    if (outside(only, app.id)) continue
    const existingId = existingByName.get(app.name.toLowerCase())

    // Matched + in sync at last reconcile — no create, no scopes PATCH.
    if (existingId && !needsSync(app.id)) {
      results.push({ sourceId: app.id, name: app.name, status: 'skipped_exists', targetId: existingId, detail: 'in sync (last reconcile)' })
      continue
    }

    let targetId = existingId
    let status: ReplicateItemStatus = 'skipped_exists'
    let detail: string | undefined = 'already exists in target'

    if (!existingId) {
      try {
        // app.raw never contains client_secret — it's stripped in
        // fetchConnectedApps before this data ever leaves the main process, so
        // there is nothing secret in this request body.
        const created = (await authedPost(
          'target',
          `/accounts/api/organizations/${target.orgId}/connectedApplications`,
          buildConnectedAppCreateBody(app)
        )) as Record<string, unknown>

        // The create response includes a freshly minted client_secret for the
        // new target app — that must never leave the main process. Only the
        // non-secret client_id is kept, matching the read-path stripping.
        targetId = String(created.client_id ?? created.id ?? '') || undefined
        status = 'created'
        detail = undefined
      } catch (err) {
        const message = (err as Error).message
        const sections = [
          ...errorSection([message]),
          ...section('Scopes requested', 'info', sendableScopeNames(app.raw), /invalid scope/i.test(message)
            ? "The target rejected one of these scopes. Check which ones the target's connected apps offer, remove the others from the source app (or create the app by hand), then re-plan and run again."
            : undefined)
        ]
        results.push({ sourceId: app.id, name: app.name, status: 'failed', detail: message, details: { ...where(app), sections } })
        continue
      }
    }

    const sections: StepDetailSection[] = []
    if (status === 'created') {
      sections.push(
        ...section('Created', 'done', [`connected app ${app.name}`], 'The target made a new client ID and secret; update the apps that use this client.'),
        ...section('Scopes for acting on behalf of a user', 'done', sendableScopeNames(app.raw))
      )
    }
    const leftOut = flatScopeNames(app.raw).filter((x) => TARGET_UNAVAILABLE_SCOPES.has(x))
    if (targetId) {
      const { mapped, unmapped, skipped, notInTarget } = mapPermissionScopes(app.raw, orgIdMapping, envIdMapping)
      for (const e of notInTarget) if (!leftOut.includes(e.scope)) leftOut.push(e.scope)
      try {
        await assignAppScopes(target.orgId, targetId, mapped)
        sections.push(...section('Scopes assigned', 'done', scopeItems(mapped, n.target), undefined, mapped.length))

        const notes: string[] = []
        if (unmapped.length > 0) {
          const places = describePlaces(unmapped.map((e) => e.context_params ?? {}))
          notes.push(`${unmapped.length} scope(s) skipped — target business group/environment not found: ${places}`)
        }
        if (skipped.length > 0) {
          notes.push(`not assignable via API, set manually: ${[...new Set(skipped.map((s) => s.scope))].join(', ')}`)
        }
        if (notes.length > 0) detail = [detail, ...notes].filter(Boolean).join('; ')
      } catch (err) {
        sections.push(
          ...section('Scopes not applied', 'manual', scopeItems(mapped, n.target), `The target refused them: ${(err as Error).message}. Assign them by hand in the target (Connected Apps › the app › Scopes), and report the error to the tool's developers.`, mapped.length)
        )
        // F21: the app is in the target, so the step keeps its status (and a new app stays in the Report's client
        // ids); "set manually" raises a Manual follow-up for the scopes.
        const names = [...new Set(mapped.map((s) => s.scope))].join(', ')
        detail = [
          detail,
          `scopes not applied (${(err as Error).message}), set manually in the target: ${names || 'none mapped'}. ` +
            "Report this error to the tool's developers so it can be fixed"
        ]
          .filter(Boolean)
          .join('; ')
      }
      sections.push(
        ...section('Scopes not assigned: business group or environment not in the target', 'manual', scopeItems(unmapped, n.source), MISSING_PLACE_NOTE, unmapped.length),
        ...section('Scopes the API cannot assign', 'manual', scopeItems(skipped, n.source), 'Anypoint refuses these through the API. Assign them by hand in the target: Connected Apps › the app › Scopes.', skipped.length)
      )
    }
    sections.push(...section('Scopes left out: not in GovCloud Plus', 'info', leftOut, TARGET_UNAVAILABLE_NOTE))

    results.push({ sourceId: app.id, name: app.name, status, targetId, detail, details: { ...where(app), sections } })
  }

  return results
}

// GET .../rolegroups/{id}/roles: data[] of { role_id, context_params: { org, envId? }, ... }
// — already in the POST body shape.
export function roleGroupRoleEntries(raw: Record<string, unknown>): TeamRoleEntry[] {
  const list = Array.isArray(raw.roles) ? (raw.roles as Record<string, unknown>[]) : []
  const entries: TeamRoleEntry[] = []
  for (const role of list) {
    const ctx = (role.context_params ?? {}) as { org?: string; envId?: string }
    const org = ctx.org ?? (role.org_id ? String(role.org_id) : '')
    if (!role.role_id || !org) continue
    entries.push({ role_id: String(role.role_id), context_params: ctx.envId ? { org, envId: ctx.envId } : { org } })
  }
  return entries
}

// Lowercased emails of the users granted the group directly.
export function roleGroupMemberEmails(raw: Record<string, unknown>): string[] {
  const list = Array.isArray(raw.users) ? (raw.users as Record<string, unknown>[]) : []
  return [...new Set(list.map((u) => String(u.email ?? u.username ?? '').toLowerCase()).filter(Boolean))]
}

// Role group names are only unique within a business group (built-ins repeat
// in every BG), so matching is per target BG + name.
export function roleGroupMatchKey(targetOrgId: string, name: string): string {
  return `${targetOrgId}:${name.toLowerCase()}`
}

export function isBuiltInRoleGroup(raw: Record<string, unknown>): boolean {
  return raw.editable === false
}

// Light email -> id lookup of the target org's members (role group membership
// needs target user ids). Invited-but-not-accepted users are not listed.
async function targetUserIdByEmail(): Promise<Map<string, string>> {
  const target = requireSession('target')
  const users = await paginate('target', `/accounts/api/organizations/${target.orgId}/users`, {}, 500)
  return new Map(
    users
      .map((u) => [String(u.email ?? '').toLowerCase(), String(u.id ?? '')] as [string, string])
      .filter(([email, id]) => email && id)
  )
}

// provider_id -> name of an org's identity providers (GET .../identityProviders: data[] { provider_id, name }).
// Unreadable: empty, and details fall back to the id.
async function identityProviderNames(label: 'source' | 'target'): Promise<Map<string, string>> {
  try {
    const body = (await authedGet(label, `/accounts/api/organizations/${requireSession(label).orgId}/identityProviders`)) as { data?: Record<string, unknown>[] }
    return new Map((body.data ?? []).map((p) => [String(p.provider_id ?? ''), String(p.name ?? '')] as [string, string]).filter(([id, name]) => id && name))
  } catch {
    return new Map()
  }
}

// Where to add a role group's IdP group mappings in the target, by name: the target org, the business group to switch
// to, the role group, and (when a provider is missing) where to set it up first.
function idpGroupsNote(target: OrgStructure, targetOrgId: string, roleGroup: string, providerMissing: boolean): string {
  const root = placeName(target, {})
  const bg = placeName(target, { org: targetOrgId })
  return (
    `In the target org ${root}, ${bg === root ? '' : `switch to business group ${bg}, `}open Access Management › Role ` +
    `groups › ${roleGroup} › External groups and add each group name above for its identity provider.` +
    (providerMissing
      ? ` A provider marked "no provider with this name in the target yet" must be set up first: Access Management › ` +
        `Identity providers in ${root}, then add the mapping.`
      : '') +
    " In the source, everyone in these SSO groups gets this role group when they sign in; the tool doesn't copy the mappings."
  )
}

// Role groups live in every business group (confirmed via browser HAR):
//   POST .../organizations/{bg}/rolegroups               { org_id, name, description }
//   POST .../organizations/{bg}/rolegroups/{id}/roles    [{ role_id, context_params }]
//   POST .../organizations/{bg}/rolegroups/{id}/users    [userId, ...]
// Built-ins (editable: false) are platform-provisioned per BG — never
// created or re-permissioned, only their members are topped up.
// External IdP group mappings are manual (identity providers are out of scope).
async function replicateRoleGroups(only?: Only): Promise<ReplicateItemResult[]> {
  const [sourceGroups, targetGroups, { orgIdMapping }, envIdMapping, needsSync, userIdByEmail, n, sourceIdps, targetIdps] =
    await Promise.all([
      fetchInventory({ label: 'source', category: 'role_groups' }),
      fetchInventory({ label: 'target', category: 'role_groups' }),
      bgMap(),
      envMap(),
      loadNeedsSync('role_groups'),
      targetUserIdByEmail(),
      names(),
      identityProviderNames('source'),
      identityProviderNames('target')
    ])
  const targetIdpNames = new Set([...targetIdps.values()].map((name) => name.toLowerCase()))
  const idpGroupItems = (raw: Record<string, unknown>): string[] =>
    (Array.isArray(raw.external_names) ? (raw.external_names as Record<string, unknown>[]) : []).map((e) => {
      const provider = sourceIdps.get(String(e.provider_id ?? '')) ?? `identity provider ${String(e.provider_id ?? '')}`
      const inTarget = targetIdpNames.has(provider.toLowerCase()) ? 'the target has a provider with this name' : 'no provider with this name in the target yet'
      return `"${String(e.external_group_name ?? '')}" from ${provider} (${inTarget})`
    })
  const targetByKey = new Map(
    targetGroups.items.map((g) => [roleGroupMatchKey(String(g.raw.org_id ?? ''), g.name), g])
  )

  const results: ReplicateItemResult[] = []
  for (const group of sourceGroups.items) {
    if (outside(only, group.id)) continue
    const label = `${group.name} (${String(group.raw.orgName ?? '')})`
    const targetOrgId = orgIdMapping.get(String(group.raw.org_id ?? ''))
    const where = {
      source: `${placeName(n.source, { org: String(group.raw.org_id ?? '') })} › role group ${group.name}`,
      target: targetOrgId ? `${placeName(n.target, { org: targetOrgId })} › role group ${group.name}` : undefined
    }
    if (!targetOrgId) {
      const message = 'business group not in target (sync Business Groups first)'
      results.push({
        sourceId: group.id,
        name: label,
        status: 'failed',
        detail: message,
        details: { ...where, sections: errorSection([`Its business group "${placeName(n.source, { org: String(group.raw.org_id ?? '') })}" isn't in the target.`], MISSING_PLACE_NOTE) }
      })
      continue
    }

    const builtIn = isBuiltInRoleGroup(group.raw)
    const existing = targetByKey.get(roleGroupMatchKey(targetOrgId, group.name))
    if (existing && !needsSync(group.id)) {
      results.push({ sourceId: group.id, name: label, status: 'skipped_exists', targetId: existing.id, detail: 'in sync (last reconcile)' })
      continue
    }
    if (!existing && builtIn) {
      results.push({
        sourceId: group.id,
        name: label,
        status: 'skipped_unsupported',
        detail: 'built-in role group not provisioned in target business group',
        details: { ...where, sections: section('Not available in the target', 'info', [group.name], "Anypoint makes built-in role groups itself; this business group in the target doesn't have this one, so the tool can't add it or its members.") }
      })
      continue
    }

    let targetId = existing?.id ?? ''
    let status: ReplicateItemStatus = existing ? 'skipped_exists' : 'created'
    if (!existing) {
      try {
        const created = (await authedPost('target', `/accounts/api/organizations/${targetOrgId}/rolegroups`, {
          org_id: targetOrgId,
          name: group.name,
          description: String(group.raw.description ?? '')
        })) as Record<string, unknown>
        targetId = String(created.role_group_id ?? created.id ?? '')
      } catch (err) {
        const message = (err as Error).message
        results.push({ sourceId: group.id, name: label, status: 'failed', detail: message, details: { ...where, sections: errorSection([message]) } })
        continue
      }
    }

    const notes: string[] = []
    const errors: string[] = []
    const sections: StepDetailSection[] = []
    if (!existing) sections.push(...section('Created', 'done', [`role group ${group.name}`]))
    if (builtIn) sections.push(...section('Roles', 'info', ['Built-in role group: Anypoint sets its roles, so the tool only adds members.']))
    if (!builtIn && targetId) {
      const { mapped, unmapped } = mapRoleEntries(roleGroupRoleEntries(group.raw), orgIdMapping, envIdMapping)
      const have = new Set((existing ? roleGroupRoleEntries(existing.raw) : []).map(teamRoleKey))
      const missing = mapped.filter((e) => !have.has(teamRoleKey(e)))
      try {
        if (missing.length > 0) {
          await authedPost('target', `/accounts/api/organizations/${targetOrgId}/rolegroups/${targetId}/roles`, missing)
          notes.push(`${missing.length} role(s) added`)
        }
        sections.push(...rolesSection('Roles added', 'done', missing, n.target))
        if (missing.length === 0 && mapped.length > 0) sections.push(...section('Roles', 'info', ['All its roles were already in the target.']))
      } catch (err) {
        errors.push(`roles not applied: ${(err as Error).message}`)
        sections.push(...rolesSection('Roles not added', 'manual', missing, n.target, `The target refused them: ${(err as Error).message}. Fix the cause, then re-plan and run again.`))
      }
      sections.push(...rolesSection('Roles not added: business group or environment not in the target', 'manual', unmapped, n.source, MISSING_PLACE_NOTE))
      if (unmapped.length > 0) {
        const places = describePlaces(unmapped.map((e) => e.context_params))
        notes.push(`${unmapped.length} role(s) skipped — target business group/environment not found: ${places}`)
      }
    }

    if (targetId) {
      const have = new Set(existing ? roleGroupMemberEmails(existing.raw) : [])
      const wanted = roleGroupMemberEmails(group.raw).filter((e) => !have.has(e))
      const ids = wanted.map((e) => userIdByEmail.get(e)).filter((id): id is string => Boolean(id))
      const notInTarget = wanted.filter((e) => !userIdByEmail.has(e))
      try {
        if (ids.length > 0) {
          await authedPost('target', `/accounts/api/organizations/${targetOrgId}/rolegroups/${targetId}/users`, ids)
          notes.push(`${ids.length} member(s) added`)
        }
        sections.push(...section('Members added', 'done', wanted.filter((e) => userIdByEmail.has(e))))
      } catch (err) {
        errors.push(`members not applied: ${(err as Error).message}`)
        sections.push(...section('Members not added', 'manual', wanted.filter((e) => userIdByEmail.has(e)), `The target refused them: ${(err as Error).message}. Fix the cause, then re-plan and run again.`))
      }
      // Users not in the target org yet can't be added: a Manual follow-up until they are (closed by the run that adds them).
      if (notInTarget.length > 0) notes.push(`${notInTarget.length} member(s) not in target org yet — assigned via the Users invite`)
      const root = placeName(n.target, {})
      sections.push(
        ...section(
          'Members not in the target org yet',
          'manual',
          notInTarget,
          `These people aren't users in the target org ${root} yet, so they can't be added to ${group.name} now. Get them ` +
            `into ${root} first: the Users step's invite (it includes this role group, so they get it when they accept), or ` +
            "an SSO sign-in if the target doesn't allow invites. Then sync Discover, re-plan and run Role Groups again; it " +
            'adds them and closes this follow-up.'
        )
      )
    }

    const externalNames = Array.isArray(group.raw.external_names) ? group.raw.external_names.length : 0
    if (externalNames > 0) notes.push(`${externalNames} IdP group mapping(s) — set manually`)
    const idpItems = idpGroupItems(group.raw)
    sections.push(
      ...section(
        'Identity provider group mappings to add by hand',
        'manual',
        idpItems,
        idpGroupsNote(n.target, targetOrgId, group.name, idpItems.some((i) => i.endsWith('(no provider with this name in the target yet)')))
      )
    )
    sections.push(...errorSection(errors))

    if (errors.length > 0) {
      status = 'failed'
      notes.unshift(existing ? 'exists' : 'role group created', ...errors)
    }
    results.push({ sourceId: group.id, name: label, status, targetId: targetId || undefined, detail: notes.join('; ') || undefined, details: { ...where, sections } })
  }
  return results
}

// API Console trusted domains: matched by name; create body confirmed via
// browser HAR as { name, userId } (userId = the acting target user).
// AUTOMATIC-source domains are created too — via the API they land as MANUAL.
async function replicateTrustedDomains(only?: Only): Promise<ReplicateItemResult[]> {
  const target = requireSession('target')
  const [sourceDomains, targetDomains, needsSync] = await Promise.all([
    fetchInventory({ label: 'source', category: 'trusted_domains' }),
    fetchInventory({ label: 'target', category: 'trusted_domains' }),
    loadNeedsSync('trusted_domains')
  ])
  const existingByName = new Map(targetDomains.items.map((d) => [d.name.toLowerCase(), d.id]))

  const results: ReplicateItemResult[] = []
  for (const domain of sourceDomains.items) {
    if (outside(only, domain.id)) continue
    const existingId = existingByName.get(domain.name.toLowerCase())
    if (existingId) {
      results.push({
        sourceId: domain.id,
        name: domain.name,
        status: 'skipped_exists',
        targetId: existingId,
        detail: needsSync(domain.id) ? 'already exists in target' : 'in sync (last reconcile)'
      })
      continue
    }
    try {
      const created = (await authedPost(
        'target',
        `/apiconsoleproxy/trusted-domains/api/organizations/${target.orgId}/domains`,
        { name: domain.name, userId: target.userId }
      )) as Record<string, unknown>
      results.push({ sourceId: domain.id, name: domain.name, status: 'created', targetId: String(created.id ?? '') || undefined })
    } catch (err) {
      results.push({ sourceId: domain.id, name: domain.name, status: 'failed', detail: (err as Error).message })
    }
  }
  return results
}

export async function replicateCategory(args: ReplicateArgs): Promise<ReplicateResult> {
  requireSession('source')
  requireSession('target')

  logInfo(`Starting replicate: ${args.category} (source -> target)`)
  const only: Only = args.sourceIds ? new Set(args.sourceIds) : undefined

  let items: ReplicateItemResult[]
  switch (args.category) {
    case 'business_groups':
      items = await replicateBusinessGroups(only, args.businessGroupOverrides)
      break
    case 'environments':
      items = await replicateEnvironments(only)
      break
    case 'teams':
      items = await replicateTeams(only)
      break
    case 'users':
      items = await replicateUsers(only)
      break
    case 'connected_apps':
      items = await replicateConnectedApps(only)
      break
    case 'role_groups':
      items = await replicateRoleGroups(only)
      break
    case 'trusted_domains':
      items = await replicateTrustedDomains(only)
      break
  }

  const failed = items.filter((i) => i.status === 'failed').length
  logInfo(
    `Finished replicate: ${args.category} — ${items.length} item(s), ${failed} failed`
  )

  return { category: args.category, items }
}
