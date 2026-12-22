/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { createHash, randomUUID } from 'crypto'
import { apimTargetId, executeApimItem } from '../apiManager/apimPlan'
import { syncApimClientApps, syncApimEnvironment } from '../apiManager/apimSync'
import * as runs from '../db/repositories/runs'
import * as plans from '../db/repositories/plans'
import * as locks from '../db/repositories/locks'
import * as followUps from '../db/repositories/followUps'
import type { AssetContext } from '../db/repositories/assets'
import { logError, logInfo } from '../logging/logger'
import { withLogRun, withLogStep } from '../logging/runLog'
import { executeLogMeta, executeLogStatus } from './runLogMeta'
import { logStepOutcome, logRunFinished } from './activityLog'
import { clearStop, stopRequestedBy, stoppedMessage } from './runStop'
import { retryAfterSignIn } from './sessionPause'
import { abortStaleRun, failRun } from './interruptedRun'
import { followUpHashReason, type ApimManualRow } from '../../shared/apimTypes'
import type { PlanItem, RunItemStatus } from '../../shared/workspaceTypes'
import { buildApiManagerPlan } from './apiManagerModulePlan'

// API Manager Execute (MIGRATION_WORKSPACE_PLAN.md §9.1, W-6c). planApim keeps
// its run steps in memory, so a saved plan is planned again first (same
// inputs, live reads); every saved create step's key must still be there,
// else the run fails with "Re-plan first". The steps then run in plan order
// through executeApimItem (create logic unchanged), which re-checks the
// target and skips what is already there. A step whose dependency failed
// isn't run. Follow-ups carry the D-code; rows added while running (new
// client ids, contract state…) are follow-ups too. The touched environments
// and client apps are synced again afterwards. One run at a time per source
// org, held by a migration_lock lease.

const MODULE = 'api_manager' as const
const SCOPE_KEY = 'execute'
const LEASE_SECONDS = 30 * 60

// The run this process is executing, if any (-1 while it starts).
let active: number | null = null

// True while a run is going: building a plan meanwhile would replace the steps it runs.
export const apiManagerRunActive = (): boolean => active !== null

interface Outcome {
  status: RunItemStatus
  message?: string
}

type Lock = { sourceOrgId: string; module: string; scopeKey: string; holder: string }

