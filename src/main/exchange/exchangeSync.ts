/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { getSession } from '../anypoint/authenticate'
import { httpStatusOf, requireSession } from '../anypoint/httpClient'
import { bgMap } from '../catalog/structure'
import { getCatalogObject, replaceCatalogUnit, upsertCatalogObject, type CatalogObjectRow } from '../db/repositories/catalog'
import { upsertObjectMigrationMapping } from '../db/repositories/objectMigrationMapping'
import { resolveFieldStatus, type CompareEntry } from '../db/reconcile'
import { logInfo } from '../logging/logger'
import { EXCHANGE_ASSET_TYPES, EXCHANGE_TYPE_SET } from '../../shared/exchangeTypes'
import { NO_TARGET_BG } from '../../shared/workspaceTypes'
import { readAssetVersions, searchBusinessGroupAssets, str, type ExchangeAssetSummary, type ExchangeVersionSummary } from './exchangeDiscover'

// Exchange sync unit (MIGRATION_WORKSPACE_PLAN.md §6.4, W-5a): one source
// business group's assets, and the mapped target group's, read live into
// catalog_objects (module 'exchange', category = asset type, object id
// 'groupId/assetId'), then one mapping row per source asset. An asset is
// migrated when every source version is in the target; missing versions are
// a `differs` the drawer lists (and can be acknowledged). Recheck re-reads
// one asset. Read-only against both orgs.

const MODULE = 'exchange'
const CATEGORIES = EXCHANGE_ASSET_TYPES.map((t) => t.type)
const CONCURRENCY = 4

interface AssetVersions {
  groupId: string
  assetId: string
  name: string
  type: string
  versions: ExchangeVersionSummary[]
}

export interface ExchangeSyncResult {
  bgId: string
  assets: number
  migrated: number
  differs: number
  pending: number
}

async function mapLimit<T, R>(items: T[], fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length)
  let next = 0
  const worker = async (): Promise<void> => {
    for (let i = next++; i < items.length; i = next++) out[i] = await fn(items[i])
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, items.length) }, worker))
  return out
}

// One asset's versions, or undefined when it is gone (deleted since the search).
async function readVersions(label: 'source' | 'target', a: ExchangeAssetSummary): Promise<AssetVersions | undefined> {
  try {
    const { detail, versions } = await readAssetVersions(label, a.groupId, a.assetId)
    return { groupId: a.groupId, assetId: a.assetId, name: str(detail.name) ?? a.name, type: a.type, versions }
  } catch (err) {
    if (httpStatusOf(err) === 404) return undefined
    throw err
  }
}

function catalogRow(orgRole: 'source' | 'target', orgId: string, bgId: string, a: AssetVersions, at: Date): CatalogObjectRow {
  return {
    orgRole,
    orgId,
    module: MODULE,
    category: a.type,
    objectId: `${a.groupId}/${a.assetId}`,
    bgId,
    name: a.name,
    naturalKey: a.assetId.toLowerCase(),
    summary: { latest_version: a.versions[0]?.version ?? null, versions: a.versions.length },
    payload: { versions: a.versions.map((v) => ({ version: v.version, status: v.status ?? null })) },
    fetchedAt: at
  }
}

// Every source version against the target's, newest first: a version is the
// compared "field", its status the value.
async function writeAssetMapping(args: {
  sourceOrgId: string
  targetOrgId: string
  bgId: string
  source: AssetVersions
  // null: the business group isn't in the target
  targetBg: { id: string; name: string } | null
  target: AssetVersions | undefined
}): Promise<'migrated' | 'differs' | 'pending'> {
  const { source, target, targetBg } = args
  const objectId = `${source.groupId}/${source.assetId}`
  const base = {
    sourceOrgId: args.sourceOrgId,
    targetOrgId: args.targetOrgId,
    phase: MODULE,
    module: MODULE,
    category: source.type,
    sourceObjectId: objectId,
    sourceObjectName: source.name,
    matchKey: source.assetId.toLowerCase(),
    sourceBgId: args.bgId,
    sourceEnvId: null,
    updatedBy: getSession('source')?.username || getSession('target')?.username || null,
    lastReconciledAt: new Date()
  }
  if (!targetBg || !target) {
    await upsertObjectMigrationMapping({
      ...base,
      reconcileStatus: 'pending',
      detail: targetBg ? 'Not in the target yet.' : NO_TARGET_BG,
      diff: null
    })
    return 'pending'
  }
  const inTarget = new Map(target.versions.map((v) => [v.version, v]))
  const entries: CompareEntry[] = source.versions.map((v) => {
    const t = inTarget.get(v.version)
    return { field: v.version, source: v.status ?? 'present', target: t ? (t.status ?? 'present') : null, same: !!t }
  })
  const missing = entries.filter((e) => !e.same).map((e) => e.field)
  const resolved = await resolveFieldStatus(args.sourceOrgId, args.targetOrgId, source.type, objectId, {
    fields: missing,
    detail: missing.length ? `Versions not in the target: ${missing.join(', ')}` : '',
    entries
  })
  await upsertObjectMigrationMapping({
    ...base,
    targetObjectId: `${target.groupId}/${target.assetId}`,
    targetObjectName: target.name,
    reconcileStatus: resolved.status,
    detail: resolved.detail ?? null,
    acknowledgedAt: resolved.acknowledgedAt ?? null,
    diff: resolved.diff ?? null
  })
  return resolved.status === 'differs' ? 'differs' : 'migrated'
}

