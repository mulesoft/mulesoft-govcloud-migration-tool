/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { getSession } from '../anypoint/authenticate'
import { requireSession } from '../anypoint/httpClient'
import { listRuntimeApps, type RuntimeApp, type RuntimePlatform } from '../anypoint/runtimeApps'
import { envUnitKey } from '../apiManager/apimSync'
import { bgMap, envMap, structure } from '../catalog/structure'
import { getCatalogObject, replaceCatalogUnit, type CatalogObjectRow } from '../db/repositories/catalog'
import { getObjectMigrationMappingsForCategory, upsertObjectMigrationMapping } from '../db/repositories/objectMigrationMapping'
import { logInfo } from '../logging/logger'

// Runtime Manager sync unit (MIGRATION_WORKSPACE_PLAN.md §9.1 W-7b1). One
// source environment (never Design): its CloudHub 1.0 and 2.0 applications,
// and the paired target environment's, listed with anypoint/runtimeApps.ts
// into catalog_objects (module 'runtime_manager', category 'applications',
// object id 'bgId/envId/platform/appId'). A source app is migrated when the
// target env has its counterpart, whatever its live status; nothing else is
// compared. The counterpart is the one recorded in object_migration_mapping
// (Execute records the app it deployed: its id, and its name as match_key),
// else an app with the suggested target name. The recorded name is kept, so
// a target name changed in Plan still matches after the deploy. Only a safe summary is stored: never the
// raw responses, which carry property values (properties are read live in
// the drawer, W-7b1b). List calls only, no per-app detail calls, so CloudHub
// 2.0 size and artifact are empty here. Read-only against both orgs.

const MODULE = 'runtime_manager'
export const RUNTIME_CATEGORY = 'applications'

const PLATFORM_LABEL: Record<RuntimePlatform, string> = { cloudhub1: 'CloudHub 1.0', cloudhub2: 'CloudHub 2.0', hybrid: 'Hybrid' }
// Statuses an app isn't running in (CloudHub 1.0 and 2.0 spellings).
const STOPPED = /^(UNDEPLOYED|STOPPED|NOT_RUNNING|DEPLOY_FAILED|FAILED)$/i

export interface RuntimeSyncResult {
  migrated: number
  pending: number
}

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {})
const text = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : typeof v === 'number' ? String(v) : undefined)

// The same rule as the legacy Plan's suggestName (runtimeTypes.ts).
export function suggestRuntimeName(appName: string): string {
  return appName
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 42)
}

// The fields kept from a listed app: no properties, no raw response.
interface SafeApp {
  id: string
  name: string
  platform: RuntimePlatform
  status: string | null
  runtimeVersion: string | null
  artifactName: string | null
  size: string | null
  location: string | null
}

function safeApp(a: RuntimeApp): SafeApp {
  const raw = obj(a.raw)
  let size: string | undefined
  let location: string | undefined
  if (a.platform === 'cloudhub1') {
    // { amount, type: { name } }, or the older flat workers / workerType.
    const w = raw.workers
    const amount = typeof w === 'object' ? text(obj(w).amount) : text(w)
    const type = typeof w === 'object' ? text(obj(obj(w).type).name) : text(raw.workerType)
    size = amount ? `${amount} × ${type ?? 'worker'}` : type
    location = text(raw.region)
  } else {
    const target = obj(raw.target)
    const replicas = text(target.replicas)
    const vCores = text(obj(raw.application).vCores)
    size = replicas ? `${replicas} × ${vCores ? `${vCores} vCore` : 'replica'}` : vCores && `${vCores} vCore`
    location = [text(target.provider), text(target.targetId)].filter(Boolean).join(' · ') || undefined
  }
  return {
    id: a.id,
    name: a.name,
    platform: a.platform,
    status: a.status ?? null,
    runtimeVersion: a.runtimeVersion ?? null,
    artifactName: a.artifactName ?? null,
    size: size ?? null,
    location: location ?? null
  }
}

const isRunning = (a: SafeApp): boolean => !a.status || !STOPPED.test(a.status)
const objectIdOf = (bgId: string, envId: string, a: SafeApp): string => `${bgId}/${envId}/${a.platform}/${a.id}`

function catalogRow(orgRole: 'source' | 'target', orgId: string, bgId: string, envId: string, a: SafeApp, at: Date): CatalogObjectRow {
  return {
    orgRole,
    orgId,
    module: MODULE,
    category: RUNTIME_CATEGORY,
    objectId: objectIdOf(bgId, envId, a),
    bgId,
    envId,
    name: a.name,
    naturalKey: suggestRuntimeName(a.name),
    summary: {
      platform: PLATFORM_LABEL[a.platform],
      status: a.status,
      running: isRunning(a) ? 'yes' : 'no',
      runtime: a.runtimeVersion,
      size: a.size,
      location: a.location,
      artifact: a.artifactName
    },
    payload: a,
    fetchedAt: at
  }
}

async function readSide(label: 'source' | 'target', bgId: string, envId: string): Promise<SafeApp[]> {
  // List calls only: per-app detail is read for the drawer and for planned apps.
  return (await listRuntimeApps({ label, orgId: bgId, envId, detail: false })).map(safeApp)
}

