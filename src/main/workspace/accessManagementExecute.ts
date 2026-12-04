/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { randomUUID } from 'crypto'
import { replicateCategory, type ReplicateItemResult } from '../anypoint/replicate'
import type { InventoryCategoryKey } from '../anypoint/inventory'
import { reconcileCategory } from '../db/reconcile'
import * as runs from '../db/repositories/runs'
import * as plans from '../db/repositories/plans'
import * as locks from '../db/repositories/locks'
import * as followUps from '../db/repositories/followUps'
import * as waves from '../db/repositories/waves'
import { getPlanOptions } from '../db/repositories/planOptions'
import { logError, logInfo } from '../logging/logger'
import { withLogRun, withLogStep } from '../logging/runLog'
import { executeLogMeta, executeLogStatus } from './runLogMeta'
import { logStepOutcome, logRunFinished } from './activityLog'
import { clearStop, stopRequestedBy, stoppedMessage } from './runStop'
import { retryAfterSignIn } from './sessionPause'
import { abortStaleRun, failRun } from './interruptedRun'
import { phaseCategories, type PhaseCategoryKey } from '../../shared/phases'
import { bgCreateKey, type BgCreateOverrides } from '../../shared/businessGroupCreate'
import type { PlanItem, RunItemStatus, StepDetails } from '../../shared/workspaceTypes'

// Access Management Execute (MIGRATION_WORKSPACE_PLAN.md §5, W-4e): runs a
// saved plan's create/update steps category by category in plan order,
// through replicate.ts limited to the plan's source ids. Every step is
// recorded in migration_run_item; each category is re-reconciled afterwards
// so the catalog shows the new state. One run at a time per source org,
// held by a migration_lock lease. At the end, manual work left over is written
// to migration_follow_up (W-4f) and follow-ups of steps now done are closed.

const MODULE = 'access_management' as const
const SCOPE_KEY = 'execute'
const LEASE_SECONDS = 30 * 60
const KNOWN = new Set<string>(phaseCategories(MODULE))

// The run this process is executing, if any (-1 while it starts).
let active: number | null = null
export const activeRunId = (): number | null => active

const actionable = (i: PlanItem): boolean => i.action === 'create' || i.action === 'update'

type Outcome = { status: RunItemStatus; message?: string; details?: StepDetails }

function outcome(item: PlanItem, r: ReplicateItemResult | undefined, error?: string): Outcome {
  if (!r) {
    return {
      status: 'failed',
      message: error ?? "No result: the object is gone from the source, or the business group it goes under wasn't created"
    }
  }
  switch (r.status) {
    case 'created':
    case 'invited':
    case 'updated':
    case 'failed':
      return { status: r.status, message: r.detail, details: r.details }
    case 'skipped_exists':
      // An update tops up an existing object; replicate reports that as skipped_exists.
      if (item.action === 'update' && !r.detail?.startsWith('in sync')) return { status: 'updated', message: r.detail, details: r.details }
      return { status: 'skipped', message: ['Already in the target', r.detail].filter(Boolean).join(': '), details: r.details }
    case 'skipped_unsupported':
      return { status: 'skipped', message: r.detail, details: r.details }
  }
}

export async function startAccessManagementRun(args: {
  planId: number
  waveId: number
  items: PlanItem[]
  sourceOrgId: string
  actor: string
}): Promise<number> {
  if (active !== null) throw new Error('Execute is already running')
  active = -1
  const lock = { sourceOrgId: args.sourceOrgId, module: MODULE, scopeKey: SCOPE_KEY, holder: `${args.actor} ${randomUUID()}`.slice(0, 255) }
  let runId: number
  try {
    if (!(await locks.acquireLock({ ...lock, leaseSeconds: LEASE_SECONDS }))) {
      // Only this app holds locks (one instance, cleared at start), so `active` catches this first.
      throw new Error('Execute is already running')
    }
    try {
      runId = await runs.startRun(args.planId, args.actor)
    } catch (err) {
      await locks.releaseLock(lock)
      throw err
    }
  } catch (err) {
    active = null
    throw err
  }
  active = runId

  // One log run per Execute run, ending when the run does (RUN_LOGS_PLAN.md §2.1).
  void withLogRun(
    executeLogMeta(MODULE, runId, args),
    () =>
      execute(runId, args, lock).catch(async (err) => {
        logError(`Execute run #${runId} stopped: ${(err as Error).message}`)
        await failRun(runId, writeFollowUps)
      }),
    () => executeLogStatus(runId)
  )
    .finally(async () => {
      active = null
      clearStop(runId)
      await locks.releaseLock(lock).catch(() => undefined)
    })
  return runId
}

