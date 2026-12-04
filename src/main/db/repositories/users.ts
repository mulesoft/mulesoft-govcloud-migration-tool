/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { execute, query, type Row } from '../db'
import { jsonParam, parseJson } from './jsonParam'
import type { UserAccess } from '../../../shared/workspaceTypes'

export interface UserRow {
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

// Additive export (no logic change) — lets reconcile.ts build a UserRow
// (header fields only) generically from an InventoryItem.raw via pick().
export const FIELD_KEYS: (keyof UserRow)[] = [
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

const USER_SQL = `INSERT INTO users (
  id, organization_id, username, first_name, last_name, email, phone_number,
  idprovider_id, enabled, deleted, type, is_federated, mfa_verification_excluded,
  mfa_verifiers_configured, ip_allowlist_excluded, gdou_id, disabled_reason,
  view_setup, last_login, previous_last_login, last_sso_permission_check,
  email_verified_at, password_updated_at, organization_preferences, properties,
  created_at, updated_at
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT (id) DO UPDATE SET
  organization_id = excluded.organization_id,
  username = excluded.username,
  first_name = excluded.first_name,
  last_name = excluded.last_name,
  email = excluded.email,
  phone_number = excluded.phone_number,
  idprovider_id = excluded.idprovider_id,
  enabled = excluded.enabled,
  deleted = excluded.deleted,
  type = excluded.type,
  is_federated = excluded.is_federated,
  mfa_verification_excluded = excluded.mfa_verification_excluded,
  mfa_verifiers_configured = excluded.mfa_verifiers_configured,
  ip_allowlist_excluded = excluded.ip_allowlist_excluded,
  gdou_id = excluded.gdou_id,
  disabled_reason = excluded.disabled_reason,
  view_setup = excluded.view_setup,
  last_login = excluded.last_login,
  previous_last_login = excluded.previous_last_login,
  last_sso_permission_check = excluded.last_sso_permission_check,
  email_verified_at = excluded.email_verified_at,
  password_updated_at = excluded.password_updated_at,
  organization_preferences = excluded.organization_preferences,
  properties = excluded.properties,
  created_at = excluded.created_at,
  updated_at = excluded.updated_at`

export async function upsertUser(row: UserRow): Promise<void> {
  await execute(USER_SQL, [
    row.id,
    row.organizationId,
    row.username ?? null,
    row.firstName ?? null,
    row.lastName ?? null,
    row.email ?? null,
    row.phoneNumber ?? null,
    row.idproviderId ?? null,
    row.enabled ?? null,
    row.deleted ?? null,
    row.type ?? null,
    row.isFederated ?? null,
    row.mfaVerificationExcluded ?? null,
    row.mfaVerifiersConfigured ?? null,
    row.ipAllowlistExcluded ?? null,
    row.gdouId ?? null,
    row.disabledReason ?? null,
    row.viewSetup ?? null,
    row.lastLogin ?? null,
    row.previousLastLogin ?? null,
    row.lastSsoPermissionCheck ?? null,
    row.emailVerifiedAt ?? null,
    row.passwordUpdatedAt ?? null,
    jsonParam(row.organizationPreferences),
    jsonParam(row.properties),
    row.createdAt ?? null,
    row.updatedAt ?? null
  ])
}

export interface UserOrganizationRow {
  userId: string
  organizationId: string
  relationshipType: 'member' | 'contributor'
}

const USER_ORGANIZATION_SQL = `INSERT INTO user_organizations (
  user_id, organization_id, relationship_type
) VALUES (?, ?, ?)
ON CONFLICT (user_id, organization_id, relationship_type) DO NOTHING`

export async function upsertUserOrganization(row: UserOrganizationRow): Promise<void> {
  await execute(USER_ORGANIZATION_SQL, [
    row.userId,
    row.organizationId,
    row.relationshipType
  ])
}

export interface UserRoleRow {
  userId: string
  productId: string
  roleId: string
  roleName?: string | null
  orgId?: string
  environmentId?: string
}

const USER_ROLE_SQL = `INSERT INTO user_roles (
  user_id, product_id, role_id, role_name, org_id, environment_id
) VALUES (?, ?, ?, ?, ?, ?)
ON CONFLICT (user_id, product_id, role_id, org_id, environment_id) DO UPDATE SET role_name = excluded.role_name`

export async function upsertUserRole(row: UserRoleRow): Promise<void> {
  await execute(USER_ROLE_SQL, [
    row.userId,
    row.productId,
    row.roleId,
    row.roleName ?? null,
    row.orgId ?? '',
    row.environmentId ?? ''
  ])
}

export interface UserIdpProfileRow {
  userId: string
  providerId: string
  providerName?: string | null
  idpUserId?: string | null
  idpUserName?: string | null
  isFederated?: boolean | null
  isInitial?: boolean | null
  lastLoginAt?: Date | string | null
}

const USER_IDP_PROFILE_SQL = `INSERT INTO user_identity_provider_profiles (
  user_id, provider_id, provider_name, idp_user_id, idp_user_name, is_federated,
  is_initial, last_login_at
) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT (user_id, provider_id) DO UPDATE SET
  provider_name = excluded.provider_name,
  idp_user_id = excluded.idp_user_id,
  idp_user_name = excluded.idp_user_name,
  is_federated = excluded.is_federated,
  is_initial = excluded.is_initial,
  last_login_at = excluded.last_login_at`

export async function upsertUserIdpProfile(row: UserIdpProfileRow): Promise<void> {
  await execute(USER_IDP_PROFILE_SQL, [
    row.userId,
    row.providerId,
    row.providerName ?? null,
    row.idpUserId ?? null,
    row.idpUserName ?? null,
    row.isFederated ?? null,
    row.isInitial ?? null,
    row.lastLoginAt ?? null
  ])
}

export interface UserLimitRow {
  userId: string
  limitId: string
  name?: string | null
  limitValue?: number | null
  usedValue?: number | null
  capturedAt: Date | string
}

const USER_LIMIT_SQL = `INSERT INTO user_limits (
  user_id, limit_id, name, limit_value, used_value, captured_at
) VALUES (?, ?, ?, ?, ?, ?)
ON CONFLICT (user_id, limit_id, captured_at) DO UPDATE SET
  name = excluded.name,
  limit_value = excluded.limit_value,
  used_value = excluded.used_value`

export async function upsertUserLimit(row: UserLimitRow): Promise<void> {
  await execute(USER_LIMIT_SQL, [
    row.userId,
    row.limitId,
    row.name ?? null,
    row.limitValue ?? null,
    row.usedValue ?? null,
    row.capturedAt
  ])
}

// The user's identity provider profiles, teams and role groups from the last sync (schema v5).
export async function setUserAccess(userId: string, access: UserAccess): Promise<void> {
  await execute('UPDATE users SET access_json = ? WHERE id = ?', [jsonParam(access), userId])
}

export interface UserNotInTarget {
  email: string | null
  username: string | null
  firstName: string | null
  lastName: string | null
  isFederated: boolean | null
  access: UserAccess | null
}

// Source users of the org Discover shows as Not migrated (no mapping row, or pending), by email.
export async function usersNotInTarget(rootId: string, sourceOrgId: string, targetOrgId: string): Promise<UserNotInTarget[]> {
  const [rows] = await query<Row[]>(
    `SELECT u.email, u.username, u.first_name, u.last_name, u.is_federated, u.access_json
       FROM users u JOIN business_groups b ON b.id = u.organization_id
       LEFT JOIN object_migration_mapping m
         ON m.source_org_id = ? AND m.target_org_id = ? AND m.category = 'users' AND m.source_object_id = u.id
      WHERE COALESCE(b.parent_organization_ids ->> '$[0]', b.id) = ?
        AND (m.reconcile_status IS NULL OR m.reconcile_status = 'pending')
      ORDER BY lower(COALESCE(u.email, u.username, u.id))`,
    [sourceOrgId, targetOrgId, rootId]
  )
  return rows.map((r) => ({
    email: (r.email as string | null) ?? null,
    username: (r.username as string | null) ?? null,
    firstName: (r.first_name as string | null) ?? null,
    lastName: (r.last_name as string | null) ?? null,
    isFederated: r.is_federated === null || r.is_federated === undefined ? null : Number(r.is_federated) === 1,
    access: parseJson<UserAccess>(r.access_json)
  }))
}
