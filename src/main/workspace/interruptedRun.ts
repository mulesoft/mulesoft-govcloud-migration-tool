/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import * as runs from '../db/repositories/runs'
import * as plans from '../db/repositories/plans'
import { logError } from '../logging/logger'
import type { PlanItem, RunItemStatus } from '../../shared/workspaceTypes'

// F52: a run that ends early — failed because it couldn't go on, or aborted
// (the app closed or crashed while it ran) — still gets its follow-ups, so
// Report shows every run. Steps it got through keep their outcome; a step in
// progress is failed; a create/update step it never reached is "Not run" and,
// like a stopped step, keeps its follow-ups as they were. Plan-only steps
// (manual, blocked, skip) it never reached are recorded as the run would have.
// The module's own follow-up writer then raises and closes them as at the end
// of a normal run.

export interface Outcome {
  status: RunItemStatus
  message?: string
}

export type RunFollowUpWriter = (
  run: { waveId: number; items: PlanItem[]; actor: string },
  outcomes: Map<number, Outcome>,
  // Steps whose follow-ups stay as they were: never reached, or not run because of a stop.
  notRun: Set<number>,
  // Steps this settle recorded (in progress, or plan-only and never reached).
  settled: Set<number>
) => Promise<void>

const STOPPED = 'Not run: Execute was stopped'

// A run's execute threw: marks it failed, then settles it. Never throws.
export async function failRun(runId: number, write: RunFollowUpWriter): Promise<void> {
  await runs.finishRun(runId, 'failed').catch(() => undefined)
  await settleInterruptedRun(runId, 'failed', write).catch((err) =>
    logError(`Execute run #${runId}: follow-ups not written: ${(err as Error).message}`)
  )
}

// A run nobody is executing (lock checked by the caller): marks it aborted,
// then settles it. Only the caller that aborts it settles it. Never throws.
export async function abortStaleRun(runId: number, write: RunFollowUpWriter): Promise<void> {
  try {
    if (await runs.abortRun(runId)) await settleInterruptedRun(runId, 'aborted', write)
  } catch (err) {
    logError(`Execute run #${runId}: aborted, follow-ups not written: ${(err as Error).message}`)
  }
}

async function settleInterruptedRun(runId: number, how: 'failed' | 'aborted', write: RunFollowUpWriter): Promise<void> {
  const run = await runs.getRun(runId)
  const plan = run && (await plans.getPlan(run.planId))
  if (!run || !plan) return
  const items = await plans.getPlanItems(plan.id)
  const recorded = new Map((await runs.getRunItems(runId)).map((r) => [r.seq, r]))
  const what = how === 'failed' ? 'the run failed' : 'the run was aborted (app closed?)'
  const outcomes = new Map<number, Outcome>()
  const notRun = new Set<number>()
  const settled = new Set<number>()
  const set = async (seq: number, o: Outcome): Promise<void> => {
    settled.add(seq)
    outcomes.set(seq, o)
    await runs.recordRunItem({ runId, seq, status: o.status, message: o.message })
  }

  for (const it of items) {
    const r = recorded.get(it.seq)
    if (r?.status === 'running') {
      await set(it.seq, { status: 'failed', message: `Interrupted: ${what} while this step ran. Check the target, then re-plan and run again` })
    } else if (r) {
      if (r.message?.startsWith(STOPPED)) notRun.add(it.seq)
      outcomes.set(it.seq, { status: r.status, message: r.message ?? undefined })
    } else if (it.action === 'create' || it.action === 'update') {
      notRun.add(it.seq)
      await runs.recordRunItem({ runId, seq: it.seq, status: 'skipped', message: `Not run: ${what} before this step` })
    } else {
      await set(it.seq, { status: 'skipped', message: `${it.action}: ${it.reason ?? ''}`.trim() })
    }
  }
  await write({ waveId: plan.waveId, items, actor: run.startedBy }, outcomes, notRun, settled)
}
