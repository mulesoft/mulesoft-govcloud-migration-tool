/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { authedGet, authedPut } from './httpClient'
import { logError, logInfo } from '../logging/logger'

// Anypoint MQ Admin API (https://<host>/mq/admin/api/v1/...). Regions, the
// per-region `/destinations` listing and the destination PUT paths follow the
// public docs; the exact response/body fields are read tolerantly because they
// have not been confirmed against a live org (both test accounts were refused
// with HTTP 403 on /destinations — MQ permissions are not granted to them).

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const NAME = /^[A-Za-z0-9_.-]{1,200}$/
const REGION = /^[a-z0-9-]{3,40}$/
const ENC = encodeURIComponent

export interface MqRegion {
  regionId: string
  name: string
  fifoAvailable: boolean
}

export interface MqQueue {
  id: string
  regionId: string
  fifo: boolean
  encrypted: boolean
  defaultTtl?: number
  defaultLockTtl?: number
  defaultDeliveryDelay?: number
  maxDeliveries?: number
  deadLetterQueueId?: string
  // True when another queue in the same region uses this one as its DLQ.
  isDlq: boolean
  // True for the copy MQ keeps in the fallback region (created by enabling fallback on its queue, not on its own).
  isFallback: boolean
  // The queue's fallback link, when it has one.
  fallback?: { queue: string; region: string; enabled: boolean }
}

export interface MqExchange {
  id: string
  regionId: string
  fifo: boolean
  encrypted: boolean
}

export interface MqBinding {
  exchangeId: string
  queueId: string
  regionId: string
  // The binding's routing rules (none for a plain binding), replayed as-is on create.
  rule: Record<string, unknown>
}

export interface MqInventory {
  queues: MqQueue[]
  exchanges: MqExchange[]
  bindings: MqBinding[]
  regionErrors: { regionId: string; error: string }[]
}

export interface MqScope {
  orgId: string
  envId: string
}

export type MqCreateArgs = MqScope & {
  targetRegionId: string
} & (
    // update: the queue exists in the target; its settings are written over (fifo can't change), and fallback is
    // switched to the source's when it differs.
    | { kind: 'queue'; queue: MqQueue; update?: { fallback: boolean } }
    | { kind: 'exchange'; exchange: MqExchange }
    | { kind: 'binding'; binding: MqBinding }
  )

export interface MqCreateResult {
  skipped?: boolean
}

function scopeCheck(s: MqScope): void {
  if (!UUID.test(s.orgId)) throw new Error('Business group id is invalid')
  if (!UUID.test(s.envId)) throw new Error('Environment id is invalid')
}

function adminBase(s: MqScope): string {
  return `/mq/admin/api/v1/organizations/${ENC(s.orgId)}/environments/${ENC(s.envId)}`
}

function str(v: unknown): string | undefined {
  return typeof v === 'string' && v ? v : undefined
}
function num(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined
}
function arr(body: unknown, ...keys: string[]): Record<string, unknown>[] {
  if (Array.isArray(body)) return body as Record<string, unknown>[]
  const o = (body ?? {}) as Record<string, unknown>
  for (const k of keys) if (Array.isArray(o[k])) return o[k] as Record<string, unknown>[]
  return []
}

export async function listMqRegions(scope: MqScope, label: 'source' | 'target'): Promise<MqRegion[]> {
  scopeCheck(scope)
  const body = await authedGet(label, `${adminBase(scope)}/regions`)
  return arr(body, 'regions').flatMap((r) => {
    const regionId = str(r.regionId)
    return regionId ? [{ regionId, name: str(r.regionName) ?? regionId, fifoAvailable: r.fifoAvailable !== false }] : []
  })
}

function toFallback(v: unknown): MqQueue['fallback'] {
  const f = (v ?? {}) as Record<string, unknown>
  const queue = str(f.linkedQueueName)
  const region = str(f.linkedQueueRegion)
  return queue && region ? { queue, region, enabled: f.enabled === true } : undefined
}