// Syncs one source business group: both snapshots replaced, every asset's
// mapping rewritten.
export async function syncExchangeBusinessGroup(bgId: string): Promise<ExchangeSyncResult> {
  const sourceOrgId = requireSession('source').orgId
  const targetOrgId = requireSession('target').orgId
  const { sourceGroups, targetFor } = await bgMap()
  const group = sourceGroups.find((g) => g.id === bgId)
  if (!group) throw new Error('Business group not found in the source. Refresh the structure (↻) and try again.')
  const targetBg = targetFor.get(bgId) ?? null
  const at = new Date()

  const sourceList = await searchBusinessGroupAssets('source', bgId)
  const sources = (await mapLimit(sourceList, (a) => readVersions('source', a))).filter((a): a is AssetVersions => !!a)

  // Only the target assets a source asset could match need their versions.
  const targets = new Map<string, AssetVersions>()
  if (targetBg) {
    const wanted = new Set(sources.map((a) => a.assetId))
    const targetList = (await searchBusinessGroupAssets('target', targetBg.id)).filter(
      (a) => a.groupId === targetBg.id && wanted.has(a.assetId)
    )
    for (const t of await mapLimit(targetList, (a) => readVersions('target', a))) if (t) targets.set(t.assetId, t)
  }

  await replaceCatalogUnit(
    { orgRole: 'source', orgId: sourceOrgId, module: MODULE, unitKey: bgId, categories: CATEGORIES, bgId },
    sources.map((a) => catalogRow('source', sourceOrgId, bgId, a, at)),
    at
  )
  if (targetBg) {
    await replaceCatalogUnit(
      { orgRole: 'target', orgId: targetOrgId, module: MODULE, unitKey: targetBg.id, categories: CATEGORIES, bgId: targetBg.id },
      [...targets.values()].map((a) => catalogRow('target', targetOrgId, targetBg.id, a, at)),
      at
    )
  }

  const result: ExchangeSyncResult = { bgId, assets: sources.length, migrated: 0, differs: 0, pending: 0 }
  for (const source of sources) {
    const outcome = await writeAssetMapping({ sourceOrgId, targetOrgId, bgId, source, targetBg, target: targets.get(source.assetId) })
    result[outcome]++
  }
  logInfo(
    `Exchange sync ${group.name}: ${result.assets} asset(s) — ${result.migrated} migrated, ${result.differs} differ, ${result.pending} not migrated`,
    'source'
  )
  return result
}

// Recheck (§6.4): re-reads one source asset and its target counterpart.
export async function recheckExchangeAsset(category: string, objectId: string): Promise<void> {
  if (!EXCHANGE_TYPE_SET.has(category)) throw new Error('Not an Exchange asset type')
  const sourceOrgId = requireSession('source').orgId
  const targetOrgId = requireSession('target').orgId
  const row = await getCatalogObject({ orgRole: 'source', orgId: sourceOrgId, module: MODULE, category, objectId })
  if (!row?.bgId) throw new Error('Asset not in the catalog. Sync its business group first.')
  const [groupId, assetId] = objectId.split('/')
  const at = new Date()
  const source = await readVersions('source', { groupId, assetId, name: row.name ?? assetId, type: category, organizationId: row.bgId })
  if (!source) throw new Error('The asset is gone from the source. Sync its business group to drop it.')

  const targetBg = (await bgMap()).targetFor.get(row.bgId)
  const target = targetBg
    ? await readVersions('target', { groupId: targetBg.id, assetId, name: assetId, type: category, organizationId: targetBg.id })
    : undefined

  await upsertCatalogObject(catalogRow('source', sourceOrgId, row.bgId, source, at))
  if (targetBg && target) await upsertCatalogObject(catalogRow('target', targetOrgId, targetBg.id, target, at))
  await writeAssetMapping({
    sourceOrgId,
    targetOrgId,
    bgId: row.bgId,
    source,
    targetBg: targetBg ? { id: targetBg.id, name: targetBg.name } : null,
    target
  })
  logInfo(`Exchange recheck ${objectId}: done`, 'source')
}
