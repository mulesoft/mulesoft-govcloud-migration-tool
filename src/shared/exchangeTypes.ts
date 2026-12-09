/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

// Exchange asset types in scope (EXCHANGE_PLAN.md D6), in migration order:
// what an asset can depend on comes before it. Shared by the main process
// (discovery filter) and the renderer (Discover tree grouping).
// API groups aren't here: API Manager migrates them, and creating the group
// instance there creates its Exchange asset.

export interface ExchangeAssetTypeDef {
  type: string
  label: string
}

export const EXCHANGE_ASSET_TYPES: ExchangeAssetTypeDef[] = [
  { type: 'raml-fragment', label: 'RAML Fragments' },
  { type: 'rest-api', label: 'REST APIs' },
  { type: 'soap-api', label: 'SOAP APIs' },
  { type: 'http-api', label: 'HTTP APIs' },
  { type: 'custom', label: 'Custom' },
  { type: 'extension', label: 'Extensions' },
  { type: 'connector', label: 'Connectors' },
  { type: 'policy', label: 'Policies' },
  { type: 'template', label: 'Templates' },
  { type: 'example', label: 'Examples' }
]

export const EXCHANGE_TYPE_SET: ReadonlySet<string> = new Set(EXCHANGE_ASSET_TYPES.map((t) => t.type))

// Plan (EXCHANGE_PLAN.md E-2) — what Execute will do per source version.
export interface ExchangeVersionRef {
  groupId: string
  assetId: string
  version: string
}

export type ExchangePlanAction = 'publish' | 'skip' | 'blocked'

export interface ExchangePlanItem extends ExchangeVersionRef {
  // exchangeVersionKey of the source version
  key: string
  name: string
  type?: string
  origin: 'selected' | 'dependency'
  action: ExchangePlanAction
  reason?: string
  // Source business group (undefined for MuleSoft / external assets).
  sourceOrgId?: string
  sourceOrgName?: string
  // Where it lands; the group id it is published under.
  targetOrgId?: string
  targetOrgName?: string
  // Keys of this item's dependencies that are themselves in the plan.
  dependsOn: string[]
}

// Items in execution order: every dependency before what needs it.
export interface ExchangePlanResult {
  items: ExchangePlanItem[]
  unmappedGroups: { id: string; name: string }[]
}

// Exchange Plan option (migration_plan_options, module exchange, key ''): plan only each selected asset's newest
// EXCHANGE_LATEST_VERSIONS versions instead of all of them. Dependencies are still planned whatever their version.
export const EXCHANGE_LATEST_VERSIONS = 5
export interface ExchangePlanOptions {
  latestOnly: boolean
}

export function exchangeVersionKey(groupId: string, assetId: string, version: string): string {
  return `${groupId}/${assetId}/${version}`
}

// Semver-ish ascending compare: numeric major.minor.patch, then a release
// sorts after its pre-releases (1.0.0-rc < 1.0.0).
export function compareVersions(a: string, b: string): number {
  const split = (v: string): [number[], string] => {
    const dash = v.indexOf('-')
    const core = dash === -1 ? v : v.slice(0, dash)
    return [core.split('.').map((n) => Number.parseInt(n, 10) || 0), dash === -1 ? '' : v.slice(dash + 1)]
  }
  const [coreA, preA] = split(a)
  const [coreB, preB] = split(b)
  for (let i = 0; i < Math.max(coreA.length, coreB.length); i++) {
    const diff = (coreA[i] ?? 0) - (coreB[i] ?? 0)
    if (diff !== 0) return diff
  }
  if (preA === preB) return 0
  if (!preA) return 1
  if (!preB) return -1
  return preA.localeCompare(preB, undefined, { numeric: true })
}
