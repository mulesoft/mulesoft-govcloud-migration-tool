/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { randomUUID } from 'crypto'
import { createMqObject, type MqBinding, type MqExchange, type MqQueue } from '../anypoint/mq'
import { syncMqEnvironment } from '../mq/mqSync'
import { getCatalogObjectsById } from '../db/repositories/catalog'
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
import type { PlanItem, RunItemStatus } from '../../shared/workspaceTypes'

// Anypoint MQ Execute (MIGRATION_WORKSPACE_PLAN.md §9.1 W-7a3): runs a saved
// plan's create / update steps in plan order (dead-letter queues, queues,
// exchanges, bindings) through createMqObject, in each step's target region.
// The destination's settings come from the source's last sync. A create that
// finds the object already there is a skip; a step whose dependency failed
// isn't run. Every step is recorded in migration_run_item; the touched source
// environments are synced again afterwards so Discover shows the new state,
// and follow-ups are written, plus one per target environment the run
// created in: apps there need an MQ client app of the target (W-7a4; MQ
// client apps aren't migrated, decision W7-2). Messages are not migrated. One run at a time per
// source org, held by a migration_lock lease. A run stopped by a quit shows as
// aborted; Re-plan picks up the rest.

const MODULE = 'anypoint_mq' as const
const SCOPE_KEY = 'execute'
const LEASE_SECONDS = 30 * 60

// The run this process is executing, if any (-1 while it starts).
let active: number | null = null

interface Outcome {
  status: RunItemStatus
  message?: string
}

export async function startMqRun(args: {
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
  ).finally(async () => {
    active = null
    clearStop(runId)
    await locks.releaseLock(lock).catch(() => undefined)
  })
  return runId
}

export function mqRunActive(): boolean {
  return active !== null
}

const dependsOn = (it: PlanItem): number[] => {
  const seqs = it.params.dependsOnSeqs
  return Array.isArray(seqs) ? seqs.filter((n): n is number => typeof n === 'number') : []
}

// "queue:bg/env/region/id", "exchange:…" → the source catalog id; "binding:bg/env/region/exchange/queue" → the
// exchange's catalog id and the queue.
function sourceRef(it: PlanItem): { kind: 'queue' | 'exchange' | 'binding'; objectId: string; queueId?: string } {
  const [kind, ...rest] = it.sourceObjectId.split(':')
  const objectId = rest.join(':')
  if (kind === 'binding') {
    const parts = objectId.split('/')
    return { kind, objectId: parts.slice(0, 4).join('/'), queueId: parts[4] }
  }
  if (kind !== 'queue' && kind !== 'exchange') throw new Error(`Unknown MQ step ${it.sourceObjectId}`)
  return { kind, objectId }
}

const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined)

