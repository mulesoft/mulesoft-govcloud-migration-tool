/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { execute, query, transaction, type Row, type RunResult } from '../db'
import { jsonParam, parseJson } from './jsonParam'
import { iso } from './sqlTime'
import type { PlanAction, PlanItem, PlanStatus, PlanSummary, WorkspaceModule } from '../../../shared/workspaceTypes'

// migration_plan / migration_plan_item (MIGRATION_WORKSPACE_PLAN.md §6.3).
// Written by main only — plan builders produce the items; the renderer reads.
// params must never hold secrets or policy config values.

function planFromDb(r: Row): PlanSummary {
  return {
    id: Number(r.id),
    waveId: Number(r.wave_id),
    module: r.module as WorkspaceModule,
    signature: String(r.signature),
    catalogVersion: (r.catalog_version as string | null) ?? null,
    createdBy: String(r.created_by),
    createdAt: iso(r.created_at),
    status: r.status as PlanStatus
  }
}

// Saves a new plan and supersedes the wave+module's previous ready plan, in
// one transaction.
export async function savePlan(args: {
  waveId: number
  module: WorkspaceModule
  signature: string
  catalogVersion?: string
  createdBy: string
  items: PlanItem[]
}): Promise<number> {
  return transaction((tx) => {
    tx.execute("UPDATE migration_plan SET status = 'superseded' WHERE wave_id = ? AND module = ? AND status = 'ready'", [
      args.waveId,
      args.module
    ])
    const [res] = tx.execute<RunResult>(
      `INSERT INTO migration_plan (wave_id, module, signature, catalog_version, created_by, created_at, status)
       VALUES (?, ?, ?, ?, ?, ?, 'ready')`,
      [args.waveId, args.module, args.signature, args.catalogVersion ?? null, args.createdBy, new Date()]
    )
    const planId = res.insertId
    for (const it of args.items) {
      tx.execute(
        `INSERT INTO migration_plan_item
           (plan_id, seq, category, source_object_id, name, parent_seq, action, reason, blockers_json, params_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          planId,
          it.seq,
          it.category,
          it.sourceObjectId,
          it.name,
          it.parentSeq,
          it.action,
          it.reason,
          jsonParam(it.blockers),
          jsonParam(it.params)
        ]
      )
    }
    return planId
  })
}

export async function setPlanStatus(planId: number, status: PlanStatus): Promise<void> {
  await execute('UPDATE migration_plan SET status = ? WHERE id = ?', [status, planId])
}

export async function getPlan(planId: number): Promise<PlanSummary | undefined> {
  const [rows] = await query<Row[]>('SELECT * FROM migration_plan WHERE id = ?', [planId])
  return rows[0] ? planFromDb(rows[0]) : undefined
}

// The newest plan for a wave+module that hasn't been superseded.
export async function getCurrentPlan(waveId: number, module: WorkspaceModule): Promise<PlanSummary | undefined> {
  const [rows] = await query<Row[]>(
    `SELECT * FROM migration_plan WHERE wave_id = ? AND module = ? AND status <> 'superseded'
     ORDER BY created_at DESC, id DESC LIMIT 1`,
    [waveId, module]
  )
  return rows[0] ? planFromDb(rows[0]) : undefined
}

export async function getPlanItems(planId: number): Promise<PlanItem[]> {
  const [rows] = await query<Row[]>(
    'SELECT * FROM migration_plan_item WHERE plan_id = ? ORDER BY seq',
    [planId]
  )
  return rows.map((r) => ({
    seq: Number(r.seq),
    category: String(r.category),
    sourceObjectId: String(r.source_object_id),
    name: (r.name as string | null) ?? null,
    parentSeq: r.parent_seq == null ? null : Number(r.parent_seq),
    action: r.action as PlanAction,
    reason: (r.reason as string | null) ?? null,
    blockers: parseJson<PlanItem['blockers']>(r.blockers_json) ?? [],
    params: parseJson<Record<string, unknown>>(r.params_json) ?? {}
  }))
}
