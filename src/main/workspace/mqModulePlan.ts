/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { createHash } from 'crypto'
import { bgMap, envMap, structure } from '../catalog/structure'
import { getCatalogObjects, type CatalogObjectRow } from '../db/repositories/catalog'
import { selectedForPlan, type AssetContext } from '../db/repositories/assets'
import type { MqBinding, MqExchange, MqQueue, MqRegion } from '../anypoint/mq'
import { MQ_CATEGORIES, MQ_REGIONS, mqFields, targetRegionFor } from '../mq/mqSync'
import type { PlanAction, PlanBlocker, PlanItem } from '../../shared/workspaceTypes'
import type { BuiltPlan } from './accessManagementPlan'

// Anypoint MQ Plan (MIGRATION_WORKSPACE_PLAN.md §9.1 W-7a2), from the catalog
// only (no REST). Each selected queue or exchange becomes a step in its target
// region (W7-1: the same region id, else the target env's only region), plus
// the steps it needs: a queue's dead-letter queue and an exchange's bound
// queues when the target doesn't have them, and one step per binding. Order:
// dead-letter queues → queues → exchanges → bindings. A missing destination is
// a create, one whose mutable settings differ an update, FIFO or encryption
// differing is manual (MQ can't change them after create), an environment not
// in the target is blocked (→ Access Management). A queue's fallback link is
// part of its own step.

const MODULE = 'anypoint_mq'
// Settings MQ can't change on an existing destination.
const FIXED = new Set(['fifo', 'encrypted'])
const SECTIONS = ['mq_dead_letter_queues', 'mq_queues', 'mq_exchanges', 'mq_bindings']

interface Env {
  where: string
  targetBgId?: string
  targetEnvId?: string
  // Why nothing in this env can be planned, if so.
  blocked?: string
  source: Map<string, CatalogObjectRow>
  target: Map<string, CatalogObjectRow>
  regions: MqRegion[]
}

interface Step {
  key: string
  category: string
  name: string
  action: PlanAction
  reason: string
  deps: string[]
  blockers: PlanBlocker[]
  params: Record<string, unknown>
}

const sha = (v: unknown): string => createHash('sha256').update(JSON.stringify(v)).digest('hex')

// "bgId/envId/regionId/id" → its parts.
function parts(objectId: string): { bgId: string; envId: string; regionId: string; id: string } | null {
  const [bgId, envId, regionId, id, ...rest] = objectId.split('/')
  return bgId && envId && regionId && id && rest.length === 0 ? { bgId, envId, regionId, id } : null
}

// The fields that differ between a source payload and its target counterpart.
function changedFields(category: string, source: unknown, target: unknown, only?: (f: string) => boolean): string[] {
  const s = mqFields(category, source)
  const t = mqFields(category, target)
  return Object.keys(s).filter((f) => (!only || only(f)) && s[f] !== (t[f] ?? null))
}

const isBindingField = (f: string): boolean => f.startsWith('binding → ')

async function loadEnvs(ctx: AssetContext, keys: string[]): Promise<Map<string, Env>> {
  const [s, bgs, envs] = await Promise.all([structure('source'), bgMap(), envMap()])
  const out = new Map<string, Env>()
  for (const key of keys) {
    const [bgId, envId] = key.split('/')
    const bgName = s.businessGroups.find((b) => b.id === bgId)?.name ?? bgId
    const envName = s.environments.find((e) => e.id === envId)?.name ?? envId
    const targetBg = bgs.targetFor.get(bgId)
    const targetEnvId = targetBg ? envs.get(`${bgId}:${envId}`) : undefined
    const source = await getCatalogObjects({ orgRole: 'source', orgId: ctx.rootId, module: MODULE, categories: MQ_CATEGORIES, bgId, envId })
    const target =
      targetBg && targetEnvId
        ? await getCatalogObjects({
            orgRole: 'target',
            orgId: ctx.targetOrgId,
            module: MODULE,
            categories: [...MQ_CATEGORIES, MQ_REGIONS],
            bgId: targetBg.id,
            envId: targetEnvId
          })
        : []
    out.set(key, {
      where: `${bgName} / ${envName}`,
      targetBgId: targetBg?.id,
      targetEnvId,
      blocked: !targetBg
        ? "The business group isn't in the target yet. Migrate it in Access Management first."
        : !targetEnvId
          ? "The environment isn't in the target yet. Migrate it in Access Management first."
          : undefined,
      source: new Map(source.map((r) => [r.objectId, r])),
      target: new Map(target.filter((r) => r.category !== MQ_REGIONS).map((r) => [r.objectId, r])),
      regions: target.filter((r) => r.category === MQ_REGIONS).map((r) => r.payload as MqRegion)
    })
  }
  return out
}

