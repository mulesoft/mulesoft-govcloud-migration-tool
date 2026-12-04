/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { execute } from '../db'

export interface OrgMigrationMappingRow {
  sourceOrgId: string
  targetOrgId: string
  phase?: string | null
  migrationStatus?: string | null
  startedAt?: Date | string | null
  completedAt?: Date | string | null
}

const SQL = `INSERT INTO org_migration_mapping (
  source_org_id, target_org_id, phase, migration_status, started_at, completed_at
) VALUES (?, ?, ?, ?, ?, ?)
ON CONFLICT (source_org_id, target_org_id) DO UPDATE SET
  phase = excluded.phase,
  migration_status = excluded.migration_status,
  started_at = excluded.started_at,
  completed_at = excluded.completed_at`

export async function upsertOrgMigrationMapping(row: OrgMigrationMappingRow): Promise<void> {
  await execute(SQL, [
    row.sourceOrgId,
    row.targetOrgId,
    row.phase ?? null,
    row.migrationStatus ?? 'pending',
    row.startedAt ?? null,
    row.completedAt ?? null
  ])
}
