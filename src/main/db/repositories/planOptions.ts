/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { query, type Row } from '../db'
import { jsonParam, parseJson } from './jsonParam'
import type { WorkspaceModule } from '../../../shared/workspaceTypes'

// migration_plan_options (MIGRATION_WORKSPACE_PLAN.md §9.1 W7-4): a wave's
// destination choices for one module's plan. object_key '' holds the
// defaults. Written by main only, after validation; never secrets.

export async function getPlanOptions(waveId: number, module: WorkspaceModule): Promise<Map<string, unknown>> {
  const [rows] = await query<Row[]>(
    'SELECT object_key, options_json FROM migration_plan_options WHERE wave_id = ? AND module = ? ORDER BY object_key',
    [waveId, module]
  )
  return new Map(rows.map((r) => [String(r.object_key), parseJson(r.options_json)]))
}

// Saves one entry; null (or an empty object) removes it.
export async function setPlanOptions(args: {
  waveId: number
  module: WorkspaceModule
  objectKey: string
  options: Record<string, unknown> | null
  actor: string
}): Promise<void> {
  if (!args.options || Object.keys(args.options).length === 0) {
    await query('DELETE FROM migration_plan_options WHERE wave_id = ? AND module = ? AND object_key = ?', [
      args.waveId,
      args.module,
      args.objectKey
    ])
    return
  }
  await query(
    `INSERT INTO migration_plan_options (wave_id, module, object_key, options_json, updated_by, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (wave_id, module, object_key) DO UPDATE SET
       options_json = excluded.options_json, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
    [args.waveId, args.module, args.objectKey, jsonParam(args.options), args.actor, new Date()]
  )
}
