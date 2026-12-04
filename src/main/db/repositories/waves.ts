/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { execute, query, transaction, type Param, type Row, type RunResult } from '../db'
import { iso } from './sqlTime'
import type { Wave, WaveScopeEntry, WaveStatus } from '../../../shared/workspaceTypes'

// migration_wave / migration_wave_scope (MIGRATION_WORKSPACE_PLAN.md §6.3).

function fromDb(r: Row): Wave {
  return {
    id: Number(r.id),
    sourceOrgId: String(r.source_org_id),
    targetOrgId: String(r.target_org_id),
    name: String(r.name),
    owner: String(r.owner),
    notes: (r.notes as string | null) ?? null,
    status: r.status as WaveStatus,
    createdAt: iso(r.created_at),
    updatedAt: iso(r.updated_at)
  }
}

export async function listWaves(sourceOrgId: string, targetOrgId: string, includeArchived: boolean): Promise<Wave[]> {
  const [rows] = await query<Row[]>(
    `SELECT * FROM migration_wave WHERE source_org_id = ? AND target_org_id = ?
       ${includeArchived ? '' : "AND status <> 'archived'"}
     ORDER BY updated_at DESC`,
    [sourceOrgId, targetOrgId]
  )
  return rows.map(fromDb)
}

export async function getWave(id: number): Promise<Wave | undefined> {
  const [rows] = await query<Row[]>('SELECT * FROM migration_wave WHERE id = ?', [id])
  return rows[0] ? fromDb(rows[0]) : undefined
}

export async function createWave(w: {
  sourceOrgId: string
  targetOrgId: string
  name: string
  notes?: string
  owner: string
}): Promise<Wave> {
  const now = new Date()
  const [res] = await execute<RunResult>(
    `INSERT INTO migration_wave (source_org_id, target_org_id, name, owner, notes, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'open', ?, ?)`,
    [w.sourceOrgId, w.targetOrgId, w.name, w.owner, w.notes ?? null, now, now]
  )
  const wave = await getWave(res.insertId)
  if (!wave) throw new Error('Wave was not saved')
  return wave
}

export async function updateWave(id: number, patch: { name?: string; notes?: string | null; status?: WaveStatus }): Promise<void> {
  const sets: string[] = []
  const args: Param[] = []
  if (patch.name !== undefined) {
    sets.push('name = ?')
    args.push(patch.name)
  }
  if (patch.notes !== undefined) {
    sets.push('notes = ?')
    args.push(patch.notes)
  }
  if (patch.status !== undefined) {
    sets.push('status = ?')
    args.push(patch.status)
  }
  if (sets.length === 0) return
  await execute(`UPDATE migration_wave SET ${sets.join(', ')}, updated_at = ? WHERE id = ?`, [...args, new Date(), id])
}

export async function touchWave(id: number): Promise<void> {
  await execute('UPDATE migration_wave SET updated_at = ? WHERE id = ?', [new Date(), id])
}

export async function getWaveScope(waveId: number): Promise<WaveScopeEntry[]> {
  const [rows] = await query<Row[]>(
    'SELECT bg_id, env_id FROM migration_wave_scope WHERE wave_id = ? ORDER BY bg_id, env_id',
    [waveId]
  )
  return rows.map((r) => (r.env_id ? { bgId: String(r.bg_id), envId: String(r.env_id) } : { bgId: String(r.bg_id) }))
}

// Replaces the wave's scope in one transaction.
export async function setWaveScope(waveId: number, entries: WaveScopeEntry[]): Promise<void> {
  transaction((tx) => {
    tx.execute('DELETE FROM migration_wave_scope WHERE wave_id = ?', [waveId])
    for (const e of entries) {
      tx.execute('INSERT INTO migration_wave_scope (wave_id, bg_id, env_id) VALUES (?, ?, ?) ON CONFLICT DO NOTHING', [
        waveId,
        e.bgId,
        e.envId ?? ''
      ])
    }
    tx.execute('UPDATE migration_wave SET updated_at = ? WHERE id = ?', [new Date(), waveId])
  })
}