function toQueue(raw: Record<string, unknown>, regionId: string): MqQueue | undefined {
  const id = str(raw.queueId) ?? str(raw.id)
  if (!id) return undefined
  return {
    id,
    regionId,
    fifo: raw.fifo === true,
    encrypted: raw.encrypted === true,
    defaultTtl: num(raw.defaultTtl),
    defaultLockTtl: num(raw.defaultLockTtl),
    defaultDeliveryDelay: num(raw.defaultDeliveryDelay),
    maxDeliveries: num(raw.maxDeliveries),
    deadLetterQueueId: str(raw.deadLetterQueueId),
    isDlq: false,
    isFallback: raw.isFallback === true,
    fallback: toFallback(raw.fallbackConfig)
  }
}

function isExchange(d: Record<string, unknown>): boolean {
  return !!str(d.exchangeId) || String(d.type ?? '').toLowerCase().includes('exchange')
}

async function bindingsFor(scope: MqScope, regionId: string, exchangeId: string, label: 'source' | 'target'): Promise<MqBinding[]> {
  const base = `${adminBase(scope)}/regions/${ENC(regionId)}`
  let body: unknown
  try {
    // inclusion=ALL returns each binding's routingRules (the MQ UI asks for it the same way).
    body = await authedGet(label, `${base}/bindings/exchanges/${ENC(exchangeId)}?inclusion=ALL`)
  } catch (first) {
    try {
      body = await authedGet(label, `${base}/destinations/exchanges/${ENC(exchangeId)}/bindings`)
    } catch {
      throw first
    }
  }
  return arr(body, 'bindings', 'queues').flatMap((b) => {
    const queueId = str(b.queueId) ?? str(b.id)
    if (!queueId) return []
    // fifo is the exchange's, not the binding's; an empty routingRules list is a plain binding.
    const { exchangeId: _e, queueId: _q, id: _i, regionId: _r, fifo: _f, ...rule } = b
    if (Array.isArray(rule.routingRules) && rule.routingRules.length === 0) delete rule.routingRules
    return [{ exchangeId, queueId, regionId, rule }]
  })
}

// Reads every queue, exchange and binding of one environment (the source by
// default; the workspace sync also reads the target) across all of its MQ
// regions. A region that fails (e.g. no access) is reported in regionErrors
// rather than hiding the others; if every region fails the call fails.
export async function fetchMqInventory(scope: MqScope, label: 'source' | 'target' = 'source'): Promise<MqInventory> {
  scopeCheck(scope)
  logInfo(`Fetching Anypoint MQ destinations for env ${scope.envId}`, label)
  const regions = await listMqRegions(scope, label)
  const out: MqInventory = { queues: [], exchanges: [], bindings: [], regionErrors: [] }

  const results = await Promise.allSettled(
    regions.map(async (region) => {
      const base = `${adminBase(scope)}/regions/${ENC(region.regionId)}`
      const list = arr(await authedGet(label, `${base}/destinations`), 'destinations')
      const queues: MqQueue[] = []
      const exchanges: MqExchange[] = []
      for (const d of list) {
        if (isExchange(d)) {
          const id = str(d.exchangeId) ?? str(d.id)
          if (id) exchanges.push({ id, regionId: region.regionId, fifo: d.fifo === true, encrypted: d.encrypted === true })
          continue
        }
        let raw = d
        // A thin list entry carries no settings; fetch the queue itself.
        if (!('defaultTtl' in d) && !('fifo' in d)) {
          const id = str(d.queueId) ?? str(d.id)
          if (id) raw = { ...d, ...((await authedGet(label, `${base}/destinations/queues/${ENC(id)}`)) as Record<string, unknown>) }
        }
        const q = toQueue(raw, region.regionId)
        if (q) queues.push(q)
      }
      const dlqIds = new Set(queues.map((q) => q.deadLetterQueueId).filter(Boolean))
      for (const q of queues) q.isDlq = dlqIds.has(q.id)
      const bindings = (await Promise.all(exchanges.map((e) => bindingsFor(scope, region.regionId, e.id, label)))).flat()
      return { queues, exchanges, bindings }
    })
  )

  results.forEach((r, i) => {
    const regionId = regions[i].regionId
    if (r.status === 'fulfilled') {
      out.queues.push(...r.value.queues)
      out.exchanges.push(...r.value.exchanges)
      out.bindings.push(...r.value.bindings)
    } else {
      const error = (r.reason as Error).message
      logError(`MQ region ${regionId}: ${error}`, label)
      out.regionErrors.push({ regionId, error })
    }
  })
  if (regions.length > 0 && out.regionErrors.length === regions.length) {
    throw new Error(`${label}: could not read Anypoint MQ in any region — ${out.regionErrors[0].error}`)
  }
  logInfo(`Found ${out.queues.length} queue(s), ${out.exchanges.length} exchange(s), ${out.bindings.length} binding(s)`, label)
  return out
}

