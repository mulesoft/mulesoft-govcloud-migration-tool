/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { randomUUID } from 'crypto'
import { publishExchangeVersion } from '../exchange/exchangePublish'
import { recheckExchangeAsset } from '../exchange/exchangeSync'
import { leftBehindNote } from '../exchange/tempFiles'
import * as runs from '../db/repositories/runs'
import * as plans from '../db/repositories/plans'
import * as locks from '../db/repositories/locks'
import * as followUps from '../db/repositories/followUps'
import { logError } from '../logging/logger'
import { withLogRun, withLogStep } from '../logging/runLog'
import { executeLogMeta, executeLogStatus } from './runLogMeta'
import { logStepOutcome, logRunFinished } from './activityLog'
import { clearStop, stopRequestedBy, stoppedMessage } from './runStop'
import { retryAfterSignIn } from './sessionPause'
import { abortStaleRun, failRun } from './interruptedRun'
import { EXCHANGE_TYPE_SET } from '../../shared/exchangeTypes'
import type { PlanItem, RunItemStatus } from '../../shared/workspaceTypes'

// Exchange Execute (MIGRATION_WORKSPACE_PLAN.md §5, W-5c): runs a saved plan's
// create steps one version at a time in plan order (dependencies first)
// through publishExchangeVersion, which re-checks everything live. A step
// whose dependency failed isn't run. Every step is recorded in
// migration_run_item; the touched assets are rechecked afterwards so Discover
// shows the new state, and follow-ups are written. One run at a time per
// source org, held by a migration_lock lease. A run stopped by a quit shows
// as aborted; Re-plan picks up the rest (the planner skips versions already
// in the target).

const MODULE = 'exchange' as const
const SCOPE_KEY = 'execute'
const LEASE_SECONDS = 30 * 60

// The run this process is executing, if any (-1 while it starts).
let active: number | null = null
export const exchangeRunActive = (): boolean => active !== null

interface Outcome {
  status: RunItemStatus
  message?: string
}

export async function startExchangeRun(args: {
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

const dependsOn = (it: PlanItem): number[] => {
  const seqs = it.params.dependsOnSeqs
  return Array.isArray(seqs) ? seqs.filter((n): n is number => typeof n === 'number') : []
}

async function execute(
  runId: number,
  run: { planId: number; waveId: number; items: PlanItem[]; actor: string },
  lock: { sourceOrgId: string; module: string; scopeKey: string; holder: string }
): Promise<void> {
  const outcomes = new Map<number, Outcome>()
  const bySeq = new Map(run.items.map((i) => [i.seq, i]))
  const record = async (seq: number, o: Outcome, targetObjectId?: string): Promise<void> => {
    outcomes.set(seq, o)
    await runs.recordRunItem({ runId, seq, status: o.status, targetObjectId, message: o.message })
    await logStepOutcome(runId, bySeq.get(seq)!, o.status, o.message)
  }
  // Steps that failed, or didn't run because a step they depend on failed.
  const failed = new Set<number>()
  // Steps not run because the user stopped the run.
  const stopped = new Set<number>()
  // Source assets ("groupId/assetId" by type) a step touched, to recheck.
  const touched = new Map<string, string>()
  let done = 0

  for (const it of run.items) {
    if (it.action !== 'create') {
      await record(it.seq, { status: 'skipped', message: `${it.action}: ${it.reason ?? ''}`.trim() })
      continue
    }
    const stoppedBy = stopRequestedBy(runId)
    if (stoppedBy) {
      stopped.add(it.seq)
      await record(it.seq, { status: 'skipped', message: stoppedMessage(stoppedBy) })
      continue
    }
    const failedDep = dependsOn(it).find((s) => failed.has(s))
    if (failedDep !== undefined) {
      failed.add(it.seq)
      await record(it.seq, { status: 'skipped', message: `Not run: step #${failedDep} failed` })
      continue
    }
    const { groupId, assetId, version } = it.params as { groupId?: unknown; assetId?: unknown; version?: unknown }
    await locks.renewLock({ ...lock, leaseSeconds: LEASE_SECONDS })
    await runs.recordRunItem({ runId, seq: it.seq, status: 'running' })
    try {
      const res = await retryAfterSignIn(runId, () => locks.renewLock({ ...lock, leaseSeconds: LEASE_SECONDS }), () =>
        withLogStep({ seq: it.seq, category: it.category, objectId: it.sourceObjectId }, () =>
          publishExchangeVersion({ groupId, assetId, version })
        )
      )
      const target = typeof it.params.targetBgId === 'string' ? `${it.params.targetBgId}/${assetId}/${version}` : undefined
      await record(it.seq, { status: res.status === 'created' ? 'created' : 'skipped', message: res.detail }, target)
      if (res.status === 'created') done++
    } catch (err) {
      failed.add(it.seq)
      await record(it.seq, { status: 'failed', message: (err as Error).message })
    }
    if (EXCHANGE_TYPE_SET.has(it.category)) touched.set(`${groupId}/${assetId}`, it.category)
  }

  // Refresh the touched assets; the run's own results stand if one fails
  // (e.g. a dependency from a business group that isn't synced).
  for (const [objectId, category] of touched) {
    try {
      await recheckExchangeAsset(category, objectId)
    } catch (err) {
      logError(`Execute run #${runId}: recheck of ${objectId} failed: ${(err as Error).message}`)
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

// Follow-up reason codes, as Access Management: manual, blocked, failed.
function followUpFor(it: PlanItem, o: Outcome | undefined): { reason: string; whatToDo: string } | null {
  if (it.action === 'blocked' || it.action === 'manual') return { reason: it.action, whatToDo: it.reason ?? `${it.action} step` }
  if (it.action !== 'create' || !o) return null
  if (o.status === 'failed') return { reason: 'failed', whatToDo: `${o.message ?? 'Failed'}. Fix it, then re-plan and run again.` }
  if (o.status === 'skipped' && o.message?.startsWith('Not run')) {
    return { reason: 'failed', whatToDo: `${o.message}. Fix that step, then re-plan and run again.` }
  }
  // Published, but tags or the deprecated status didn't take.
  if (o.message?.includes('not applied')) return { reason: 'manual', whatToDo: o.message }
  // Published, but a temp folder couldn't be deleted: the user clears it by hand.
  const leftover = leftBehindNote(o.message)
  if (leftover) return { reason: 'manual', whatToDo: leftover }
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
    await followUps.resolveFollowUpsFor({ ...key, actor: run.actor, keepReason: f?.reason })
    if (f) await followUps.upsertFollowUp({ ...key, ...f, actor: run.actor })
  }
}

// A 'running' run nobody is executing: no process holds its lock.
export async function abortExchangeRunIfStale(runId: number, sourceOrgId: string): Promise<boolean> {
  if (active === runId) return false
  if (await locks.isLocked(sourceOrgId, MODULE, SCOPE_KEY)) return false
  await abortExchangeRun(runId)
  return true
}

// Aborts a run nobody is executing and writes the follow-ups of the steps it got through (F52).
export const abortExchangeRun = (runId: number): Promise<void> => abortStaleRun(runId, writeFollowUps)
