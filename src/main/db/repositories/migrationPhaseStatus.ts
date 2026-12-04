/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { execute, query, type Row } from '../db'

export interface MigrationPhaseStatusRow {
  sourceOrgId: string
  targetOrgId: string
  phase: string
  status: string
  startedAt?: Date | string | null
  completedAt?: Date | string | null
  lastReconciledAt?: Date | string | null
}

const SQL = `INSERT INTO migration_phase_status (
  source_org_id, target_org_id, phase, status, started_at, completed_at, last_reconciled_at
) VALUES (?, ?, ?, ?, ?, ?, ?)
ON CONFLICT (source_org_id, target_org_id, phase) DO UPDATE SET
  status = excluded.status,
  started_at = excluded.started_at,
  completed_at = excluded.completed_at,
  last_reconciled_at = excluded.last_reconciled_at`

export async function upsertMigrationPhaseStatus(row: MigrationPhaseStatusRow): Promise<void> {
  await execute(SQL, [
    row.sourceOrgId,
    row.targetOrgId,
    row.phase,
    row.status,
    row.startedAt ?? null,
    row.completedAt ?? null,
    row.lastReconciledAt ?? null
  ])
}

// Additive read helper — getMigrationState (reconcile.ts) reads back every
// phase row for an org pair for the dashboard.
export async function getMigrationPhaseStatuses(
  sourceOrgId: string,
  targetOrgId: string
): Promise<MigrationPhaseStatusRow[]> {
  const [rows] = await query<Row[]>(
    `SELECT source_org_id AS sourceOrgId, target_org_id AS targetOrgId, phase, status,
            started_at AS startedAt, completed_at AS completedAt, last_reconciled_at AS lastReconciledAt
     FROM migration_phase_status WHERE source_org_id = ? AND target_org_id = ?`,
    [sourceOrgId, targetOrgId]
  )
  return rows as unknown as MigrationPhaseStatusRow[]
}
