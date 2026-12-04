/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { authedGet, httpStatusOf } from '../anypoint/httpClient'
import { logInfo } from '../logging/logger'
import {
  compareVersions,
  EXCHANGE_ASSET_TYPES,
  EXCHANGE_TYPE_SET,
  exchangeVersionKey,
  type ExchangePlanItem,
  type ExchangePlanResult,
  type ExchangeVersionRef
} from '../../shared/exchangeTypes'
import { businessGroupMapping, str, versionEntries, type ExchangeBusinessGroup } from './exchangeDiscover'

// Exchange Plan (EXCHANGE_PLAN.md E-2). Read-only: for the versions ticked in
// Discover, resolve their dependencies recursively, map each source business
// group to its target (root → root, others by name), and check live whether
// the target already has each version. Returns the items in execution order.

const COORD = /^[A-Za-z0-9._-]{1,256}$/
const VERSION = /^[A-Za-z0-9._+-]{1,128}$/
const MAX_ITEMS = 2000
const ENC = encodeURIComponent
const TYPE_ORDER = new Map(EXCHANGE_ASSET_TYPES.map((t, i) => [t.type, i]))

interface Node extends ExchangePlanItem {
  deps: ExchangeVersionRef[]
}

export function validRef(r: unknown): r is ExchangeVersionRef {
  const v = r as Partial<ExchangeVersionRef> | null
  return (
    !!v &&
    typeof v.groupId === 'string' &&
    typeof v.assetId === 'string' &&
    typeof v.version === 'string' &&
    COORD.test(v.groupId) &&
    COORD.test(v.assetId) &&
    VERSION.test(v.version)
  )
}

function keyOf(r: ExchangeVersionRef): string {
  return exchangeVersionKey(r.groupId, r.assetId, r.version)
}

function dependencyRefs(entry: Record<string, unknown>): ExchangeVersionRef[] {
  const list = Array.isArray(entry.dependencies) ? (entry.dependencies as unknown[]) : []
  return list
    .map((d) => {
      const o = (d ?? {}) as Record<string, unknown>
      return { groupId: str(o.groupId) ?? '', assetId: str(o.assetId) ?? '', version: str(o.version) ?? '' }
    })
    .filter(validRef)
}

