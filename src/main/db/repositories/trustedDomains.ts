/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { execute } from '../db'

export interface TrustedDomainRow {
  id: string
  orgId: string
  name?: string | null
  userId?: string | null
  source?: string | null
  trusted?: boolean | null
  readOnly?: boolean | null
  createdDate?: Date | string | null
}

const COLUMNS = ['id', 'org_id', 'name', 'user_id', 'source', 'trusted', 'read_only', 'created_date'] as const

export const FIELD_KEYS: (keyof TrustedDomainRow)[] = [
  'id',
  'orgId',
  'name',
  'userId',
  'source',
  'trusted',
  'readOnly',
  'createdDate'
]

const UPDATE_COLUMNS = COLUMNS.slice(1)

const SQL = `INSERT INTO trusted_domains (${COLUMNS.join(', ')})
  VALUES (${COLUMNS.map(() => '?').join(', ')})
  ON CONFLICT (id) DO UPDATE SET
  ${UPDATE_COLUMNS.map((column) => `${column} = excluded.${column}`).join(', ')}`

export async function upsertTrustedDomain(row: TrustedDomainRow): Promise<void> {
  await execute(
    SQL,
    FIELD_KEYS.map((key) => (row[key] as string | boolean | Date | null | undefined) ?? null)
  )
}
