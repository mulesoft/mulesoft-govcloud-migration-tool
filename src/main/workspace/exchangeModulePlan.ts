/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { createHash } from 'crypto'
import { getCatalogObjectsById } from '../db/repositories/catalog'
import { getPlanOptions } from '../db/repositories/planOptions'
import { selectedForPlan, type AssetContext, type PlanSourceRow } from '../db/repositories/assets'
import { planExchange } from '../exchange/exchangePlan'
import {
  compareVersions,
  EXCHANGE_LATEST_VERSIONS,
  exchangeVersionKey,
  type ExchangePlanItem,
  type ExchangePlanOptions,
  type ExchangeVersionRef
} from '../../shared/exchangeTypes'
import type { PlanAction, PlanItem } from '../../shared/workspaceTypes'
import type { BuiltPlan } from './accessManagementPlan'

// Exchange Plan (MIGRATION_WORKSPACE_PLAN.md §5, W-5b). The wave's selected
// assets in scope, from the last sync: an asset not in the target plans every
// source version, one that differs plans its missing versions, the rest are a
// skip row each. planExchange then resolves dependencies live, rechecks the
// target and orders every dependency first; each version is one plan step
// (publish → create). Whether a plan is out of date is decided from the
// catalog alone (exchangePlanInputs), so opening the stage costs no REST.

const MAX_VERSIONS = 2000

interface Inputs {
  rows: PlanSourceRow[]
  refs: ExchangeVersionRef[]
  // Selected assets with nothing to publish.
  skips: { row: PlanSourceRow; reason: string }[]
  // "Only the latest 5 versions": older missing versions left out, by asset (groupId/assetId).
  leftOut: Map<string, number>
  signature: string
  version: string
  outsideScope: number
}

const sha = (v: unknown): string => createHash('sha256').update(JSON.stringify(v)).digest('hex')

export async function readExchangePlanOptions(waveId: number): Promise<ExchangePlanOptions> {
  const o = (await getPlanOptions(waveId, 'exchange')).get('') as Partial<ExchangePlanOptions> | undefined
  return { latestOnly: o?.latestOnly === true }
}

function versionsOf(payload: unknown): string[] {
  const list = (payload as { versions?: { version?: unknown }[] } | undefined)?.versions
  return Array.isArray(list) ? list.map((v) => v.version).filter((v): v is string => typeof v === 'string') : []
}

export async function exchangePlanInputs(ctx: AssetContext): Promise<Inputs> {
  const [{ rows, outsideScope }, { latestOnly }] = await Promise.all([selectedForPlan(ctx), readExchangePlanOptions(ctx.waveId)])
  const [sources, targets] = await Promise.all([
    getCatalogObjectsById({ orgRole: 'source', orgId: ctx.rootId, module: 'exchange' }, rows.map((r) => r.objectId)),
    getCatalogObjectsById(
      { orgRole: 'target', orgId: ctx.targetOrgId, module: 'exchange' },
      rows.map((r) => r.targetObjectId).filter((t): t is string => !!t)
    )
  ])

  const refs: Inputs['refs'] = []
  const skips: Inputs['skips'] = []
  const leftOut = new Map<string, number>()
  for (const row of rows) {
    if (row.reconcileStatus === 'exists') {
      skips.push({ row, reason: 'Every version is in the target' })
      continue
    }
    if (row.reconcileStatus === 'differs_acknowledged') {
      skips.push({ row, reason: 'Missing versions acknowledged' })
      continue
    }
    const [groupId, assetId] = row.objectId.split('/')
    const have = new Set(row.targetObjectId ? versionsOf(targets.get(row.targetObjectId)?.payload) : [])
    const all = versionsOf(sources.get(row.objectId)?.payload).sort(compareVersions)
    const wanted = latestOnly ? all.slice(-EXCHANGE_LATEST_VERSIONS) : all
    const missing = wanted.filter((v) => !have.has(v))
    const older = latestOnly ? all.slice(0, -EXCHANGE_LATEST_VERSIONS).filter((v) => !have.has(v)).length : 0
    if (older > 0) leftOut.set(row.objectId, older)
    if (missing.length === 0) {
      skips.push({
        row,
        reason: older > 0
          ? `The latest ${EXCHANGE_LATEST_VERSIONS} versions are in the target; ${older} older version(s) left out (Only the latest ${EXCHANGE_LATEST_VERSIONS} versions)`
          : 'No versions to publish. Sync again if that looks wrong.'
      })
      continue
    }
    for (const version of missing) refs.push({ groupId, assetId, version })
  }

  const signature = sha({
    scope: ctx.scope.map((e) => `${e.bgId}/${e.envId ?? ''}`).sort(),
    selected: rows.map((r) => `${r.category}:${r.objectId}`).sort()
  })
  const version = sha({
    latestOnly,
    refs: refs.map((r) => exchangeVersionKey(r.groupId, r.assetId, r.version)),
    skips: skips.map((s) => [s.row.objectId, s.reason])
  })
  return { rows, refs, skips, leftOut, signature, version, outsideScope }
}