export async function planExchange(args: { versions: unknown }): Promise<ExchangePlanResult> {
  if (!Array.isArray(args.versions) || args.versions.length > MAX_ITEMS || !args.versions.every(validRef)) {
    throw new Error('Exchange selection is invalid')
  }
  const selected = args.versions as ExchangeVersionRef[]
  const mapping = await businessGroupMapping()
  const sourceById = new Map(mapping.sourceGroups.map((g) => [g.id, g]))
  const targetFor = (sourceId: string): ExchangeBusinessGroup | undefined => mapping.targetFor.get(sourceId)

  // One source asset read per asset; its versions[] usually carries each version's dependencies.
  const assetReads = new Map<string, Promise<Record<string, unknown> | null>>()
  const sourceAsset = (groupId: string, assetId: string): Promise<Record<string, unknown> | null> => {
    const k = `${groupId}/${assetId}`
    let req = assetReads.get(k)
    if (!req) {
      req = (authedGet('source', `/exchange/api/v2/assets/${ENC(groupId)}/${ENC(assetId)}`) as Promise<Record<string, unknown>>).catch(
        (e) => {
          if (httpStatusOf(e) === 404) return null
          throw e
        }
      )
      assetReads.set(k, req)
    }
    return req
  }

  async function sourceEntry(ref: ExchangeVersionRef, asset: Record<string, unknown>): Promise<Record<string, unknown> | null> {
    const entry = versionEntries(asset).find((e) => str(e.version) === ref.version)
    if (entry && Array.isArray(entry.dependencies)) return entry
    // Partial entry (no dependencies listed) — read the version itself.
    try {
      return (await authedGet(
        'source',
        `/exchange/api/v2/assets/${ENC(ref.groupId)}/${ENC(ref.assetId)}/${ENC(ref.version)}`
      )) as Record<string, unknown>
    } catch (e) {
      if (httpStatusOf(e) === 404) return entry ?? null
      throw e
    }
  }

  // The target's version detail when it has the version, else null.
  async function inTarget(groupId: string, assetId: string, version: string): Promise<Record<string, unknown> | null> {
    try {
      return (await authedGet('target', `/exchange/api/v2/assets/${ENC(groupId)}/${ENC(assetId)}/${ENC(version)}`)) as Record<string, unknown>
    } catch (e) {
      if (httpStatusOf(e) === 404) return null
      throw e
    }
  }

  async function load(ref: ExchangeVersionRef, origin: 'selected' | 'dependency'): Promise<Node> {
    const node: Node = { ...ref, key: keyOf(ref), name: ref.assetId, origin, action: 'blocked', dependsOn: [], deps: [] }
    const org = sourceById.get(ref.groupId)
    try {
      if (!org) {
        // Not owned by the source org (MuleSoft-provided or shared): it must already be in the target, same coordinates.
        const found = await inTarget(ref.groupId, ref.assetId, ref.version)
        if (found) {
          node.name = str(found.name) ?? ref.assetId
          node.type = str(found.type) ?? undefined
        }
        node.action = found ? 'skip' : 'blocked'
        node.reason = found
          ? 'not owned by the source org; already available in the target'
          : 'not owned by the source org and not available in the target'
        return node
      }
      node.sourceOrgId = org.id
      node.sourceOrgName = org.name
      const asset = await sourceAsset(ref.groupId, ref.assetId)
      const entry = asset && (await sourceEntry(ref, asset))
      if (!asset || !entry) {
        node.reason = 'version not found in the source org'
        return node
      }
      node.name = str(asset.name) ?? str(entry.name) ?? ref.assetId
      node.type = str(entry.type) ?? str(asset.type)
      if (!node.type || !EXCHANGE_TYPE_SET.has(node.type)) {
        node.reason = `asset type ${node.type ?? 'unknown'} is not migrated by this tool`
        return node
      }
      const target = targetFor(ref.groupId)
      if (!target) {
        node.reason = `business group "${org.name}" has no business group with the same name in the target`
        return node
      }
      node.targetOrgId = target.id
      node.targetOrgName = target.name
      if (await inTarget(target.id, ref.assetId, ref.version)) {
        node.action = 'skip'
        node.reason = 'already in the target'
        return node
      }
      node.action = 'publish'
      node.reason = undefined
      node.deps = dependencyRefs(entry)
      return node
    } catch (e) {
      node.action = 'blocked'
      node.reason = `could not check: ${(e as Error).message}`
      return node
    }
  }

  // Resolve breadth-first in batches (requests run in parallel, capped per org
  // by fetchWithRetry); only versions that will be published pull in their deps.
  const nodes = new Map<string, Node>()
  const queued = new Set(selected.map(keyOf))
  let frontier: { ref: ExchangeVersionRef; origin: 'selected' | 'dependency' }[] = selected.map((ref) => ({ ref, origin: 'selected' }))
  while (frontier.length > 0) {
    const loaded = await Promise.all(frontier.map((f) => load(f.ref, f.origin)))
    frontier = []
    for (const n of loaded) nodes.set(n.key, n)
    for (const n of loaded) {
      for (const d of n.deps) {
        const k = keyOf(d)
        if (queued.has(k)) continue
        if (queued.size >= MAX_ITEMS) throw new Error(`Exchange plan stopped: more than ${MAX_ITEMS} versions to resolve`)
        queued.add(k)
        frontier.push({ ref: d, origin: 'dependency' })
      }
    }
  }

  // Dependencies before dependents; roots in type order, then oldest version first.
  const order: Node[] = []
  const done = new Set<string>()
  const onStack: string[] = []
  const visit = (n: Node): void => {
    if (done.has(n.key)) return
    onStack.push(n.key)
    for (const d of n.deps) {
      const dep = nodes.get(keyOf(d))
      if (!dep) continue
      n.dependsOn.push(dep.key)
      if (onStack.includes(dep.key)) {
        n.action = 'blocked'
        n.reason = `dependency cycle: ${[...onStack.slice(onStack.indexOf(dep.key)), dep.key].join(' → ')}`
      } else visit(dep)
    }
    onStack.pop()
    done.add(n.key)
    order.push(n)
  }
  const roots = [...nodes.values()]
    .filter((n) => n.origin === 'selected')
    .sort(
      (a, b) =>
        (TYPE_ORDER.get(a.type ?? '') ?? 99) - (TYPE_ORDER.get(b.type ?? '') ?? 99) ||
        a.groupId.localeCompare(b.groupId) ||
        a.assetId.localeCompare(b.assetId) ||
        compareVersions(a.version, b.version)
    )
  roots.forEach(visit)

  // A version can't be published if something it needs is blocked.
  for (const n of order) {
    if (n.action !== 'publish') continue
    const blockedDep = n.dependsOn.map((k) => nodes.get(k)).find((d) => d?.action === 'blocked')
    if (blockedDep) {
      n.action = 'blocked'
      n.reason = `needs ${blockedDep.name} ${blockedDep.version}, which is blocked`
    }
  }

  const unmapped = new Map<string, string>()
  for (const n of order) if (n.sourceOrgId && !targetFor(n.sourceOrgId)) unmapped.set(n.sourceOrgId, n.sourceOrgName ?? n.sourceOrgId)

  const items: ExchangePlanItem[] = order.map(({ deps: _deps, ...item }) => item)
  const count = (a: string): number => items.filter((i) => i.action === a).length
  logInfo(
    `Exchange plan: ${items.length} version(s) — ${count('publish')} to publish, ${count('skip')} skipped, ${count('blocked')} blocked`,
    'target'
  )
  return { items, unmappedGroups: [...unmapped].map(([id, name]) => ({ id, name })) }
}
