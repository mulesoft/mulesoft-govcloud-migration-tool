/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { execute } from '../db'

export interface TargetRoleGroupRow {
  targetOrgId: string
  roleGroupId: string
  orgId: string
  name?: string | null
  description?: string | null
  editable?: boolean | null
  userCount?: number | null
  createdAt?: Date | string | null
  updatedAt?: Date | string | null
}

const COLUMNS = [
  'target_org_id',
  'role_group_id',
  'org_id',
  'name',
  'description',
  'editable',
  'user_count',
  'created_at',
  'updated_at'
] as const

export const FIELD_KEYS: (keyof TargetRoleGroupRow)[] = [
  'targetOrgId',
  'roleGroupId',
  'orgId',
  'name',
  'description',
  'editable',
  'userCount',
  'createdAt',
  'updatedAt'
]

const UPDATE_COLUMNS = COLUMNS.slice(2)

const SQL = `INSERT INTO target_role_groups (${COLUMNS.join(', ')})
  VALUES (${COLUMNS.map(() => '?').join(', ')})
  ON CONFLICT (target_org_id, role_group_id) DO UPDATE SET
  ${UPDATE_COLUMNS.map((column) => `${column} = excluded.${column}`).join(', ')}`

export async function upsertTargetRoleGroup(row: TargetRoleGroupRow): Promise<void> {
  const params = FIELD_KEYS.map((key) => (row[key] as string | number | boolean | Date | null) ?? null)
  await execute(SQL, params)
}
