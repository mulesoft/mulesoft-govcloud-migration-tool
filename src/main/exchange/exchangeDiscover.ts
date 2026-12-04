/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { authedGet, paginate } from '../anypoint/httpClient'
import { bgMap } from '../catalog/structure'
import { logInfo } from '../logging/logger'
import { compareVersions, EXCHANGE_TYPE_SET } from '../../shared/exchangeTypes'

// Exchange read helpers (EXCHANGE_PLAN.md E-1), used by the sync, the plan and
// publish. REST only: one paginated search per business group, one asset read
// for its versions.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const COORD = /^[A-Za-z0-9._-]{1,256}$/
const ENC = encodeURIComponent

export interface ExchangeAssetSummary {
  groupId: string
  assetId: string
  name: string
  type: string
  // Latest version as returned by the search.
  version?: string
  organizationId: string
}

export interface ExchangeVersionSummary {
  version: string
  status?: string
  isSnapshot?: boolean
  createdAt?: string
}

export function str(v: unknown): string | undefined {
  return typeof v === 'string' && v ? v : undefined
}

export interface ExchangeBusinessGroup {
  id: string
  name: string
}

export interface BusinessGroupMapping {
  sourceGroups: ExchangeBusinessGroup[]
  // every source business group id (mapped or not)
  sourceOrgIds: Set<string>
  // source business group id -> target business group, for the mapped ones
  targetFor: Map<string, ExchangeBusinessGroup>
  // source id -> target id (packageRewrite / publishProfiles input)
  orgIdMapping: Map<string, string>
}

// The catalog's pairing (roots pair up, the rest match by name), in the shape
// Exchange and API Manager already use.
export async function businessGroupMapping(): Promise<BusinessGroupMapping> {
  const { sourceGroups, targetFor, orgIdMapping } = await bgMap()
  return {
    sourceGroups: sourceGroups.map(({ id, name }) => ({ id, name })),
    sourceOrgIds: new Set(sourceGroups.map((g) => g.id)),
    targetFor: new Map([...targetFor].map(([s, t]) => [s, { id: t.id, name: t.name }])),
    orgIdMapping
  }
}

// Every in-scope asset owned by one business group of either org, latest
// version per asset (the search lists versions, not every one of them).
export async function searchBusinessGroupAssets(label: 'source' | 'target', orgId: string): Promise<ExchangeAssetSummary[]> {
  if (!UUID.test(orgId)) throw new Error('Business group id is invalid')
  const hits = await paginate(
    label,
    '/exchange/api/v2/assets',
    { search: '', organizationId: orgId, includeSnapshots: true },
    100
  )
  const byKey = new Map<string, ExchangeAssetSummary>()
  for (const hit of hits) {
    const groupId = str(hit.groupId)
    const assetId = str(hit.assetId)
    const type = str(hit.type)
    if (!groupId || !assetId || !type || !EXCHANGE_TYPE_SET.has(type)) continue
    // The search can include assets shared from elsewhere; keep only this BG's own.
    const owner = str(hit.organizationId) ?? str((hit.organization as Record<string, unknown> | undefined)?.id) ?? groupId
    if (owner !== orgId) continue
    const key = `${groupId}/${assetId}`
    const version = str(hit.version)
    const current = byKey.get(key)
    if (current?.version && version && compareVersions(current.version, version) >= 0) continue
    byKey.set(key, { groupId, assetId, name: str(hit.name) ?? assetId, type, version, organizationId: owner })
  }
  const assets = [...byKey.values()].sort((a, b) => a.name.localeCompare(b.name))
  logInfo(`Exchange: ${assets.length} asset(s) in business group ${orgId}`, label)
  return assets
}

// The asset detail's version list — `versions` (v2) or `otherVersions` (v1
// shape); entries are objects with `version`, or bare version strings. The
// detail itself is one version (the latest).
export function versionEntries(detail: Record<string, unknown>): Record<string, unknown>[] {
  const byVersion = new Map<string, Record<string, unknown>>()
  const add = (entry: Record<string, unknown>): void => {
    const version = str(entry.version)
    if (!version) return
    // Prefer the entry with dependencies (full detail) over a bare version stub.
    const current = byVersion.get(version)
    if (!current || (!Array.isArray(current.dependencies) && Array.isArray(entry.dependencies))) byVersion.set(version, entry)
  }
  add(detail)
  for (const key of ['versions', 'otherVersions']) {
    const list = detail[key]
    if (!Array.isArray(list)) continue
    for (const v of list) {
      if (typeof v === 'string') add({ version: v })
      else if (v && typeof v === 'object') add(v as Record<string, unknown>)
    }
  }
  return [...byVersion.values()]
}

// One asset's detail (either org) and every version of it, newest first.
export async function readAssetVersions(
  label: 'source' | 'target',
  groupId: string,
  assetId: string
): Promise<{ detail: Record<string, unknown>; versions: ExchangeVersionSummary[] }> {
  if (!COORD.test(groupId) || !COORD.test(assetId)) throw new Error('Asset coordinates are invalid')
  const detail = (await authedGet(label, `/exchange/api/v2/assets/${ENC(groupId)}/${ENC(assetId)}`)) as Record<
    string,
    unknown
  >
  const versions = versionEntries(detail)
    .map((e) => ({
      version: str(e.version) as string,
      status: str(e.status),
      isSnapshot: typeof e.isSnapshot === 'boolean' ? e.isSnapshot : undefined,
      createdAt: str(e.createdAt) ?? str(e.createdDate)
    }))
    .sort((a, b) => compareVersions(b.version, a.version))
  return { detail, versions }
}
