/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { getSession } from '../anypoint/authenticate'
import { requireSession } from '../anypoint/httpClient'
import { fetchMqInventory, listMqRegions, type MqBinding, type MqExchange, type MqQueue, type MqRegion } from '../anypoint/mq'
import { envUnitKey } from '../apiManager/apimSync'
import { bgMap, envMap, structure } from '../catalog/structure'
import { getCatalogObject, getCatalogObjects, replaceCatalogUnit, type CatalogObjectRow } from '../db/repositories/catalog'
import { upsertObjectMigrationMapping } from '../db/repositories/objectMigrationMapping'
import { resolveFieldStatus, type CompareEntry } from '../db/reconcile'
import { logInfo } from '../logging/logger'

// Anypoint MQ sync unit (MIGRATION_WORKSPACE_PLAN.md §9.1 W-7a1). One source
// environment: every MQ region's queues and exchanges (with each exchange's
// bindings), and the mapped target environment's, read with anypoint/mq.ts
// into catalog_objects (module 'anypoint_mq', object id
// 'bgId/envId/regionId/destinationId'). A source object is matched by id in
// the target region (W7-1: the same region id, else the target env's only
// region, else picked in Plan); its settings and bindings are compared field
// by field, so a mismatch is a `differs` the drawer lists. A region that
// can't be read keeps its last snapshot and is reported on the unit.
// The target env's regions are saved too (category mq_regions, target side
// only), so the Plan can pick the target region without a REST call.
// Read-only against both orgs; messages are never read.

const MODULE = 'anypoint_mq'
export const MQ_CATEGORIES = ['mq_queues', 'mq_exchanges']
export const MQ_REGIONS = 'mq_regions'
const MAX_REGION_ERROR = 300

interface Item {
  category: string
  regionId: string
  id: string
  summary: Record<string, unknown>
  payload: unknown
  // The compared fields (value as shown in the drawer; null = not set).
  fields: Record<string, string | null>
}

interface Side {
  items: Item[]
  regions: string[]
  regionInfo: MqRegion[]
  // region id → error, for the regions that couldn't be read
  failed: Map<string, string>
}

export interface MqSyncResult {
  migrated: number
  differs: number
  pending: number
  warnings: string[]
}

const yesNo = (v: boolean): string => (v ? 'yes' : 'no')
const fallbackText = (q: MqQueue): string | null => (q.fallback?.enabled ? `${q.fallback.queue} (${q.fallback.region})` : null)
const num = (v: number | undefined): string | null => (v === undefined ? null : String(v))

function queueItem(q: MqQueue): Item {
  return {
    category: 'mq_queues',
    regionId: q.regionId,
    id: q.id,
    summary: {
      region: q.regionId,
      type: q.isFallback ? 'Fallback copy' : q.fifo ? 'FIFO' : 'Standard',
      encrypted: yesNo(q.encrypted),
      dead_letter_queue: q.deadLetterQueueId ?? null,
      is_dlq: yesNo(q.isDlq),
      fallback: fallbackText(q)
    },
    payload: q,
    fields: {
      fifo: yesNo(q.fifo),
      encrypted: yesNo(q.encrypted),
      default_ttl: num(q.defaultTtl),
      default_lock_ttl: num(q.defaultLockTtl),
      default_delivery_delay: num(q.defaultDeliveryDelay),
      max_deliveries: num(q.maxDeliveries),
      dead_letter_queue: q.deadLetterQueueId ?? null,
      // On or off only: the linked copy's name and region are MQ's choice in each org.
      fallback: q.isFallback ? null : yesNo(!!q.fallback?.enabled)
    }
  }
}

// Each binding is a compared field of its exchange: "binding → queue", the routing rule its value.
function exchangeItem(e: MqExchange, bindings: MqBinding[]): Item {
  const fields: Record<string, string | null> = { fifo: yesNo(e.fifo), encrypted: yesNo(e.encrypted) }
  for (const b of bindings) fields[`binding → ${b.queueId}`] = Object.keys(b.rule).length ? JSON.stringify(b.rule) : 'bound'
  return {
    category: 'mq_exchanges',
    regionId: e.regionId,
    id: e.id,
    summary: {
      region: e.regionId,
      type: e.fifo ? 'FIFO' : 'Standard',
      encrypted: yesNo(e.encrypted),
      bindings: bindings.length,
      bound_queues: bindings.map((b) => b.queueId).join(', ') || null
    },
    payload: { exchange: e, bindings },
    fields
  }
}

