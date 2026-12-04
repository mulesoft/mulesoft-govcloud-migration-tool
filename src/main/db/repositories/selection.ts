/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { query, type Row } from '../db'
import { iso } from './sqlTime'
import type { SelectionEntry, WorkspaceModule } from '../../../shared/workspaceTypes'

// migration_selection (MIGRATION_WORKSPACE_PLAN.md §6.3): what's ticked in a wave.

export async function getSelection(waveId: number, module?: WorkspaceModule): Promise<SelectionEntry[]> {
  const [rows] = await query<Row[]>(
    `SELECT module, category, source_object_id, selected_by, selected_at FROM migration_selection
      WHERE wave_id = ? ${module ? 'AND module = ?' : ''} ORDER BY module, category, source_object_id`,
    module ? [waveId, module] : [waveId]
  )
  return rows.map((r) => ({
    module: r.module as WorkspaceModule,
    category: String(r.category),
    sourceObjectId: String(r.source_object_id),
    selectedBy: String(r.selected_by),
    selectedAt: iso(r.selected_at)
  }))
}

// Every tick of the module in the wave, also those for objects outside the scope or gone from the source.
export async function clearSelection(waveId: number, module: WorkspaceModule): Promise<number> {
  const [rows] = await query<Row[]>('SELECT COUNT(*) AS n FROM migration_selection WHERE wave_id = ? AND module = ?', [waveId, module])
  await query('DELETE FROM migration_selection WHERE wave_id = ? AND module = ?', [waveId, module])
  return Number(rows[0]?.n ?? 0)
}

// Ticks or unticks a batch of objects in one category. Re-ticking keeps the
// original selected_by / selected_at. A batch is at most MAX_BATCH (5000) ids
// × 6 columns, inside SQLite's parameter limit.
export async function setSelected(args: {
  waveId: number
  module: WorkspaceModule
  category: string
  sourceObjectIds: string[]
  selected: boolean
  actor: string
}): Promise<void> {
  if (args.sourceObjectIds.length === 0) return
  if (args.selected) {
    const now = new Date()
    const values = args.sourceObjectIds.map((id) => [args.waveId, args.module, args.category, id, args.actor, now])
    await query(
      `INSERT INTO migration_selection (wave_id, module, category, source_object_id, selected_by, selected_at) VALUES ?
       ON CONFLICT DO NOTHING`,
      [values]
    )
  } else {
    await query(
      'DELETE FROM migration_selection WHERE wave_id = ? AND module = ? AND category = ? AND source_object_id IN (?)',
      [args.waveId, args.module, args.category, args.sourceObjectIds]
    )
  }
}