async function execute(
  runId: number,
  run: { planId: number; waveId: number; items: PlanItem[]; actor: string },
  lock: { sourceOrgId: string; module: string; scopeKey: string; holder: string }
): Promise<void> {
  const { items } = run
  // Business group create values changed on the Plan drawer, read when the run starts.
  const saved = await getPlanOptions(run.waveId, MODULE)
  const overrides = new Map<string, BgCreateOverrides>()
  for (const it of items) {
    const o = saved.get(bgCreateKey(it.sourceObjectId)) as { entitlements?: BgCreateOverrides } | undefined
    if (it.category === 'business_groups' && o?.entitlements) overrides.set(it.sourceObjectId, o.entitlements)
  }
  const outcomes = new Map<number, Outcome>()
  const bySeq = new Map(items.map((i) => [i.seq, i]))
  const record = async (seq: number, status: RunItemStatus, message?: string, targetObjectId?: string, details?: StepDetails): Promise<void> => {
    if (status !== 'running') outcomes.set(seq, { status, message, details })
    await runs.recordRunItem({ runId, seq, status, targetObjectId, message, details })
    await logStepOutcome(runId, bySeq.get(seq)!, status, message, details)
  }
  for (const it of items) {
    if (!actionable(it)) await record(it.seq, 'skipped', `${it.action}: ${it.reason}`)
  }

  // Steps that failed, or didn't run because a step they depend on failed.
  const failed = new Set<number>()
  // Steps not run because the user stopped the run.
  const stopped = new Set<number>()
  let done = 0
  const categories = [...new Set(items.filter(actionable).map((i) => i.category))]
  // The re-sync after each category reads the wave's business groups only.
  const scope = new Set((await waves.getWaveScope(run.waveId)).map((e) => e.bgId))

  for (const category of categories) {
    // A stop takes effect between types: replicate runs a type as one batch.
    const stoppedBy = stopRequestedBy(runId)
    if (stoppedBy) {
      for (const it of items.filter((i) => i.category === category && actionable(i))) {
        stopped.add(it.seq)
        await record(it.seq, 'skipped', stoppedMessage(stoppedBy))
      }
      continue
    }
    await locks.renewLock({ ...lock, leaseSeconds: LEASE_SECONDS })
    const todo: PlanItem[] = []
    for (const it of items.filter((i) => i.category === category && actionable(i))) {
      if (it.parentSeq !== null && failed.has(it.parentSeq)) {
        failed.add(it.seq)
        await record(it.seq, 'skipped', `Not run: step #${it.parentSeq} failed`)
      } else if (!KNOWN.has(category)) {
        failed.add(it.seq)
        await record(it.seq, 'failed', `Execute can't handle ${category}`)
      } else {
        todo.push(it)
      }
    }
    if (todo.length === 0) continue

    for (const it of todo) await runs.recordRunItem({ runId, seq: it.seq, status: 'running' })
    logInfo(`Execute run #${runId}: ${category}, ${todo.length} step(s)`)
    let results: ReplicateItemResult[] = []
    let error: string | undefined
    try {
      // One step per category batch, so its entries carry the category (not one object).
      // replicate.ts reports a lapsed token as failed items, not a throw.
      results = (
        await retryAfterSignIn(
          runId,
          () => locks.renewLock({ ...lock, leaseSeconds: LEASE_SECONDS }),
          () =>
            withLogStep({ category }, () =>
              replicateCategory({
                category: category as InventoryCategoryKey,
                sourceIds: todo.map((i) => i.sourceObjectId),
                businessGroupOverrides: category === 'business_groups' ? overrides : undefined
              })
            ),
          (r) => r.items.some((i) => i.status === 'failed')
        )
      ).items
    } catch (err) {
      error = (err as Error).message
    }
    const bySource = new Map(results.map((r) => [r.sourceId, r]))
    for (const it of todo) {
      const r = bySource.get(it.sourceObjectId)
      const { status, message, details } = outcome(it, r, error)
      if (status === 'failed') failed.add(it.seq)
      else if (status !== 'skipped') done++
      await record(it.seq, status, message, r?.targetId, details)
    }

    // Refresh the catalog for this category; the run's own results stand if it fails.
    try {
      await reconcileCategory(MODULE, category as PhaseCategoryKey, scope)
    } catch (err) {
      logError(`Execute run #${runId}: re-sync of ${category} failed: ${(err as Error).message}`)
    }
  }

  try {
    await writeFollowUps(run, outcomes, stopped)
  } catch (err) {
    logError(`Execute run #${runId}: follow-ups not written: ${(err as Error).message}`)
  }
  const status = stopped.size ? 'stopped' : failed.size === 0 ? 'succeeded' : done === 0 ? 'failed' : 'partial'
  await runs.finishRun(runId, status)
  await plans.setPlanStatus(run.planId, 'executed')
  logRunFinished(runId, status, outcomes)
}