const ACTION: Record<ExchangePlanItem['action'], PlanAction> = { publish: 'create', skip: 'skip', blocked: 'blocked' }

export async function buildExchangePlan(ctx: AssetContext): Promise<BuiltPlan> {
  const inputs = await exchangePlanInputs(ctx)
  if (inputs.refs.length > MAX_VERSIONS) {
    throw new Error(`${inputs.refs.length} versions to publish; select fewer assets (up to ${MAX_VERSIONS} versions per plan)`)
  }
  const planned = inputs.refs.length
    ? await planExchange({ versions: inputs.refs })
    : { items: [], unmappedGroups: [] }

  const items: PlanItem[] = []
  const seqOf = new Map<string, number>()
  for (const p of planned.items) {
    const seq = items.length + 1
    seqOf.set(p.key, seq)
    const deps = p.dependsOn.map((k) => seqOf.get(k)).filter((n): n is number => n !== undefined)
    const blockedDep = p.dependsOn.map((k) => planned.items.find((i) => i.key === k)).find((d) => d?.action === 'blocked')
    items.push({
      seq,
      category: p.type ?? 'external',
      sourceObjectId: p.key,
      name: `${p.name} ${p.version}`,
      parentSeq: deps[0] ?? null,
      action: ACTION[p.action],
      reason:
        p.action === 'publish'
          ? p.origin === 'dependency'
            ? 'Not in the target; needed by a selected version'
            : inputs.leftOut.has(`${p.groupId}/${p.assetId}`)
              ? `Not in the target; one of the latest ${EXCHANGE_LATEST_VERSIONS} (${inputs.leftOut.get(`${p.groupId}/${p.assetId}`)} older version(s) left out)`
              : 'Not in the target'
          : (p.reason ?? null),
      blockers:
        p.action === 'blocked' && blockedDep
          ? [{ category: blockedDep.type ?? 'external', objectId: blockedDep.key, name: `${blockedDep.name} ${blockedDep.version}`, reason: blockedDep.reason ?? 'blocked' }]
          : [],
      params: {
        groupId: p.groupId,
        assetId: p.assetId,
        version: p.version,
        origin: p.origin,
        ...(p.sourceOrgId && { sourceBgId: p.sourceOrgId }),
        ...(p.targetOrgId && { targetBgId: p.targetOrgId }),
        ...(deps.length > 0 && { dependsOnSeqs: deps })
      }
    })
  }
  for (const s of inputs.skips) {
    items.push({
      seq: items.length + 1,
      category: s.row.category,
      sourceObjectId: s.row.objectId,
      name: s.row.name,
      parentSeq: null,
      action: 'skip',
      reason: s.reason,
      blockers: [],
      params: s.row.targetObjectId ? { targetObjectId: s.row.targetObjectId } : {}
    })
  }
  return { items, signature: inputs.signature, version: inputs.version, outsideScope: inputs.outsideScope }
}
