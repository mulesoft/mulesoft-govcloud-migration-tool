/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { execute } from '../db'

export interface EnvironmentRow {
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

// Additive export (no logic change) — lets reconcile.ts build an
// EnvironmentRow generically from an InventoryItem.raw via pick().
export const FIELD_KEYS: (keyof EnvironmentRow)[] = [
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

const SQL = `INSERT INTO environments (
  id, environment_uuid, KQ_environment_uuid, data_source_object, data_source,
  name, type, arc_namespace, client_id, is_production, organization_id
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT (id) DO UPDATE SET
  environment_uuid = excluded.environment_uuid,
  KQ_environment_uuid = excluded.KQ_environment_uuid,
  data_source_object = excluded.data_source_object,
  data_source = excluded.data_source,
  name = excluded.name,
  type = excluded.type,
  arc_namespace = excluded.arc_namespace,
  client_id = excluded.client_id,
  is_production = excluded.is_production,
  organization_id = excluded.organization_id`

export async function upsertEnvironment(row: EnvironmentRow): Promise<void> {
  await execute(SQL, [
    row.id,
    row.environmentUuid ?? null,
    row.kqEnvironmentUuid ?? null,
    row.dataSourceObject ?? null,
    row.dataSource ?? null,
    row.name ?? null,
    row.type ?? null,
    row.arcNamespace ?? null,
    row.clientId ?? null,
    row.isProduction ?? null,
    row.organizationId
  ])
}
