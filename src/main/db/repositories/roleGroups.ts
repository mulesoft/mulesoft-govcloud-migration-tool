/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { execute } from '../db'
import { jsonParam } from './jsonParam'

export interface RoleGroupRow {
  roleGroupId: string
  orgId: string
  name?: string | null
  description?: string | null
  editable?: boolean | null
  userCount?: number | null
  createdAt?: Date | string | null
  updatedAt?: Date | string | null
}

export const FIELD_KEYS: (keyof RoleGroupRow)[] = [
  'roleGroupId',
  'orgId',
  'name',
  'description',
  'editable',
  'userCount',
  'createdAt',
  'updatedAt'
]

const ROLE_GROUP_SQL = `INSERT INTO role_groups (
  role_group_id, org_id, name, description, editable, user_count, created_at, updated_at
) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT (role_group_id) DO UPDATE SET
  org_id = excluded.org_id,
  name = excluded.name,
  description = excluded.description,
  editable = excluded.editable,
  user_count = excluded.user_count,
  created_at = excluded.created_at,
  updated_at = excluded.updated_at`

export async function upsertRoleGroup(row: RoleGroupRow): Promise<void> {
  await execute(ROLE_GROUP_SQL, [
    row.roleGroupId,
    row.orgId,
    row.name ?? null,
    row.description ?? null,
    row.editable ?? null,
    row.userCount ?? null,
    row.createdAt ?? null,
    row.updatedAt ?? null
  ])
}

export interface RoleGroupExternalMappingRow {
  roleGroupId: string
  externalGroupName: string
  providerId: string
}

const ROLE_GROUP_EXTERNAL_MAPPING_SQL = `INSERT INTO role_group_external_mappings (
  role_group_id, external_group_name, provider_id
) VALUES (?, ?, ?)
ON CONFLICT (role_group_id, external_group_name, provider_id) DO NOTHING`

export async function upsertRoleGroupExternalMapping(
  row: RoleGroupExternalMappingRow
): Promise<void> {
  await execute(ROLE_GROUP_EXTERNAL_MAPPING_SQL, [
    row.roleGroupId,
    row.externalGroupName,
    row.providerId
  ])
}

export interface RoleGroupRoleAssignmentRow {
  roleGroupAssignmentId: string
  roleGroupId: string
  roleId: string
  orgId: string
  environmentId?: string | null
  name?: string | null
  description?: string | null
  internal?: boolean | null
  createdAt?: Date | string | null
}

const ROLE_GROUP_ROLE_ASSIGNMENT_SQL = `INSERT INTO role_group_role_assignments (
  role_group_assignment_id, role_group_id, role_id, org_id, environment_id,
  name, description, internal, created_at
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT (role_group_assignment_id) DO UPDATE SET
  role_group_id = excluded.role_group_id,
  role_id = excluded.role_id,
  org_id = excluded.org_id,
  environment_id = excluded.environment_id,
  name = excluded.name,
  description = excluded.description,
  internal = excluded.internal,
  created_at = excluded.created_at`

export async function upsertRoleGroupRoleAssignment(
  row: RoleGroupRoleAssignmentRow
): Promise<void> {
  await execute(ROLE_GROUP_ROLE_ASSIGNMENT_SQL, [
    row.roleGroupAssignmentId,
    row.roleGroupId,
    row.roleId,
    row.orgId,
    row.environmentId ?? null,
    row.name ?? null,
    row.description ?? null,
    row.internal ?? null,
    row.createdAt ?? null
  ])
}

export interface RoleGroupLimitRow {
  roleGroupId: string
  limitId: string
  name?: string | null
  limitValue?: number | null
  usedValue?: number | null
  capturedAt: Date | string
}

const ROLE_GROUP_LIMIT_SQL = `INSERT INTO role_group_limits (
  role_group_id, limit_id, name, limit_value, used_value, captured_at
) VALUES (?, ?, ?, ?, ?, ?)
ON CONFLICT (role_group_id, limit_id, captured_at) DO UPDATE SET
  name = excluded.name,
  limit_value = excluded.limit_value,
  used_value = excluded.used_value`

export async function upsertRoleGroupLimit(row: RoleGroupLimitRow): Promise<void> {
  await execute(ROLE_GROUP_LIMIT_SQL, [
    row.roleGroupId,
    row.limitId,
    row.name ?? null,
    row.limitValue ?? null,
    row.usedValue ?? null,
    row.capturedAt
  ])
}

export interface RoleGroupMemberRow {
  roleGroupId: string
  userId: string
  username?: string | null
  firstName?: string | null
  lastName?: string | null
  email?: string | null
  organizationId?: string | null
  enabled?: boolean | null
  type?: string | null
  contextParams?: unknown
  userRoleGroupId?: string | null
}

const ROLE_GROUP_MEMBER_SQL = `INSERT INTO role_group_members (
  role_group_id, user_id, username, first_name, last_name, email,
  organization_id, enabled, type, context_params, user_role_group_id
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT (role_group_id, user_id) DO UPDATE SET
  username = excluded.username,
  first_name = excluded.first_name,
  last_name = excluded.last_name,
  email = excluded.email,
  organization_id = excluded.organization_id,
  enabled = excluded.enabled,
  type = excluded.type,
  context_params = excluded.context_params,
  user_role_group_id = excluded.user_role_group_id`

export async function upsertRoleGroupMember(row: RoleGroupMemberRow): Promise<void> {
  await execute(ROLE_GROUP_MEMBER_SQL, [
    row.roleGroupId,
    row.userId,
    row.username ?? null,
    row.firstName ?? null,
    row.lastName ?? null,
    row.email ?? null,
    row.organizationId ?? null,
    row.enabled ?? null,
    row.type ?? null,
    jsonParam(row.contextParams),
    row.userRoleGroupId ?? null
  ])
}
