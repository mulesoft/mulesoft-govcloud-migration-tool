/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { execute, query, type Row } from '../db'
import { jsonParam, parseJson } from './jsonParam'

export interface ObjectMigrationMappingRow {
  sourceOrgId: string
  targetOrgId: string
  phase: string
  category: string
  sourceObjectId: string
  sourceObjectName?: string | null
  matchKey?: string | null
  targetObjectId?: string | null
  targetObjectName?: string | null
  reconcileStatus: string
  detail?: string | null
  acknowledgedAt?: Date | string | null
  lastReconciledAt?: Date | string | null
  // MIGRATION_WORKSPACE_PLAN.md §6.3 (W-4c). `diff` is every compared field.
  module?: string | null
  sourceBgId?: string | null
  sourceEnvId?: string | null
  diff?: unknown
  diffJson?: unknown
  updatedBy?: string | null
  // Users only (UserMatchInfo, schema v8). Absent keeps the stored one.
  match?: unknown
}

// SQLite evaluates every DO UPDATE assignment against the existing row
// (unqualified columns) and the incoming one (excluded.*), whatever their
// order, so updated_by sees the old reconcile_status even though the same
// statement overwrites it: while a row stays acknowledged it keeps the reason
// and who acknowledged it; any other status clears the reason and takes the
// new updated_by.
const SQL = `INSERT INTO object_migration_mapping (
  source_org_id, target_org_id, phase, category, source_object_id, source_object_name,
  match_key, target_object_id, target_object_name, reconcile_status, detail,
  acknowledged_at, last_reconciled_at, module, source_bg_id, source_env_id, diff_json, updated_by, match_json
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT (source_org_id, target_org_id, category, source_object_id) DO UPDATE SET
  ack_reason = CASE WHEN excluded.reconcile_status = 'differs_acknowledged' THEN ack_reason ELSE NULL END,
  updated_by = CASE WHEN excluded.reconcile_status = 'differs_acknowledged' AND reconcile_status = 'differs_acknowledged'
                    THEN updated_by ELSE excluded.updated_by END,
  source_object_name = excluded.source_object_name,
  match_key = excluded.match_key,
  target_object_id = excluded.target_object_id,
  target_object_name = excluded.target_object_name,
  reconcile_status = excluded.reconcile_status,
  detail = excluded.detail,
  acknowledged_at = excluded.acknowledged_at,
  last_reconciled_at = excluded.last_reconciled_at,
  module = excluded.module,
  source_bg_id = excluded.source_bg_id,
  source_env_id = excluded.source_env_id,
  diff_json = excluded.diff_json,
  match_json = COALESCE(excluded.match_json, match_json)`

export async function upsertObjectMigrationMapping(row: ObjectMigrationMappingRow): Promise<void> {
  await execute(SQL, [
    row.sourceOrgId,
    row.targetOrgId,
    row.phase,
    row.category,
    row.sourceObjectId,
    row.sourceObjectName ?? null,
    row.matchKey ?? null,
    row.targetObjectId ?? null,
    row.targetObjectName ?? null,
    row.reconcileStatus,
    row.detail ?? null,
    row.acknowledgedAt ?? null,
    row.lastReconciledAt ?? null,
    row.module ?? null,
    row.sourceBgId ?? null,
    row.sourceEnvId ?? null,
    jsonParam(row.diff),
    row.updatedBy ?? null,
    jsonParam(row.match)
  ])
}

// Read-back used by reconcile.ts's re-reconcile exception: a `differs_acknowledged`
// row should stay acknowledged if the diverging field set is unchanged since the
// user clicked Ignore, and only revert to `differs` if it changed.
export async function getObjectMigrationMapping(
  sourceOrgId: string,
  targetOrgId: string,
  category: string,
  sourceObjectId: string
): Promise<(ObjectMigrationMappingRow & { id: number }) | null> {
  const [rows] = await query<Row[]>(
    `SELECT id, reconcile_status AS reconcileStatus, detail, diff_json AS diffJson, acknowledged_at AS acknowledgedAt,
            source_object_name AS sourceObjectName, target_object_id AS targetObjectId, target_object_name AS targetObjectName
     FROM object_migration_mapping
     WHERE source_org_id = ? AND target_org_id = ? AND category = ? AND source_object_id = ?`,
    [sourceOrgId, targetOrgId, category, sourceObjectId]
  )
  const row = rows[0]
  if (!row) return null
  // diff_json is TEXT in SQLite; callers get the parsed array, as before.
  return { ...row, diffJson: parseJson(row.diffJson) } as unknown as ObjectMigrationMappingRow & { id: number }
}

// Lets the acknowledgeDifference IPC handler know which (phase, category,
// source/target org) rollup to recompute after flipping a row's status.
export async function getObjectMigrationMappingById(
  id: number
): Promise<(ObjectMigrationMappingRow & { id: number }) | null> {
  const [rows] = await query<Row[]>(
    `SELECT source_org_id AS sourceOrgId, target_org_id AS targetOrgId, phase, category,
            reconcile_status AS reconcileStatus
     FROM object_migration_mapping WHERE id = ?`,
    [id]
  )
  const row = rows[0]
  if (!row) return null
  return { ...row, id } as unknown as ObjectMigrationMappingRow & { id: number }
}

// Additive read helper — lets acknowledgeDifference (reconcile.ts) recount
// every mapping row for a (sourceOrgId, targetOrgId, category) to recompute
// that category's migration_category_status rollup after flipping one row.
export async function getObjectMigrationMappingsForCategory(
  sourceOrgId: string,
  targetOrgId: string,
  category: string
): Promise<(ObjectMigrationMappingRow & { id: number })[]> {
  const [rows] = await query<Row[]>(
    `SELECT id, source_org_id AS sourceOrgId, target_org_id AS targetOrgId, phase, category,
            source_object_id AS sourceObjectId, source_object_name AS sourceObjectName,
            match_key AS matchKey, target_object_id AS targetObjectId,
            target_object_name AS targetObjectName, reconcile_status AS reconcileStatus,
            detail, acknowledged_at AS acknowledgedAt, last_reconciled_at AS lastReconciledAt
     FROM object_migration_mapping
     WHERE source_org_id = ? AND target_org_id = ? AND category = ?`,
    [sourceOrgId, targetOrgId, category]
  )
  return rows as unknown as (ObjectMigrationMappingRow & { id: number })[]
}

// User-triggered only (the Ignore/Acknowledge button on a `differs` row) —
// never called automatically by the reconcile pass. Flips the row to
// `differs_acknowledged`, stamps `acknowledged_at` and records the reason and
// who did it; reconcile.ts's re-reconcile exception reads this status back to
// decide whether to leave it alone or revert to `differs`.
export async function acknowledgeObjectMigrationMapping(
  id: number,
  reason: string | null,
  actor: string | null
): Promise<void> {
  await execute(
    `UPDATE object_migration_mapping
        SET reconcile_status = 'differs_acknowledged', acknowledged_at = ?, ack_reason = ?, updated_by = ?
      WHERE id = ?`,
    [new Date(), reason, actor, id]
  )
}
