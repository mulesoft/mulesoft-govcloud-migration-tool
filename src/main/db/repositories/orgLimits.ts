/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { execute } from '../db'

export interface OrgLimitRow {
  orgId: string
  limitId: string
  name?: string | null
  limitValue?: number | null
  usedValue?: number | null
  capturedAt: Date | string
}

const SQL = `INSERT INTO org_limits (
  org_id, limit_id, name, limit_value, used_value, captured_at
) VALUES (?, ?, ?, ?, ?, ?)
ON CONFLICT (org_id, limit_id, captured_at) DO UPDATE SET
  name = excluded.name,
  limit_value = excluded.limit_value,
  used_value = excluded.used_value`

export async function upsertOrgLimit(row: OrgLimitRow): Promise<void> {
  await execute(SQL, [
    row.orgId,
    row.limitId,
    row.name ?? null,
    row.limitValue ?? null,
    row.usedValue ?? null,
    row.capturedAt
  ])
}
