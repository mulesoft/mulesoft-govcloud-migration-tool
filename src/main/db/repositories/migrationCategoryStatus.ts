/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { execute, query, type Row } from '../db'

export interface MigrationCategoryStatusRow {
  sourceOrgId: string
  targetOrgId: string
  phase: string
  category: string
  status: string
  sourceCount?: number
  targetCount?: number
  matchedCount?: number
  createdCount?: number
  failedCount?: number
  pendingCount?: number
  differsCount?: number
  lastSyncRunId?: number | null
  lastReconciledAt?: Date | string | null
}

const SQL = `INSERT INTO migration_category_status (
  source_org_id, target_org_id, phase, category, status, source_count, target_count,
  matched_count, created_count, failed_count, pending_count, differs_count,
  last_sync_run_id, last_reconciled_at
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT (source_org_id, target_org_id, phase, category) DO UPDATE SET
  status = excluded.status,
  source_count = excluded.source_count,
  target_count = excluded.target_count,
  matched_count = excluded.matched_count,
  created_count = excluded.created_count,
  failed_count = excluded.failed_count,
  pending_count = excluded.pending_count,
  differs_count = excluded.differs_count,
  last_sync_run_id = excluded.last_sync_run_id,
  last_reconciled_at = excluded.last_reconciled_at`

export async function upsertMigrationCategoryStatus(row: MigrationCategoryStatusRow): Promise<void> {
  await execute(SQL, [
    row.sourceOrgId,
    row.targetOrgId,
    row.phase,
    row.category,
    row.status,
    row.sourceCount ?? 0,
    row.targetCount ?? 0,
    row.matchedCount ?? 0,
    row.createdCount ?? 0,
    row.failedCount ?? 0,
    row.pendingCount ?? 0,
    row.differsCount ?? 0,
    row.lastSyncRunId ?? null,
    row.lastReconciledAt ?? null
  ])
}

// Additive read helper — getMigrationState (reconcile.ts) reads back every
// category row for an org pair for the dashboard.
export async function getMigrationCategoryStatuses(
  sourceOrgId: string,
  targetOrgId: string
): Promise<MigrationCategoryStatusRow[]> {
  const [rows] = await query<Row[]>(
    `SELECT source_org_id AS sourceOrgId, target_org_id AS targetOrgId, phase, category, status,
            source_count AS sourceCount, target_count AS targetCount, matched_count AS matchedCount,
            created_count AS createdCount, failed_count AS failedCount, pending_count AS pendingCount,
            differs_count AS differsCount, last_sync_run_id AS lastSyncRunId,
            last_reconciled_at AS lastReconciledAt
     FROM migration_category_status WHERE source_org_id = ? AND target_org_id = ?`,
    [sourceOrgId, targetOrgId]
  )
  return rows as unknown as MigrationCategoryStatusRow[]
}