// The target region for a source region, or why there isn't one.
function regionFor(env: Env, regionId: string): { region?: MqRegion; reason?: string } {
  if (env.regions.length === 0) {
    return { reason: 'No Anypoint MQ regions saved for the target environment yet. Click Sync in Discover, then Re-plan.' }
  }
  const id = targetRegionFor(regionId, { regions: env.regions.map((r) => r.regionId) })
  const region = env.regions.find((r) => r.regionId === id)
  if (region) return { region }
  return {
    reason:
      `The target environment has no ${regionId} region (it has ${env.regions.map((r) => r.regionId).join(', ')}). ` +
      'Picking the region in the Plan isn\'t built yet.'
  }
}

class Planner {
  readonly steps = new Map<string, Step>()

  constructor(private readonly envs: Map<string, Env>) {}

  private base(env: Env, category: string, key: string, name: string, regionId: string, region?: MqRegion): Step {
    return {
      key,
      category,
      name: `${name} — ${env.where} · ${regionId}`,
      action: 'create',
      reason: 'Not in the target',
      deps: [],
      blockers: [],
      params: {
        where: `${env.where} · ${regionId}`,
        ...(region && { targetRegionId: region.regionId }),
        ...(env.targetBgId && { targetBgId: env.targetBgId }),
        ...(env.targetEnvId && { targetEnvId: env.targetEnvId })
      }
    }
  }

  private add(step: Step): string {
    this.steps.set(step.key, step)
    return step.key
  }

  private blocked(step: Step, reason: string): string {
    return this.add({ ...step, action: 'blocked', reason })
  }

  // A queue's step key, or null when it's only needed by another step and the target already has it.
  queue(objectId: string, reconcileStatus: string | null, neededBy?: string): string | null {
    const key = `queue:${objectId}`
    if (this.steps.has(key)) return key
    const p = parts(objectId)
    const env = p ? this.envs.get(`${p.bgId}/${p.envId}`) : undefined
    if (!p || !env) return null
    const row = env.source.get(objectId)
    const q = row?.payload as MqQueue | undefined
    const { region, reason: noRegion } = regionFor(env, p.regionId)
    const step = this.base(env, q?.isDlq ? 'mq_dead_letter_queues' : 'mq_queues', key, p.id, p.regionId, region)
    if (neededBy) step.reason = `Not in the target; needed by ${neededBy}`
    if (!q) return this.blocked(step, `${p.id} isn't in the last sync of ${env.where}. Sync again.`)
    if (q.isFallback) {
      return neededBy ? null : this.add({ ...step, action: 'skip', reason: 'Fallback copy: MQ creates it when fallback is enabled on its queue' })
    }
    if (env.blocked) return this.blocked(step, env.blocked)
    if (!region) return this.blocked(step, noRegion ?? 'No target region')

    const targetId = `${env.targetBgId}/${env.targetEnvId}/${region.regionId}/${q.id}`
    const t = env.target.get(targetId)
    if (t) step.params.targetObjectId = targetId
    // Its dead-letter queue, only once this step is known to create the queue or set its dead-letter queue.
    const withDlq = (s: Step): Step => {
      if (!q.deadLetterQueueId) return s
      const dlq = this.queue(`${p.bgId}/${p.envId}/${p.regionId}/${q.deadLetterQueueId}`, null, q.id)
      return dlq ? { ...s, deps: [...s.deps, dlq] } : s
    }
    if (!t) {
      if (q.fifo && !region.fifoAvailable) return this.blocked(step, `FIFO queues aren't available in the target region ${region.regionId}`)
      return this.add(withDlq(step))
    }
    if (neededBy) return null
    if (reconcileStatus === 'differs_acknowledged') return this.add({ ...step, action: 'skip', reason: 'Differences acknowledged' })
    const changed = changedFields('mq_queues', q, t.payload)
    const settled = this.settle(step, changed)
    return this.add(settled.action === 'update' && changed.includes('dead_letter_queue') ? withDlq(settled) : settled)
  }

  exchange(objectId: string, reconcileStatus: string | null): void {
    const key = `exchange:${objectId}`
    if (this.steps.has(key)) return
    const p = parts(objectId)
    const env = p ? this.envs.get(`${p.bgId}/${p.envId}`) : undefined
    if (!p || !env) return
    const row = env.source.get(objectId)
    const payload = row?.payload as { exchange: MqExchange; bindings?: MqBinding[] } | undefined
    const { region, reason: noRegion } = regionFor(env, p.regionId)
    const step = this.base(env, 'mq_exchanges', key, p.id, p.regionId, region)
    if (!payload) {
      this.blocked(step, `${p.id} isn't in the last sync of ${env.where}. Sync again.`)
      return
    }
    if (env.blocked) {
      this.blocked(step, env.blocked)
      return
    }
    if (!region) {
      this.blocked(step, noRegion ?? 'No target region')
      return
    }
    const e = payload.exchange
    const targetId = `${env.targetBgId}/${env.targetEnvId}/${region.regionId}/${e.id}`
    const t = env.target.get(targetId)
    if (t) step.params.targetObjectId = targetId
    if (reconcileStatus === 'differs_acknowledged') {
      this.add({ ...step, action: 'skip', reason: 'Differences acknowledged' })
      return
    }
    if (!t && e.fifo && !region.fifoAvailable) {
      this.blocked(step, `FIFO exchanges aren't available in the target region ${region.regionId}`)
      return
    }
    this.add(t ? this.settle(step, changedFields('mq_exchanges', payload, t.payload, (f) => !isBindingField(f))) : step)

    const sourceFields = mqFields('mq_exchanges', payload)
    const targetFields = t ? mqFields('mq_exchanges', t.payload) : {}
    for (const b of payload.bindings ?? []) {
      const field = `binding → ${b.queueId}`
      const bound = this.base(env, 'mq_bindings', `binding:${objectId}/${b.queueId}`, `${e.id} → ${b.queueId}`, p.regionId, region)
      bound.deps.push(key)
      const queue = this.queue(`${p.bgId}/${p.envId}/${b.regionId}/${b.queueId}`, null, `the binding from ${e.id}`)
      if (queue) bound.deps.push(queue)
      if (Object.keys(b.rule).length) bound.params.rule = b.rule
      const have = targetFields[field]
      if (have === undefined || have === null) this.add(bound)
      else if (have === sourceFields[field]) this.add({ ...bound, action: 'skip', reason: 'In the target, same routing rules' })
      // Changing an existing binding's rules isn't automated yet (no HAR of it).
      else {
        this.add({
          ...bound,
          action: 'manual',
          reason: "Routing rules differ: change them in the target's MQ UI, or Acknowledge the difference in Discover",
          params: { ...bound.params, changes: ['routing rules'] }
        })
      }
    }
  }

