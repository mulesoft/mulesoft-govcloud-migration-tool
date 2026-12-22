/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { createHash } from 'crypto'
import { bgMap, envMap } from '../catalog/structure'
import { selectedForPlan, type AssetContext, type PlanSourceRow } from '../db/repositories/assets'
import { planApim } from '../apiManager/apimPlan'
import { raisedFollowUps } from '../db/repositories/followUps'
import { followUpHashReason, type ApimManualRow, type ApimPlanItem, type ApimSelectionRefs } from '../../shared/apimTypes'
import type { PlanItem } from '../../shared/workspaceTypes'
import { followUpKindLabel } from '../../shared/followUpLabels'
import type { BuiltPlan } from './accessManagementPlan'
import { omniRefs, readApimPlanOptions } from './apiManagerPlanOptions'

// API Manager Plan (MIGRATION_WORKSPACE_PLAN.md §9.1, W-6b). The wave's
// selected rows in scope, from the last sync, become ApimSelectionRefs;
// planApim (unchanged) reads the policies, tiers and contracts live and
// decides create / skip / blocked / manual. Each plan item is one step, its
// dependsOn kept as dependsOnSeqs; the plan-time follow-ups (D-codes) are
// manual steps of their own. Proxies are config only, not deployed (D4,
// decision B). Out of date is decided from the catalog alone (no REST).

interface Inputs {
  rows: PlanSourceRow[]
  refs: ApimSelectionRefs
  signature: string
  version: string
  outsideScope: number
}

const sha = (v: unknown): string => createHash('sha256').update(JSON.stringify(v)).digest('hex')

// "bgId/envId/id" → its parts; null for an id without an environment.
function envRef(objectId: string): { orgId: string; envId: string; id: string } | null {
  const [orgId, envId, id, ...rest] = objectId.split('/')
  return orgId && envId && id && rest.length === 0 ? { orgId, envId, id } : null
}

export async function apiManagerPlanInputs(ctx: AssetContext): Promise<Inputs> {
  const [{ rows, outsideScope }, options] = await Promise.all([selectedForPlan(ctx), readApimPlanOptions(ctx.waveId)])
  const refs: ApimSelectionRefs = { instances: [], automatedPolicies: [], groupInstances: [], clientAppIds: [], proxyTargets: {} }
  for (const row of rows) {
    if (row.category === 'client_apps') {
      refs.clientAppIds.push(row.objectId)
      continue
    }
    const ref = envRef(row.objectId)
    if (!ref) continue
    if (row.category === 'instances') refs.instances.push(ref)
    else if (row.category === 'automated_policies') refs.automatedPolicies.push(ref)
    else if (row.category === 'group_instances') refs.groupInstances.push(ref)
  }
  refs.omni = omniRefs(options, refs.instances)
  refs.omniGateways = options.omniGateways
  const sorted = (o: Record<string, unknown>): [string, unknown][] => Object.entries(o).sort(([a], [b]) => a.localeCompare(b))
  const signature = sha({
    scope: ctx.scope.map((e) => `${e.bgId}/${e.envId ?? ''}`).sort(),
    selected: rows.map((r) => `${r.category}:${r.objectId}`).sort(),
    // Only when set, so plans built before the gateway options stay up to date.
    ...(Object.keys(refs.omni).length > 0 && { omni: sorted(refs.omni) }),
    ...(Object.keys(refs.omniGateways).length > 0 && { omniGateways: sorted(refs.omniGateways) })
  })
  const version = sha(rows.map((r) => [r.category, r.objectId, r.reconcileStatus, r.targetObjectId]))
  return { rows, refs, signature, version, outsideScope }
}

// Every selected instance's mapped target env → 'none' (config only, D4).
async function configOnlyProxies(refs: ApimSelectionRefs): Promise<Record<string, string>> {
  const [bgs, envs] = await Promise.all([bgMap(), envMap()])
  const out: Record<string, string> = {}
  for (const r of refs.instances) {
    const t = bgs.targetFor.get(r.orgId)
    const te = t ? envs.get(`${r.orgId}:${r.envId}`) : undefined
    if (t && te) out[`${t.id}/${te}`] = 'none'
  }
  return out
}

// Plan sections in dependency order: each section's steps get one run of
// numbers, sorted by name (then where).
const KIND_ORDER = ['automated_policy', 'instance', 'tier', 'policy', 'api_group', 'group_tier', 'client_app', 'contract']

function bySection(items: ApimPlanItem[]): ApimPlanItem[] | null {
  const rank = (i: ApimPlanItem): number => {
    const r = KIND_ORDER.indexOf(i.kind)
    return r < 0 ? KIND_ORDER.length : r
  }
  const sorted = [...items].sort((a, b) => rank(a) - rank(b) || a.label.localeCompare(b.label) || a.where.localeCompare(b.where))
  const at = new Map(sorted.map((i, n) => [i.key, n]))
  // Only if every dependency still comes first.
  return sorted.every((i, n) => i.dependsOn.every((d) => (at.get(d) ?? -1) < n)) ? sorted : null
}