async function exists(path: string): Promise<boolean> {
  try {
    await authedGet('target', path)
    return true
  } catch (e) {
    if (/HTTP 404/.test((e as Error).message)) return false
    throw e
  }
}

function strip<T extends Record<string, unknown>>(o: T): Record<string, unknown> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined))
}

// Creates one MQ object in the TARGET org, in the single region the caller
// picked (regardless of which region it lived in on the source). Objects that
// already exist are skipped.
export async function createMqObject(args: MqCreateArgs): Promise<MqCreateResult> {
  scopeCheck(args)
  if (!REGION.test(args.targetRegionId)) throw new Error('Target region is invalid')
  const regions = await listMqRegions(args, 'target')
  const region = regions.find((r) => r.regionId === args.targetRegionId)
  if (!region) throw new Error(`Region ${args.targetRegionId} is not available in the target org`)
  const base = `${adminBase(args)}/regions/${ENC(region.regionId)}`

  if (args.kind === 'queue') {
    const q = args.queue
    if (!NAME.test(q.id)) throw new Error(`Invalid queue name "${q.id}"`)
    if (q.isFallback) throw new Error(`"${q.id}" is a fallback copy: MQ creates it when fallback is enabled on its queue`)
    if (q.deadLetterQueueId && !NAME.test(q.deadLetterQueueId)) throw new Error(`Invalid dead-letter queue name "${q.deadLetterQueueId}"`)
    if (q.fifo && !region.fifoAvailable) throw new Error(`FIFO queues are not available in region ${region.regionId}`)
    const path = `${base}/destinations/queues/${ENC(q.id)}`
    if (args.update) {
      if (!(await exists(path))) throw new Error(`Queue "${q.id}" isn't in the target any more. Re-plan.`)
      await authedPut(
        'target',
        path,
        strip({
          type: 'queue',
          defaultTtl: q.defaultTtl,
          defaultLockTtl: q.defaultLockTtl,
          defaultDeliveryDelay: q.defaultDeliveryDelay,
          maxDeliveries: q.maxDeliveries,
          deadLetterQueueId: q.deadLetterQueueId,
          encrypted: q.encrypted
        })
      )
      if (args.update.fallback) await authedPut('target', `${path}/fallback`, { fallbackEnabled: !!q.fallback?.enabled })
      return {}
    }
    if (await exists(path)) return { skipped: true }
    await authedPut(
      'target',
      path,
      strip({
        defaultTtl: q.defaultTtl,
        defaultLockTtl: q.defaultLockTtl,
        defaultDeliveryDelay: q.defaultDeliveryDelay,
        maxDeliveries: q.maxDeliveries,
        deadLetterQueueId: q.deadLetterQueueId,
        encrypted: q.encrypted,
        fifo: q.fifo ? true : undefined
      })
    )
    if (q.fallback?.enabled) await authedPut('target', `${path}/fallback`, { fallbackEnabled: true })
    return {}
  }

  if (args.kind === 'exchange') {
    const e = args.exchange
    if (!NAME.test(e.id)) throw new Error(`Invalid exchange name "${e.id}"`)
    if (e.fifo && !region.fifoAvailable) throw new Error(`FIFO exchanges are not available in region ${region.regionId}`)
    const path = `${base}/destinations/exchanges/${ENC(e.id)}`
    if (await exists(path)) return { skipped: true }
    await authedPut('target', path, strip({ encrypted: e.encrypted, fifo: e.fifo ? true : undefined }))
    return {}
  }

  const b = args.binding
  if (!NAME.test(b.exchangeId) || !NAME.test(b.queueId)) throw new Error('Invalid binding exchange or queue name')
  const path = `${base}/bindings/exchanges/${ENC(b.exchangeId)}/queues/${ENC(b.queueId)}`
  // Bindings can't be fetched individually, so an "already exists" answer from the PUT is treated as a skip.
  try {
    await authedPut('target', path, b.rule)
  } catch (e) {
    if (/HTTP 409/.test((e as Error).message)) return { skipped: true }
    throw e
  }
  return {}
}
