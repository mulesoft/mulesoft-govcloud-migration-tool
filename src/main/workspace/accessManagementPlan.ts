/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { createHash } from 'crypto'
import { bgMap, structure } from '../catalog/structure'
import { selectedForPlan, type AssetContext, type PlanSourceRow } from '../db/repositories/assets'
import type { PlanAction, PlanBlocker, PlanItem } from '../../shared/workspaceTypes'

// Access Management Plan (MIGRATION_WORKSPACE_PLAN.md §5, W-4d): the wave's
// selection in scope, turned into ordered actions from the catalog and the
// mapping alone (no REST beyond the cached org structure). Dependency order
// is BG (parents first) → environments → teams → role groups → users →
// connected apps → trusted domains.

const CATEGORY_ORDER = [
  'business_groups',
  'environments',
  'teams',
  'role_groups',
  'users',
  'connected_apps',
  'trusted_domains'
]

// Differences Execute tops up on an object that already exists.
const UPDATE_REASONS: Record<string, string> = {
  teams: 'In the target; Execute adds the missing roles',
  connected_apps: 'In the target; Execute adds the missing permission scopes',
  role_groups: 'In the target; Execute adds the missing roles'
}

export interface BuiltPlan {
  items: PlanItem[]
  // The selection the plan covers, and the facts its actions came from.
  signature: string
  version: string
  outsideScope: number
}

const sha = (v: unknown): string => createHash('sha256').update(JSON.stringify(v)).digest('hex')

function actionFor(row: PlanSourceRow): { action: PlanAction; reason: string } {
  switch (row.reconcileStatus) {
    case null:
    case 'pending':
      return {
        action: 'create',
        reason: row.category === 'users' ? 'Invite: the user joins the target when they accept' : 'Not in the target'
      }
    case 'exists':
    case 'created':
      return { action: 'skip', reason: 'Already in the target' }
    case 'invited':
      return { action: 'skip', reason: 'Invited; waiting for the user to accept' }
    case 'differs_acknowledged':
      return { action: 'skip', reason: 'In the target; differences acknowledged' }
    case 'differs': {
      const update = UPDATE_REASONS[row.category]
      if (update) return { action: 'update', reason: update }
      // A matched user (P6): Execute adds the missing teams, role groups and direct roles; the five fields stay.
      const access = row.category === 'users' ? (row.accessCount ?? 0) : 0
      if (access > 0) {
        const other = (row.diffCount ?? 0) - access
        return {
          action: 'update',
          reason:
            `In the target; Execute adds ${access} missing team(s), role group(s) and role(s) the target user hasn't got` +
            (other > 0 ? `. ${other} other differing field(s) stay: acknowledge them in Discover.` : '')
        }
      }
      const n = row.diffCount ? `${row.diffCount} ` : ''
      return {
        action: 'manual',
        reason:
          row.category === 'users'
            ? `In the target with ${n}differing field(s) the tool can't change. Acknowledge them in Discover, or fix the target.`
            : `In the target with ${n}differing field(s) the tool can't change. Acknowledge them in Discover, or fix the target.`
      }
    }
    // User matching (USER_ONBOARDING_PLAN.md P4): settled on Discover, not by Execute.
    case 'ambiguous':
      return { action: 'manual', reason: 'Several target users have this email. Choose the right one in Discover, then re-plan.' }
    case 'conflict':
      return { action: 'manual', reason: 'Its target user is also the match for another source user. Choose in Discover, then re-plan.' }
    case 'idp_mismatch':
      return {
        action: 'manual',
        reason: 'The target has a user with this email on another identity provider. Choose it in Discover if it is the same person, or "None of these" to invite a new one.'
      }
    case 'idp_not_linked':
      return {
        action: 'blocked',
        reason: "Its identity provider isn't linked to a target one. Link it on Discover's Identity providers card and sync Users again."
      }
    case 'skipped_unsupported':
      return {
        action: 'manual',
        reason:
          row.category === 'role_groups'
            ? "Built-in role group missing from the target business group; it can't be created"
            : 'Not supported by the tool'
      }
    default:
      return { action: 'manual', reason: `Unexpected status ${row.reconcileStatus}` }
  }
}