async function execute(
  runId: number,
  run: { planId: number; waveId: number; items: PlanItem[]; sourceOrgId: string; actor: string },
  lock: { sourceOrgId: string; module: string; scopeKey: string; holder: string }
): Promise<void> {
  const outcomes = new Map<number, Outcome>()
  const bySeq = new Map(run.items.map((i) => [i.seq, i]))
  const record = async (seq: number, o: Outcome, targetObjectId?: string): Promise<void> => {
    outcomes.set(seq, o)
    await runs.recordRunItem({ runId, seq, status: o.status, targetObjectId, message: o.message })
    await logStepOutcome(runId, bySeq.get(seq)!, o.status, o.message)
  }
  // The source's last sync of every step's object (settings, bindings).
  const source = await getCatalogObjectsById(
    { orgRole: 'source', orgId: run.sourceOrgId, module: MODULE },
    [...new Set(run.items.filter(actionable).map((it) => sourceRef(it).objectId))]
  )
  // Steps that failed, or didn't run because a step they depend on failed.
  const failed = new Set<number>()
  // Steps not run because the user stopped the run.
  const stopped = new Set<number>()
  // Source environments ("bgId/envId") a step touched, to sync again.
  const touched = new Set<string>()
  let done = 0

  for (const it of run.items) {
    if (!actionable(it)) {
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
    const ref = sourceRef(it)
    touched.add(ref.objectId.split('/').slice(0, 2).join('/'))
    const targetBgId = str(it.params.targetBgId)
    const targetEnvId = str(it.params.targetEnvId)
    const targetRegionId = str(it.params.targetRegionId)
    try {
      if (!targetBgId || !targetEnvId || !targetRegionId) throw new Error('The step has no target environment or region. Re-plan.')
      const row = source.get(ref.objectId)
      if (!row) throw new Error("The object isn't in the source's last sync any more. Sync, then re-plan.")
      const scope = { orgId: targetBgId, envId: targetEnvId, targetRegionId }
      const res = await retryAfterSignIn(runId, () => locks.renewLock({ ...lock, leaseSeconds: LEASE_SECONDS }), () =>
        withLogStep({ seq: it.seq, category: it.category, objectId: it.sourceObjectId }, () => {
          if (ref.kind === 'queue') {
            const changes = Array.isArray(it.params.changes) ? it.params.changes : []
            return createMqObject({
              ...scope,
              kind: 'queue',
              queue: row.payload as MqQueue,
              ...(it.action === 'update' && { update: { fallback: changes.includes('fallback') } })
            })
          }
          const p = row.payload as { exchange: MqExchange; bindings?: MqBinding[] }
          if (ref.kind === 'exchange') return createMqObject({ ...scope, kind: 'exchange', exchange: p.exchange })
          const binding = (p.bindings ?? []).find((b) => b.queueId === ref.queueId)
          if (!binding) throw new Error("The binding isn't in the source's last sync any more. Sync, then re-plan.")
          return createMqObject({ ...scope, kind: 'binding', binding })
        })
      )
      const target = ref.kind === 'binding' ? undefined : `${targetBgId}/${targetEnvId}/${targetRegionId}/${ref.objectId.split('/')[3]}`
      const status: RunItemStatus = res.skipped ? 'skipped' : it.action === 'update' ? 'updated' : 'created'
      await record(it.seq, { status, message: res.skipped ? 'Already in the target' : undefined }, target)
      if (!res.skipped) done++
    } catch (err) {
      failed.add(it.seq)
      await record(it.seq, { status: 'failed', message: (err as Error).message })
    }
  }

  // Sync the touched environments; the run's own results stand if one fails.
  for (const key of touched) {
    const [bgId, envId] = key.split('/')
    try {
      await syncMqEnvironment(bgId, envId)
    } catch (err) {
      logError(`Execute run #${runId}: sync of ${key} failed: ${(err as Error).message}`)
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

const actionable = (it: PlanItem): boolean => it.action === 'create' || it.action === 'update'

// Follow-up reason codes, as Access Management: manual, blocked, failed.
function followUpFor(it: PlanItem, o: Outcome | undefined): { reason: string; whatToDo: string } | null {
  if (it.action === 'blocked' || it.action === 'manual') return { reason: it.action, whatToDo: it.reason ?? `${it.action} step` }
  if (!actionable(it) || !o) return null
  if (o.status === 'failed') return { reason: 'failed', whatToDo: `${o.message ?? 'Failed'}. Fix it, then re-plan and run again.` }
  if (o.status === 'skipped' && o.message?.startsWith('Not run')) {
    return { reason: 'failed', whatToDo: `${o.message}. Fix that step, then re-plan and run again.` }
  }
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
  // Once per target environment, across waves: resolving it by hand sticks across later runs and waves.
  const envs = new Map<string, string>()
  for (const it of run.items) {
    const where = str(it.params.where)?.split(' · ')[0]
    if (outcomes.get(it.seq)?.status !== 'created' || !where) continue
    envs.set(`${str(it.params.targetBgId)}/${str(it.params.targetEnvId)}`, where)
  }
  for (const [env, where] of envs) {
    await followUps.upsertFollowUp({
      waveId: run.waveId,
      module: MODULE,
      category: 'follow_up',
      sourceObjectId: `client_app:${env}`,
      reason: 'manual',
      whatToDo:
        `${where} — MQ client apps aren't migrated. Create a client app in the target environment's Anypoint MQ ` +
        "(Client Apps), then give the apps that use these queues and exchanges its client id and secret.",
      actor: run.actor,
      onlyIfNew: true,
      anyWave: true
    })
  }
}

// A 'running' run nobody is executing: no process holds its lock.
export async function abortMqRunIfStale(runId: number, sourceOrgId: string): Promise<boolean> {
  if (active === runId) return false
  if (await locks.isLocked(sourceOrgId, MODULE, SCOPE_KEY)) return false
  await abortMqRun(runId)
  return true
}

// Aborts a run nobody is executing and writes the follow-ups of the steps it got through (F52).
export const abortMqRun = (runId: number): Promise<void> => abortStaleRun(runId, writeFollowUps)
