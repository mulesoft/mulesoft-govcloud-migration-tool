/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { query, type Row } from '../db'
import { jsonParam, parseJson } from './jsonParam'
import { iso, isoOrNull } from './sqlTime'
import type { NetworkCheckResult, NetworkStepState, NetworkStepStatus } from '../../../shared/networkSetup'

// network_setup_step (NETWORK_GUIDED_SETUP_PLAN.md §3): Set up's saved steps per wave and network object. Written by
// main only, after validation; never secrets.

const COLUMNS = 'object_key, step, inputs_json, status, result_json, comment, checked_at, updated_by, updated_at'

const toState = (r: Row): NetworkStepState => ({
  step: String(r.step),
  inputs: parseJson<Record<string, string>>(r.inputs_json) ?? {},
  status: String(r.status) as NetworkStepStatus,
  result: parseJson<NetworkCheckResult>(r.result_json) ?? undefined,
  comment: r.comment == null ? undefined : String(r.comment),
  checkedAt: isoOrNull(r.checked_at) ?? undefined,
  updatedAt: iso(r.updated_at),
  updatedBy: r.updated_by == null ? undefined : String(r.updated_by)
})

export async function getSteps(waveId: number, objectKey: string): Promise<NetworkStepState[]> {
  const [rows] = await query<Row[]>(`SELECT ${COLUMNS} FROM network_setup_step WHERE wave_id = ? AND object_key = ? ORDER BY step`, [waveId, objectKey])
  return rows.map(toState)
}

// Every saved step of the wave, by object (Report).
export async function getWaveSteps(waveId: number): Promise<Map<string, NetworkStepState[]>> {
  const [rows] = await query<Row[]>(`SELECT ${COLUMNS} FROM network_setup_step WHERE wave_id = ? ORDER BY object_key, step`, [waveId])
  const out = new Map<string, NetworkStepState[]>()
  for (const r of rows) out.set(String(r.object_key), [...(out.get(String(r.object_key)) ?? []), toState(r)])
  return out
}

// Saves one step whole: the caller has read it and merged the change.
export async function saveStep(args: { waveId: number; objectKey: string; state: NetworkStepState; actor: string }): Promise<void> {
  const s = args.state
  await query(
    `INSERT INTO network_setup_step (wave_id, object_key, step, inputs_json, status, result_json, comment, checked_at, updated_by, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (wave_id, object_key, step) DO UPDATE SET
       inputs_json = excluded.inputs_json, status = excluded.status, result_json = excluded.result_json,
       comment = excluded.comment, checked_at = excluded.checked_at, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
    [args.waveId, args.objectKey, s.step, jsonParam(s.inputs), s.status, jsonParam(s.result), s.comment ?? null, s.checkedAt ?? null, args.actor, new Date()]
  )
}