async function readSide(label: 'source' | 'target', bgId: string, envId: string): Promise<Side> {
  const scope = { orgId: bgId, envId }
  const [regions, inventory] = await Promise.all([listMqRegions(scope, label), fetchMqInventory(scope, label)])
  const bindingsOf = new Map<string, MqBinding[]>()
  for (const b of inventory.bindings) {
    const key = `${b.regionId}/${b.exchangeId}`
    bindingsOf.set(key, [...(bindingsOf.get(key) ?? []), b])
  }
  return {
    items: [
      ...inventory.queues.map(queueItem),
      ...inventory.exchanges.map((e) => exchangeItem(e, bindingsOf.get(`${e.regionId}/${e.id}`) ?? []))
    ],
    regions: regions.map((r) => r.regionId),
    regionInfo: regions,
    failed: new Map(inventory.regionErrors.map((r) => [r.regionId, r.error.slice(0, MAX_REGION_ERROR)]))
  }
}

const objectIdOf = (bgId: string, envId: string, i: { regionId: string; id: string }): string => `${bgId}/${envId}/${i.regionId}/${i.id}`
const regionOf = (objectId: string): string => objectId.split('/')[2] ?? ''

function catalogRow(orgRole: 'source' | 'target', orgId: string, bgId: string, envId: string, i: Item, at: Date): CatalogObjectRow {
  return {
    orgRole,
    orgId,
    module: MODULE,
    category: i.category,
    objectId: objectIdOf(bgId, envId, i),
    bgId,
    envId,
    name: i.id,
    naturalKey: i.id.toLowerCase(),
    summary: i.summary,
    payload: i.payload,
    fetchedAt: at
  }
}

// The compared fields of a catalog payload (the Plan diffs source against target with these).
export function mqFields(category: string, payload: unknown): Record<string, string | null> {
  if (category === 'mq_exchanges') {
    const p = payload as { exchange: MqExchange; bindings?: MqBinding[] }
    return exchangeItem(p.exchange, p.bindings ?? []).fields
  }
  return queueItem(payload as MqQueue).fields
}

function regionRow(orgId: string, bgId: string, envId: string, r: MqRegion, at: Date): CatalogObjectRow {
  return {
    orgRole: 'target',
    orgId,
    module: MODULE,
    category: MQ_REGIONS,
    objectId: `${bgId}/${envId}/${r.regionId}`,
    bgId,
    envId,
    name: r.regionId,
    naturalKey: r.regionId,
    summary: { name: r.name, fifo_available: yesNo(r.fifoAvailable) },
    payload: r,
    fetchedAt: at
  }
}

// Replaces the env's snapshot, keeping the last rows of the regions that couldn't be read.
async function writeSnapshot(
  orgRole: 'source' | 'target',
  orgId: string,
  bgId: string,
  envId: string,
  side: Side,
  at: Date,
  warning: string | undefined
): Promise<void> {
  const categories = orgRole === 'target' ? [...MQ_CATEGORIES, MQ_REGIONS] : MQ_CATEGORIES
  const unit = { orgRole, orgId, module: MODULE, categories, bgId, envId }
  const rows = side.items.map((i) => catalogRow(orgRole, orgId, bgId, envId, i, at))
  if (orgRole === 'target') rows.push(...side.regionInfo.map((r) => regionRow(orgId, bgId, envId, r, at)))
  if (side.failed.size > 0) {
    for (const old of await getCatalogObjects({ ...unit, categories: MQ_CATEGORIES })) {
      if (side.failed.has(regionOf(old.objectId))) rows.push(old)
    }
  }
  await replaceCatalogUnit({ ...unit, unitKey: envUnitKey({ bgId, envId }) }, rows, at, warning)
}

// W7-1: the same region id if the target env has it, else its only region.
export function targetRegionFor(regionId: string, target: { regions: string[] }): string | undefined {
  if (target.regions.includes(regionId)) return regionId
  return target.regions.length === 1 ? target.regions[0] : undefined
}

// False when the env's target snapshot has no saved regions (taken before
// W-7a2 saved them, or the target env isn't paired), so auto-sync reads it again.
export async function targetRegionsSaved(bgId: string, envId: string): Promise<boolean> {
  const targetBg = (await bgMap()).targetFor.get(bgId)
  const targetEnvId = targetBg ? (await envMap()).get(`${bgId}:${envId}`) : undefined
  if (!targetBg || !targetEnvId) return true
  const rows = await getCatalogObjects({
    orgRole: 'target',
    orgId: requireSession('target').orgId,
    module: MODULE,
    categories: [MQ_REGIONS],
    bgId: targetBg.id,
    envId: targetEnvId
  })
  return rows.length > 0
}

