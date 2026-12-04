/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { execute } from '../db'

export interface TargetEnvironmentRow {
  targetOrgId: string
  id: string
  environmentUuid?: string | null
  kqEnvironmentUuid?: string | null
  dataSourceObject?: string | null
  dataSource?: string | null
  name?: string | null
  type?: string | null
  arcNamespace?: string | null
  clientId?: string | null
  isProduction?: boolean | null
  organizationId: string
}

const COLUMNS = [
  'target_org_id',
  'id',
  'environment_uuid',
  'KQ_environment_uuid',
  'data_source_object',
  'data_source',
  'name',
  'type',
  'arc_namespace',
  'client_id',
  'is_production',
  'organization_id'
] as const

export const FIELD_KEYS: (keyof TargetEnvironmentRow)[] = [
  'targetOrgId',
  'id',
  'environmentUuid',
  'kqEnvironmentUuid',
  'dataSourceObject',
  'dataSource',
  'name',
  'type',
  'arcNamespace',
  'clientId',
  'isProduction',
  'organizationId'
]

const UPDATE_COLUMNS = COLUMNS.slice(2)

const SQL = `INSERT INTO target_environments (${COLUMNS.join(', ')})
  VALUES (${COLUMNS.map(() => '?').join(', ')})
  ON CONFLICT (target_org_id, id) DO UPDATE SET
  ${UPDATE_COLUMNS.map((column) => `${column} = excluded.${column}`).join(', ')}`

export async function upsertTargetEnvironment(row: TargetEnvironmentRow): Promise<void> {
  const params = FIELD_KEYS.map((key) => (row[key] as string | number | boolean | Date | null) ?? null)
  await execute(SQL, params)
}