// planApim's items with every dependency before its dependants.
function ordered(items: ApimPlanItem[]): ApimPlanItem[] {
  const byKey = new Map(items.map((i) => [i.key, i]))
  const out: ApimPlanItem[] = []
  const seen = new Set<string>()
  const visit = (i: ApimPlanItem): void => {
    if (seen.has(i.key)) return
    seen.add(i.key)
    for (const d of i.dependsOn) {
      const dep = byKey.get(d)
      if (dep) visit(dep)
    }
    out.push(i)
  }
  items.forEach(visit)
  return out
}

const followUpKey = (r: ApimManualRow): string => `fu:${sha([r.object, r.where, followUpHashReason(r.reason), r.detail]).slice(0, 32)}`

export async function buildApiManagerPlan(ctx: AssetContext): Promise<BuiltPlan> {
  const inputs = await apiManagerPlanInputs(ctx)
  const refs = { ...inputs.refs, proxyTargets: await configOnlyProxies(inputs.refs) }
  const empty = !refs.instances.length && !refs.automatedPolicies.length && !refs.groupInstances.length && !refs.clientAppIds.length
  let planned = empty ? { items: [], manual: [], unmapped: [], proxyEnvs: [] } : await planApim(refs)
  // A proxy env the stored structure didn't map (planApim matches envs by name live): plan again, config only there too.
  const missed = planned.proxyEnvs.filter((p) => !refs.proxyTargets[p.key])
  if (missed.length) {
    for (const p of missed) refs.proxyTargets[p.key] = 'none'
    planned = await planApim(refs)
  }

  const items: PlanItem[] = []
  const seqOf = new Map<string, number>()
  const byKey = new Map(planned.items.map((i) => [i.key, i]))
  for (const p of bySection(planned.items) ?? ordered(planned.items)) {
    const seq = items.length + 1
    seqOf.set(p.key, seq)
    const deps = p.dependsOn.map((k) => seqOf.get(k)).filter((n): n is number => n !== undefined)
    const blockedDeps = p.dependsOn.map((k) => byKey.get(k)).filter((d): d is ApimPlanItem => d?.action === 'blocked')
    items.push({
      seq,
      category: p.kind,
      sourceObjectId: p.key,
      name: `${p.label} — ${p.where}`,
      parentSeq: deps[0] ?? null,
      action: p.action,
      reason: p.reason ?? (p.action === 'create' ? 'Not in the target' : null),
      blockers: blockedDeps.map((d) => ({ category: d.kind, objectId: d.key, name: d.label, reason: d.reason ?? 'blocked' })),
      params: {
        where: p.where,
        ...(p.targetOrgName && { targetOrgName: p.targetOrgName }),
        ...(p.envs?.length && { envs: p.envs }),
        ...(p.gateway && {
          proxy: p.gateway.proxy,
          gateway: p.gateway.gateway,
          ...(p.gateway.basePath && { basePath: p.gateway.basePath }),
          ...(p.gateway.omniGateway && { omniGateway: p.gateway.omniGateway })
        }),
        ...(deps.length > 0 && { dependsOnSeqs: deps })
      }
    })
  }
  const seenFollowUps = new Set<string>()
  const manual = [...planned.manual].sort((a, b) => a.object.localeCompare(b.object) || a.where.localeCompare(b.where))
  // Q3: a reminder for an object already in the target that the wave had before (open or resolved) isn't planned again.
  const raised = await raisedFollowUps({
    waveId: ctx.waveId,
    module: ctx.module,
    category: 'follow_up',
    sourceObjectIds: manual.filter((r) => r.onlyIfNew).map(followUpKey)
  })
  for (const r of manual) {
    const key = followUpKey(r)
    if (seenFollowUps.has(key) || (r.onlyIfNew && raised.has(`${key} ${r.reason}`))) continue
    seenFollowUps.add(key)
    items.push({
      seq: items.length + 1,
      category: 'follow_up',
      sourceObjectId: key,
      name: `${r.object} — ${r.where}`,
      parentSeq: null,
      action: 'manual',
      reason: `${followUpKindLabel(r.reason)}: ${r.detail}. ${r.todo}`,
      blockers: [],
      params: { object: r.object, where: r.where, reason: r.reason, detail: r.detail, todo: r.todo, ...(r.onlyIfNew && { onlyIfNew: true }) }
    })
  }
  return { items, signature: inputs.signature, version: inputs.version, outsideScope: inputs.outsideScope }
}