// Syncs one source environment and its mapped target environment.
export async function syncMqEnvironment(bgId: string, envId: string): Promise<MqSyncResult> {
  const sourceOrgId = requireSession('source').orgId
  const targetOrgId = requireSession('target').orgId
  const s = await structure('source')
  const env = s.environments.find((e) => e.id === envId && e.bgId === bgId)
  if (!env) throw new Error('Environment not found in the source. Refresh the structure (↻) and try again.')
  const targetBg = (await bgMap()).targetFor.get(bgId)
  const targetEnvId = targetBg ? (await envMap()).get(`${bgId}:${envId}`) : undefined
  const at = new Date()

  const source = await readSide('source', bgId, envId)
  const target = targetBg && targetEnvId ? await readSide('target', targetBg.id, targetEnvId) : null

  const regionText = (side: 'source' | 'target', failed: Map<string, string>): string[] =>
    [...failed].map(([r, e]) => `${side} region ${r} couldn't be read (last snapshot kept): ${e}`)
  const sourceWarnings = regionText('source', source.failed)
  const targetWarnings = target ? regionText('target', target.failed) : []
  const warnings = [...sourceWarnings, ...targetWarnings]

  // Both sides' region warnings show on the source unit (the one Discover reads).
  await writeSnapshot('source', sourceOrgId, bgId, envId, source, at, warnings.join(' · ') || undefined)
  if (target && targetBg && targetEnvId) {
    await writeSnapshot('target', targetOrgId, targetBg.id, targetEnvId, target, at, targetWarnings.join(' · ') || undefined)
  }

  const byKey = new Map((target?.items ?? []).map((t) => [`${t.category}:${t.regionId}/${t.id}`, t]))
  const updatedBy = getSession('source')?.username || getSession('target')?.username || null
  const result: MqSyncResult = { migrated: 0, differs: 0, pending: 0, warnings }

  for (const i of source.items) {
    const objectId = objectIdOf(bgId, envId, i)
    const region = target ? targetRegionFor(i.regionId, target) : undefined
    // The target region couldn't be read: the last comparison stands.
    if (target && region && target.failed.has(region)) continue
    const hit = region ? byKey.get(`${i.category}:${region}/${i.id}`) : undefined
    const base = {
      sourceOrgId,
      targetOrgId,
      phase: MODULE,
      module: MODULE,
      category: i.category,
      sourceObjectId: objectId,
      sourceObjectName: i.id,
      matchKey: i.id.toLowerCase(),
      sourceBgId: bgId,
      sourceEnvId: envId,
      updatedBy,
      lastReconciledAt: at
    }
    if (!hit || !targetBg || !targetEnvId) {
      const detail = !targetBg
        ? "The business group isn't in the target yet. Migrate it in Access Management first."
        : !targetEnvId || !target
          ? "The environment isn't in the target yet. Migrate it in Access Management first."
          : target.regions.length === 0
            ? 'The target environment has no Anypoint MQ region.'
            : !region
              ? `The target environment has no ${i.regionId} region (it has ${target.regions.join(', ')}): pick the region in Plan.`
              : `Not in the target yet (region ${region}).`
      await upsertObjectMigrationMapping({ ...base, targetObjectId: null, targetObjectName: null, reconcileStatus: 'pending', detail, diff: null })
      result.pending++
      continue
    }
    const entries: CompareEntry[] = Object.entries(i.fields).map(([field, value]) => {
      const t = hit.fields[field] ?? null
      return { field, source: value, target: t, same: value === t }
    })
    const diverging = entries.filter((e) => !e.same)
    const resolved = await resolveFieldStatus(sourceOrgId, targetOrgId, i.category, objectId, {
      fields: diverging.map((e) => e.field),
      detail: diverging.map((e) => `${e.field}: source=${e.source ?? '∅'} target=${e.target ?? '∅'}`).join('; '),
      entries
    })
    await upsertObjectMigrationMapping({
      ...base,
      targetObjectId: objectIdOf(targetBg.id, targetEnvId, hit),
      targetObjectName: `${hit.id} (${hit.regionId})`,
      reconcileStatus: resolved.status,
      detail: resolved.detail ?? null,
      acknowledgedAt: resolved.acknowledgedAt ?? null,
      diff: resolved.diff ?? null
    })
    result[resolved.status === 'differs' ? 'differs' : 'migrated']++
  }

  const bgName = s.businessGroups.find((b) => b.id === bgId)?.name ?? bgId
  const queues = source.items.filter((i) => i.category === 'mq_queues').length
  logInfo(
    `Anypoint MQ sync ${bgName} / ${env.name}: ${queues} queue(s), ${source.items.length - queues} exchange(s) — ` +
      `${result.migrated} migrated, ${result.differs} differ, ${result.pending} not migrated` +
      (warnings.length ? `; ${warnings.length} region(s) not read` : ''),
    'source'
  )
  return result
}

// Recheck (§6.4): the object's whole environment is read again.
export async function recheckMqObject(category: string, objectId: string): Promise<void> {
  if (!MQ_CATEGORIES.includes(category)) throw new Error('Not an Anypoint MQ object type')
  const row = await getCatalogObject({ orgRole: 'source', orgId: requireSession('source').orgId, module: MODULE, category, objectId })
  if (!row) throw new Error('Object not in the catalog. Sync its environment first.')
  if (!row.bgId || !row.envId) throw new Error('Object has no environment in the catalog. Sync its environment again.')
  await syncMqEnvironment(row.bgId, row.envId)
}