export async function startApiManagerRun(args: {
  planId: number
  waveId: number
  items: PlanItem[]
  sourceOrgId: string
  actor: string
  ctx: AssetContext
}): Promise<number> {
  if (active !== null) throw new Error('Execute is already running')
  active = -1
  const lock: Lock = { sourceOrgId: args.sourceOrgId, module: MODULE, scopeKey: SCOPE_KEY, holder: `${args.actor} ${randomUUID()}`.slice(0, 255) }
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
  run: { planId: number; waveId: number; items: PlanItem[]; actor: string; ctx: AssetContext },
  lock: Lock
): Promise<void> {
  const outcomes = new Map<number, Outcome>()
  const bySeq = new Map(run.items.map((i) => [i.seq, i]))
  const record = async (seq: number, o: Outcome): Promise<void> => {
    outcomes.set(seq, o)
    const targetObjectId = o.status === 'failed' ? undefined : apimTargetId(bySeq.get(seq)!.sourceObjectId)
    await runs.recordRunItem({ runId, seq, status: o.status, message: o.message, targetObjectId })
    await logStepOutcome(runId, bySeq.get(seq)!, o.status, o.message)
  }
  // Steps that write to the target: creates, and the update that links an Omni instance to its gateway.
  const runnable = (i: PlanItem): boolean => i.action === 'create' || i.action === 'update'
  const creates = run.items.filter(runnable)

  // planApim's steps for this plan, back in memory. Live reads too, so an
  // expired session pauses for sign-in here as well (F74).
  const rebuilt = await retryAfterSignIn(runId, () => locks.renewLock({ ...lock, leaseSeconds: LEASE_SECONDS }), () =>
    buildApiManagerPlan(run.ctx)
  )
  const again = new Set(rebuilt.items.map((i) => i.sourceObjectId))
  const gone = creates.filter((i) => !again.has(i.sourceObjectId))
  if (gone.length) {
    for (const it of run.items) {
      await record(it.seq, runnable(it) ? { status: 'failed', message: 'The plan changed since it was built. Re-plan first.' } : { status: 'skipped', message: `${it.action}: ${it.reason ?? ''}`.trim() })
    }
    try {
      await writeFollowUps(run, outcomes, new Set())
    } catch (err) {
      logError(`Execute run #${runId}: follow-ups not written: ${(err as Error).message}`)
    }
    await runs.finishRun(runId, 'failed')
    logInfo(`Execute run #${runId} not run: ${gone.length} step(s) are no longer in the plan. Re-plan first.`)
    return
  }

  const failed = new Set<number>()
  // Steps not run because the user stopped the run.
  const stopped = new Set<number>()
  let done = 0
  for (const it of run.items) {
    if (!runnable(it)) {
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
    await locks.renewLock({ ...lock, leaseSeconds: LEASE_SECONDS })
    await runs.recordRunItem({ runId, seq: it.seq, status: 'running' })
    try {
      const res = await retryAfterSignIn(runId, () => locks.renewLock({ ...lock, leaseSeconds: LEASE_SECONDS }), () =>
        withLogStep({ seq: it.seq, category: it.category, objectId: it.sourceObjectId }, () =>
          executeApimItem({ key: it.sourceObjectId })
        )
      )
      // Written now, so a run that ends early keeps the ones it raised.
      await writeAddedRows(run, res.manual).catch((err) =>
        logError(`Execute run #${runId}: follow-ups of step #${it.seq} not written: ${(err as Error).message}`)
      )
      await record(it.seq, { status: res.status === 'created' || res.status === 'updated' ? res.status : 'skipped', message: res.detail })
      if (res.status === 'created' || res.status === 'updated') done++
    } catch (err) {
      failed.add(it.seq)
      await record(it.seq, { status: 'failed', message: (err as Error).message })
    }
  }

  await recheckTouched(runId, creates.filter((i) => !stopped.has(i.seq)))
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

// Syncs again the environments (from "kind:bgId/envId/…" keys; an API group's
// from its envs param) and the client apps the run's steps touched; the run's
// own results stand if one fails.
async function recheckTouched(runId: number, creates: PlanItem[]): Promise<void> {
  const envs = new Set<string>()
  let apps = false
  for (const it of creates) {
    const [kind, rest = ''] = it.sourceObjectId.split(':', 2)
    if (kind === 'app') apps = true
    else if (kind === 'grp') {
      const groupEnvs = it.params.envs
      if (Array.isArray(groupEnvs)) for (const e of groupEnvs) if (typeof e === 'string' && e.includes('/')) envs.add(e)
    } else {
      const [bgId, envId] = rest.split('/')
      if (bgId && envId) envs.add(`${bgId}/${envId}`)
    }
  }
  const jobs: [string, () => Promise<unknown>][] = [...envs].map((e) => {
    const [bgId, envId] = e.split('/')
    return [e, () => syncApimEnvironment(bgId, envId)]
  })
  if (apps) jobs.push(['client apps', syncApimClientApps])
  for (const [what, job] of jobs) {
    try {
      await job()
    } catch (err) {
      logError(`Execute run #${runId}: sync of ${what} failed: ${(err as Error).message}`)
    }
  }
}

// Follow-up reasons: the kind's name for follow-up steps and rows added while
// running; manual, blocked, failed for the other steps.
function followUpFor(it: PlanItem, o: Outcome | undefined): { reason: string; whatToDo: string } | null {
  if (it.category === 'follow_up') {
    const p = it.params as { object?: unknown; where?: unknown; reason?: unknown; detail?: unknown; todo?: unknown }
    return { reason: String(p.reason ?? 'other'), whatToDo: `${String(p.object)} — ${String(p.where)}: ${String(p.detail)}. ${String(p.todo)}` }
  }
  if (it.action === 'blocked' || it.action === 'manual') return { reason: it.action, whatToDo: it.reason ?? `${it.action} step` }
  if ((it.action !== 'create' && it.action !== 'update') || !o) return null
  if (o.status === 'failed') return { reason: 'failed', whatToDo: `${o.message ?? 'Failed'}. Fix it, then re-plan and run again.` }
  if (o.status === 'skipped' && o.message?.startsWith('Not run')) {
    return { reason: 'failed', whatToDo: `${o.message}. Fix that step, then re-plan and run again.` }
  }
  return null
}

const rowKey = (r: ApimManualRow): string =>
  `fu:${createHash('sha256').update(JSON.stringify([r.object, r.where, followUpHashReason(r.reason), r.detail])).digest('hex').slice(0, 32)}`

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
    // Q3: an onlyIfNew reminder raised since the plan was built stays as it is.
    if (f) await followUps.upsertFollowUp({ ...key, ...f, actor: run.actor, onlyIfNew: it.params.onlyIfNew === true })
  }
}

// Rows a step added while running (new client ids, contract state…).
async function writeAddedRows(run: { waveId: number; actor: string }, added: ApimManualRow[]): Promise<void> {
  for (const r of added) {
    await followUps.upsertFollowUp({
      waveId: run.waveId,
      module: MODULE,
      category: 'follow_up',
      sourceObjectId: rowKey(r),
      reason: r.reason,
      whatToDo: `${r.object} — ${r.where}: ${r.detail}. ${r.todo}`,
      actor: run.actor
    })
  }
}

// A 'running' run nobody is executing: no process holds its lock.
export async function abortApiManagerRunIfStale(runId: number, sourceOrgId: string): Promise<boolean> {
  if (active === runId) return false
  if (await locks.isLocked(sourceOrgId, MODULE, SCOPE_KEY)) return false
  await abortApiManagerRun(runId)
  return true
}

// Aborts a run nobody is executing and writes the follow-ups of the steps it got through (F52).
export const abortApiManagerRun = (runId: number): Promise<void> => abortStaleRun(runId, writeFollowUps)
