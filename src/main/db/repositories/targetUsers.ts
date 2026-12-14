/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { execute } from '../db'
import { jsonParam } from './jsonParam'
import type { UserAccess } from '../../../shared/workspaceTypes'

export interface TargetUserRow {
  targetOrgId: string
  id: string
  organizationId: string
  username?: string | null
  firstName?: string | null
  lastName?: string | null
  email?: string | null
  phoneNumber?: string | null
  idproviderId?: string | null
  enabled?: boolean | null
  deleted?: boolean | null
  type?: string | null
  isFederated?: boolean | null
  mfaVerificationExcluded?: boolean | null
  mfaVerifiersConfigured?: string | null
  ipAllowlistExcluded?: boolean | null
  gdouId?: string | null
  disabledReason?: string | null
  viewSetup?: boolean | null
  lastLogin?: Date | string | null
  previousLastLogin?: Date | string | null
  lastSsoPermissionCheck?: Date | string | null
  emailVerifiedAt?: Date | string | null
  passwordUpdatedAt?: Date | string | null
  organizationPreferences?: unknown
  properties?: unknown
  createdAt?: Date | string | null
  updatedAt?: Date | string | null
}

const COLUMNS = [
  'target_org_id',
  'id',
  'organization_id',
  'username',
  'first_name',
  'last_name',
  'email',
  'phone_number',
  'idprovider_id',
  'enabled',
  'deleted',
  'type',
  'is_federated',
  'mfa_verification_excluded',
  'mfa_verifiers_configured',
  'ip_allowlist_excluded',
  'gdou_id',
  'disabled_reason',
  'view_setup',
  'last_login',
  'previous_last_login',
  'last_sso_permission_check',
  'email_verified_at',
  'password_updated_at',
  'organization_preferences',
  'properties',
  'created_at',
  'updated_at'
] as const

export const FIELD_KEYS: (keyof TargetUserRow)[] = [
  'targetOrgId',
  'id',
  'organizationId',
  'username',
  'firstName',
  'lastName',
  'email',
  'phoneNumber',
  'idproviderId',
  'enabled',
  'deleted',
  'type',
  'isFederated',
  'mfaVerificationExcluded',
  'mfaVerifiersConfigured',
  'ipAllowlistExcluded',
  'gdouId',
  'disabledReason',
  'viewSetup',
  'lastLogin',
  'previousLastLogin',
  'lastSsoPermissionCheck',
  'emailVerifiedAt',
  'passwordUpdatedAt',
  'organizationPreferences',
  'properties',
  'createdAt',
  'updatedAt'
]

const UPDATE_COLUMNS = COLUMNS.slice(2)

const SQL = `INSERT INTO target_users (${COLUMNS.join(', ')})
  VALUES (${COLUMNS.map(() => '?').join(', ')})
  ON CONFLICT (target_org_id, id) DO UPDATE SET
  ${UPDATE_COLUMNS.map((column) => `${column} = excluded.${column}`).join(', ')}`

const JSON_FIELD_KEYS = new Set<keyof TargetUserRow>(['organizationPreferences', 'properties'])

export async function upsertTargetUser(row: TargetUserRow): Promise<void> {
  const params = FIELD_KEYS.map((key) =>
    JSON_FIELD_KEYS.has(key) ? jsonParam(row[key]) : (row[key] as string | number | boolean | Date | null) ?? null
  )
  await execute(SQL, params)
}

// The target user's identity provider profiles, teams and role groups (schema v8), for matching and comparing access.
export async function setTargetUserAccess(targetOrgId: string, id: string, access: UserAccess): Promise<void> {
  await execute('UPDATE target_users SET access_json = ? WHERE target_org_id = ? AND id = ?', [jsonParam(access), targetOrgId, id])
}