// Details of a successful step that still leave something to do by hand.
// e.g. "not assignable via API, set manually", "teams not in target (sync Teams
// first)", "12 role(s) skipped — target business group/environment not found".
const MANUAL_HINT = /set manually|set by hand|sync [a-z ]+ first|not found/i

// The step's hand work by name, from its details' manual sections: "Title: a; b. Note".
function manualText(details: StepDetails | undefined): string | undefined {
  const parts = (details?.sections ?? [])
    .filter((s) => s.kind === 'manual')
    .map((s) => `${s.title}: ${s.items.join('; ')}.${s.note ? ` ${s.note}` : ''}`)
  return parts.length ? parts.join(' ') : undefined
}

// Follow-up reason codes for Access Management (the column's D1…D11 are API Manager's).
function followUpFor(it: PlanItem, o: Outcome | undefined): { reason: string; whatToDo: string } | null {
  if (it.action === 'manual' || it.action === 'blocked') return { reason: it.action, whatToDo: it.reason ?? `${it.action} step` }
  if (it.action === 'skip' || !o) return null
  const manual = manualText(o.details)
  if (o.status === 'failed') {
    return { reason: 'failed', whatToDo: manual ?? `${o.message ?? 'Failed'}. Fix it, then re-plan and run again.` }
  }
  if (o.status === 'skipped' && o.message?.startsWith('Not run')) {
    return { reason: 'failed', whatToDo: `${o.message}. Fix that step, then re-plan and run again.` }
  }
  if (manual || (o.message && MANUAL_HINT.test(o.message))) return { reason: 'manual', whatToDo: manual ?? o.message! }
  return null
}

// Steps not run because of a stop keep their follow-ups as they were.
async function writeFollowUps(
  run: { waveId: number; items: PlanItem[]; actor: string },
  outcomes: Map<number, Outcome>,
  stopped: Set<number>
): Promise<void> {
  for (const it of run.items) {
    if (stopped.has(it.seq)) continue
    const key = { waveId: run.waveId, module: MODULE, category: it.category, sourceObjectId: it.sourceObjectId }
    const f = followUpFor(it, outcomes.get(it.seq))
    // F25: a skip step doesn't mean the hand work is done, so its Manual follow-ups stay open until they're resolved
    // or the object's differences are acknowledged on Discover.
    const keepReason = f?.reason ?? (it.action === 'skip' ? 'manual' : undefined)
    await followUps.resolveFollowUpsFor({ ...key, actor: run.actor, keepReason })
    if (f) await followUps.upsertFollowUp({ ...key, ...f, actor: run.actor })
  }
}

// A 'running' run nobody is executing: no process holds its lock.
export async function abortIfStale(runId: number, sourceOrgId: string): Promise<boolean> {
  if (active === runId) return false
  if (await locks.isLocked(sourceOrgId, MODULE, SCOPE_KEY)) return false
  await abortAccessManagementRun(runId)
  return true
}

// Aborts a run nobody is executing and writes the follow-ups of the steps it got through (F52).
export const abortAccessManagementRun = (runId: number): Promise<void> => abortStaleRun(runId, writeFollowUps)
