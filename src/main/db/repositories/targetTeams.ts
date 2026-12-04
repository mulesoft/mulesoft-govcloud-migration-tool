/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { execute } from '../db'
import { jsonParam } from './jsonParam'

export interface TargetTeamRow {
  targetOrgId: string
  teamId: string
  orgId: string
  teamName?: string | null
  teamType?: string | null
  ancestorTeamIds?: unknown
  arcNamespace?: string | null
  callerMembershipType?: string | null
  callerCapabilities?: unknown
  createdAt?: Date | string | null
  updatedAt?: Date | string | null
}

const COLUMNS = [
  'target_org_id',
  'team_id',
  'org_id',
  'team_name',
  'team_type',
  'ancestor_team_ids',
  'arc_namespace',
  'caller_membership_type',
  'caller_capabilities',
  'created_at',
  'updated_at'
] as const

export const FIELD_KEYS: (keyof TargetTeamRow)[] = [
  'targetOrgId',
  'teamId',
  'orgId',
  'teamName',
  'teamType',
  'ancestorTeamIds',
  'arcNamespace',
  'callerMembershipType',
  'callerCapabilities',
  'createdAt',
  'updatedAt'
]

const UPDATE_COLUMNS = COLUMNS.slice(2)

const SQL = `INSERT INTO target_teams (${COLUMNS.join(', ')})
  VALUES (${COLUMNS.map(() => '?').join(', ')})
  ON CONFLICT (target_org_id, team_id) DO UPDATE SET
  ${UPDATE_COLUMNS.map((column) => `${column} = excluded.${column}`).join(', ')}`

const JSON_FIELD_KEYS = new Set<keyof TargetTeamRow>(['ancestorTeamIds', 'callerCapabilities'])

export async function upsertTargetTeam(row: TargetTeamRow): Promise<void> {
  const params = FIELD_KEYS.map((key) =>
    JSON_FIELD_KEYS.has(key) ? jsonParam(row[key]) : (row[key] as string | number | boolean | Date | null) ?? null
  )
  await execute(SQL, params)
}
