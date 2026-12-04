/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { execute, type RunResult } from '../db'

export interface SyncRunRow {
  objectType: string
  orgRole: 'source' | 'target'
  organizationId?: string | null
  status: string
  recordCount?: number
  errorMessage?: string | null
  startedAt: Date | string
  completedAt?: Date | string | null
}

const INSERT_SQL = `INSERT INTO sync_runs (
  object_type, org_role, organization_id, status, record_count, error_message,
  started_at, completed_at
) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`

// sync_runs is an append-only audit trail — id is a plain auto-increment PK
// with no natural business key, so this is insert-only, not an upsert.
export async function insertSyncRun(row: SyncRunRow): Promise<number> {
  const [result] = await execute<RunResult>(INSERT_SQL, [
    row.objectType,
    row.orgRole,
    row.organizationId ?? null,
    row.status,
    row.recordCount ?? 0,
    row.errorMessage ?? null,
    row.startedAt,
    row.completedAt ?? null
  ])
  return result.insertId
}

export async function completeSyncRun(
  id: number,
  status: string,
  recordCount: number,
  completedAt: Date | string,
  errorMessage?: string | null
): Promise<void> {
  await execute(
    `UPDATE sync_runs SET status = ?, record_count = ?, error_message = ?, completed_at = ? WHERE id = ?`,
    [status, recordCount, errorMessage ?? null, completedAt, id]
  )
}