export async function buildAccessManagementPlan(ctx: AssetContext): Promise<BuiltPlan> {
  const [{ rows, outsideScope }, { orgIdMapping }, source] = await Promise.all([
    selectedForPlan(ctx),
    bgMap(),
    structure('source')
  ])
  const bgName = new Map(source.businessGroups.map((b) => [b.id, b.name]))
  const parentOf = new Map(source.businessGroups.map((b) => [b.id, b.parentId]))
  const depth = (id: string): number => {
    let n = 0
    for (let p = parentOf.get(id); p && n < 100; p = parentOf.get(p)) n++
    return n
  }
  const order = (c: string): number => {
    const i = CATEGORY_ORDER.indexOf(c)
    return i < 0 ? CATEGORY_ORDER.length : i
  }
  const sorted = [...rows].sort(
    (a, b) =>
      order(a.category) - order(b.category) ||
      (a.category === 'business_groups' ? depth(a.objectId) - depth(b.objectId) : 0) ||
      a.name.localeCompare(b.name) ||
      a.objectId.localeCompare(b.objectId)
  )

  // BGs this plan creates (seq) or can't create (blocked), for dependants.
  const bgSeq = new Map<string, number>()
  const blockedBgs = new Set<string>()
  const items: PlanItem[] = []

  // A BG an object depends on: in the target, created earlier in the plan,
  // or missing (blocked).
  function needBg(bgId: string): { parentSeq: number | null; blocker?: PlanBlocker; targetBgId?: string } {
    const target = orgIdMapping.get(bgId)
    if (target) return { parentSeq: null, targetBgId: target }
    const name = bgName.get(bgId) ?? bgId
    const seq = bgSeq.get(bgId)
    if (seq !== undefined) return { parentSeq: seq }
    return {
      parentSeq: null,
      blocker: {
        category: 'business_groups',
        objectId: bgId,
        name,
        reason: blockedBgs.has(bgId)
          ? `Business group ${name} is blocked too`
          : `Business group ${name} isn't in the target. Select it in Discover too.`
      }
    }
  }

  for (const row of sorted) {
    const seq = items.length + 1
    let { action, reason } = actionFor(row)
    let parentSeq: number | null = null
    const blockers: PlanBlocker[] = []
    const params: Record<string, unknown> = {}
    if (row.targetObjectId) params.targetObjectId = row.targetObjectId
    // Where it lives, for the Plan table's Business group column (a business group's own row has none).
    if (row.category !== 'business_groups') {
      params.sourceBgId = row.bgId
      params.sourceBgName = bgName.get(row.bgId) ?? null
    }

    const dependency =
      row.category === 'business_groups'
        ? row.parentId && action === 'create'
          ? row.parentId
          : null
        : row.category === 'environments' || row.category === 'role_groups'
          ? row.bgId
          : null
    if (dependency && (action === 'create' || action === 'update')) {
      const dep = needBg(dependency)
      parentSeq = dep.parentSeq
      if (dep.targetBgId) params.targetBgId = dep.targetBgId
      if (dep.blocker) {
        blockers.push(dep.blocker)
        action = 'blocked'
        reason = dep.blocker.reason
      }
    }
    if (row.category === 'business_groups') {
      if (action === 'create') bgSeq.set(row.objectId, seq)
      if (action === 'blocked') blockedBgs.add(row.objectId)
    }

    items.push({
      seq,
      category: row.category,
      sourceObjectId: row.objectId,
      name: row.name,
      parentSeq,
      action,
      reason,
      blockers,
      params
    })
  }

  const signature = sha({
    scope: ctx.scope.map((e) => `${e.bgId}/${e.envId ?? ''}`).sort(),
    selected: rows.map((r) => `${r.category}:${r.objectId}`).sort()
  })
  const version = sha(items.map((i) => [i.seq, i.category, i.sourceObjectId, i.action, i.reason, i.parentSeq, i.blockers]))
  return { items, signature, version, outsideScope }
}
