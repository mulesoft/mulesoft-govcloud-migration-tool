/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { execute, query, type Row, type RunResult } from '../db'
import { iso, isoOrNull } from './sqlTime'
import { jsonParam, parseJson } from './jsonParam'
import type { PlanAction, ReportRow, RunItem, RunItemStatus, RunStatus, RunSummary, StepDetails, WorkspaceModule } from '../../../shared/workspaceTypes'

// migration_run / migration_run_item (MIGRATION_WORKSPACE_PLAN.md §6.3) —
// the audit history of Execute. Written by main only.

function runFromDb(r: Row): RunSummary {
  return {
    id: Number(r.id),
    planId: Number(r.plan_id),
    startedBy: String(r.started_by),
    startedAt: iso(r.started_at),
    finishedAt: isoOrNull(r.finished_at),
    status: r.status as RunStatus
  }
}

export async function startRun(planId: number, actor: string): Promise<number> {
  const [res] = await execute<RunResult>(
    "INSERT INTO migration_run (plan_id, started_by, started_at, status) VALUES (?, ?, ?, 'running')",
    [planId, actor, new Date()]
  )
  return res.insertId
}

// One call when a step starts (status 'running') and one when it ends.
export async function recordRunItem(args: {
  runId: number
  seq: number
  status: RunItemStatus
  targetObjectId?: string
  message?: string
  details?: StepDetails
}): Promise<void> {
  const now = new Date()
  const finishedAt = args.status === 'running' ? null : now
  await execute(
    `INSERT INTO migration_run_item (run_id, seq, status, target_object_id, message, details_json, started_at, finished_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (run_id, seq) DO UPDATE SET status = excluded.status,
       target_object_id = COALESCE(excluded.target_object_id, target_object_id),
       message = excluded.message, details_json = excluded.details_json, finished_at = excluded.finished_at`,
    [args.runId, args.seq, args.status, args.targetObjectId ?? null, args.message ?? null, jsonParam(args.details), now, finishedAt]
  )
}

export async function finishRun(runId: number, status: Exclude<RunStatus, 'running'>): Promise<void> {
  await execute('UPDATE migration_run SET status = ?, finished_at = ? WHERE id = ?', [status, new Date(), runId])
}

export async function getRunStatus(runId: number): Promise<RunStatus | undefined> {
  const [rows] = await query<Row[]>('SELECT status FROM migration_run WHERE id = ?', [runId])
  return rows[0]?.status as RunStatus | undefined
}

export async function getRun(runId: number): Promise<RunSummary | undefined> {
  const [rows] = await query<Row[]>('SELECT * FROM migration_run WHERE id = ?', [runId])
  return rows[0] ? runFromDb(rows[0]) : undefined
}

export async function listRuns(planId: number): Promise<RunSummary[]> {
  const [rows] = await query<Row[]>(
    'SELECT * FROM migration_run WHERE plan_id = ? ORDER BY started_at DESC, id DESC',
    [planId]
  )
  return rows.map(runFromDb)
}

export async function getRunItems(runId: number): Promise<RunItem[]> {
  const [rows] = await query<Row[]>(
    'SELECT * FROM migration_run_item WHERE run_id = ? ORDER BY seq',
    [runId]
  )
  return rows.map((r) => ({
    seq: Number(r.seq),
    status: r.status as RunItemStatus,
    targetObjectId: (r.target_object_id as string | null) ?? null,
    message: (r.message as string | null) ?? null,
    details: parseJson<StepDetails>(r.details_json),
    startedAt: iso(r.started_at),
    finishedAt: isoOrNull(r.finished_at)
  }))
}

// Every run of a wave's plans for one module, newest first, with each step
// joined to the plan item it ran (Report, W-4f).
export async function listWaveRuns(waveId: number, module: WorkspaceModule): Promise<{ runs: RunSummary[]; rows: ReportRow[] }> {
  const [runRows] = await query<Row[]>(
    `SELECT r.* FROM migration_run r JOIN migration_plan p ON p.id = r.plan_id
      WHERE p.wave_id = ? AND p.module = ? ORDER BY r.started_at DESC, r.id DESC`,
    [waveId, module]
  )
  const [itemRows] = await query<Row[]>(
    `SELECT ri.run_id, ri.seq, ri.status, ri.target_object_id, ri.message, ri.details_json, ri.finished_at,
            pi.category, pi.source_object_id, pi.name, pi.action
       FROM migration_run_item ri
       JOIN migration_run r ON r.id = ri.run_id
       JOIN migration_plan p ON p.id = r.plan_id
       JOIN migration_plan_item pi ON pi.plan_id = r.plan_id AND pi.seq = ri.seq
      WHERE p.wave_id = ? AND p.module = ?
      ORDER BY ri.run_id DESC, ri.seq`,
    [waveId, module]
  )
  return {
    runs: runRows.map(runFromDb),
    rows: itemRows.map((r) => ({
      runId: Number(r.run_id),
      seq: Number(r.seq),
      category: String(r.category),
      sourceObjectId: String(r.source_object_id),
      name: (r.name as string | null) ?? null,
      action: r.action as PlanAction,
      status: r.status as RunItemStatus,
      targetObjectId: (r.target_object_id as string | null) ?? null,
      message: (r.message as string | null) ?? null,
      details: parseJson<StepDetails>(r.details_json),
      finishedAt: isoOrNull(r.finished_at)
    }))
  }
}

// One run left 'running' by a crash or quit, once nobody holds its lock.
// False when it had already finished (or another caller aborted it first).
export async function abortRun(runId: number): Promise<boolean> {
  const [res] = await execute<RunResult>(
    "UPDATE migration_run SET status = 'aborted', finished_at = ? WHERE id = ? AND status = 'running'",
    [new Date(), runId]
  )
  return res.affectedRows > 0
}

// Runs still 'running', with their plan's module: at startup, the ones the last session left behind.
export async function listRunningRuns(): Promise<{ id: number; module: WorkspaceModule }[]> {
  const [rows] = await query<Row[]>(
    `SELECT r.id, p.module FROM migration_run r JOIN migration_plan p ON p.id = r.plan_id
      WHERE r.status = 'running' ORDER BY r.id`
  )
  return rows.map((r) => ({ id: Number(r.id), module: r.module as WorkspaceModule }))
}