async function writeSnapshot(orgRole: 'source' | 'target', orgId: string, bgId: string, envId: string, apps: SafeApp[], at: Date): Promise<void> {
  const unit = { orgRole, orgId, module: MODULE, categories: [RUNTIME_CATEGORY], bgId, envId }
  const rows = apps.map((a) => catalogRow(orgRole, orgId, bgId, envId, a, at))
  await replaceCatalogUnit({ ...unit, unitKey: envUnitKey({ bgId, envId }) }, rows, at, undefined)
}

// Syncs one source environment and its mapped target environment.
export async function syncRuntimeEnvironment(bgId: string, envId: string): Promise<RuntimeSyncResult> {
  const sourceOrgId = requireSession('source').orgId
  const targetOrgId = requireSession('target').orgId
  const s = await structure('source')
  const env = s.environments.find((e) => e.id === envId && e.bgId === bgId)
  if (!env) throw new Error('Environment not found in the source. Refresh the structure (↻) and try again.')
  if (env.type?.toLowerCase() === 'design') throw new Error('Design environments have no Runtime Manager applications')
  const targetBg = (await bgMap()).targetFor.get(bgId)
  const targetEnvId = targetBg ? (await envMap()).get(`${bgId}:${envId}`) : undefined
  const at = new Date()

  const source = await readSide('source', bgId, envId)
  const target = targetBg && targetEnvId ? await readSide('target', targetBg.id, targetEnvId) : null

  await writeSnapshot('source', sourceOrgId, bgId, envId, source, at)
  if (target && targetBg && targetEnvId) await writeSnapshot('target', targetOrgId, targetBg.id, targetEnvId, target, at)

  const byName = new Map((target ?? []).map((t) => [t.name, t]))
  const byId = new Map(targetBg && targetEnvId ? (target ?? []).map((t) => [objectIdOf(targetBg.id, targetEnvId, t), t]) : [])
  const recorded = new Map(
    (await getObjectMigrationMappingsForCategory(sourceOrgId, targetOrgId, RUNTIME_CATEGORY))
      .filter((m) => m.sourceObjectId.startsWith(`${bgId}/${envId}/`))
      .map((m) => [m.sourceObjectId, m])
  )
  const updatedBy = getSession('source')?.username || getSession('target')?.username || null
  const result: RuntimeSyncResult = { migrated: 0, pending: 0 }

  for (const a of source) {
    const suggested = suggestRuntimeName(a.name)
    const prev = recorded.get(objectIdOf(bgId, envId, a))
    const name = prev?.matchKey || suggested
    const hit = (prev?.targetObjectId ? byId.get(prev.targetObjectId) : undefined) ?? byName.get(name)
    const base = {
      sourceOrgId,
      targetOrgId,
      phase: MODULE,
      module: MODULE,
      category: RUNTIME_CATEGORY,
      sourceObjectId: objectIdOf(bgId, envId, a),
      sourceObjectName: a.name,
      matchKey: hit?.name ?? name,
      sourceBgId: bgId,
      sourceEnvId: envId,
      updatedBy,
      lastReconciledAt: at,
      diff: null
    }
    if (!hit || !targetBg || !targetEnvId) {
      const detail = !targetBg
        ? "The business group isn't in the target yet. Migrate it in Access Management first."
        : !targetEnvId
          ? "The environment isn't in the target yet. Migrate it in Access Management first."
          : `No application named ${name} in the target environment yet.`
      await upsertObjectMigrationMapping({ ...base, targetObjectId: null, targetObjectName: null, reconcileStatus: 'pending', detail })
      result.pending++
      continue
    }
    await upsertObjectMigrationMapping({
      ...base,
      targetObjectId: objectIdOf(targetBg.id, targetEnvId, hit),
      targetObjectName: `${hit.name} (${PLATFORM_LABEL[hit.platform]}${hit.status ? `, ${hit.status}` : ''})`,
      reconcileStatus: 'exists',
      detail: `In the target as ${hit.name}: ${PLATFORM_LABEL[hit.platform]}, ${hit.status ?? 'status unknown'}.`
    })
    result.migrated++
  }

  const bgName = s.businessGroups.find((b) => b.id === bgId)?.name ?? bgId
  const ch1 = source.filter((a) => a.platform === 'cloudhub1').length
  logInfo(
    `Runtime Manager sync ${bgName} / ${env.name}: ${ch1} CloudHub 1.0, ${source.length - ch1} CloudHub 2.0 app(s) — ` +
      `${result.migrated} migrated, ${result.pending} not migrated`,
    'source'
  )
  return result
}

// Recheck (§6.4): the app's whole environment is read again.
export async function recheckRuntimeApp(category: string, objectId: string): Promise<void> {
  if (category !== RUNTIME_CATEGORY) throw new Error('Not a Runtime Manager object type')
  const row = await getCatalogObject({ orgRole: 'source', orgId: requireSession('source').orgId, module: MODULE, category, objectId })
  if (!row) throw new Error('Application not in the catalog. Sync its environment first.')
  if (!row.bgId || !row.envId) throw new Error('Application has no environment in the catalog. Sync its environment again.')
  await syncRuntimeEnvironment(row.bgId, row.envId)
}