  // An existing destination: skip, update the mutable settings, or manual for the fixed ones.
  private settle(step: Step, changed: string[]): Step {
    if (changed.length === 0) return { ...step, action: 'skip', reason: 'In the target, settings match' }
    const fixed = changed.filter((f) => FIXED.has(f))
    if (fixed.length) {
      return {
        ...step,
        action: 'manual',
        reason:
          `${fixed.join(' and ')} differ${fixed.length === 1 ? 's' : ''}, and MQ can't change ${fixed.length === 1 ? 'it' : 'them'} after create: ` +
          'delete and recreate it in the target (its messages are lost), or Acknowledge the difference in Discover',
        params: { ...step.params, changes: changed }
      }
    }
    return { ...step, action: 'update', reason: `Update ${changed.join(', ')}`, params: { ...step.params, changes: changed } }
  }

  // Steps in section order (then by name), every dependency first; a step
  // whose dependency is blocked or manual is blocked by it.
  ordered(): Step[] {
    const rank = (s: Step): number => SECTIONS.indexOf(s.category)
    const sorted = [...this.steps.values()].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name))
    const out: Step[] = []
    const seen = new Set<string>()
    const visit = (s: Step): void => {
      if (seen.has(s.key)) return
      seen.add(s.key)
      for (const d of s.deps) {
        const dep = this.steps.get(d)
        if (dep) visit(dep)
      }
      out.push(s)
    }
    sorted.forEach(visit)
    for (const s of out) {
      if (s.action !== 'create' && s.action !== 'update') continue
      const stuck = s.deps.map((d) => this.steps.get(d)).filter((d): d is Step => d?.action === 'blocked' || d?.action === 'manual')
      if (stuck.length === 0) continue
      s.action = 'blocked'
      s.reason = `Waits for ${stuck.map((d) => d.name.split(' — ')[0]).join(', ')}`
      s.blockers = stuck.map((d) => ({ category: d.category, objectId: d.key, name: d.name, reason: d.reason }))
    }
    return out
  }
}

export async function buildMqPlan(ctx: AssetContext): Promise<BuiltPlan> {
  const { rows: all, outsideScope } = await selectedForPlan(ctx)
  const rows = all.filter((r) => MQ_CATEGORIES.includes(r.category))
  const envKeys = [...new Set(rows.map((r) => parts(r.objectId)).filter((p) => !!p).map((p) => `${p!.bgId}/${p!.envId}`))]
  const planner = new Planner(await loadEnvs(ctx, envKeys))
  for (const r of rows) {
    if (r.category === 'mq_queues') planner.queue(r.objectId, r.reconcileStatus)
    else planner.exchange(r.objectId, r.reconcileStatus)
  }

  const steps = planner.ordered()
  const seqOf = new Map(steps.map((s, n) => [s.key, n + 1]))
  const items: PlanItem[] = steps.map((s, n) => {
    const deps = s.deps.map((d) => seqOf.get(d)).filter((x): x is number => x !== undefined)
    return {
      seq: n + 1,
      category: s.category,
      sourceObjectId: s.key,
      name: s.name,
      parentSeq: deps[0] ?? null,
      action: s.action,
      reason: s.reason,
      blockers: s.blockers,
      params: { ...s.params, ...(deps.length > 0 && { dependsOnSeqs: deps }) }
    }
  })
  const signature = sha({
    scope: ctx.scope.map((e) => `${e.bgId}/${e.envId ?? ''}`).sort(),
    selected: rows.map((r) => `${r.category}:${r.objectId}`).sort()
  })
  const version = sha(items.map((i) => [i.sourceObjectId, i.action, i.reason, i.params]))
  return { items, signature, version, outsideScope }
}
