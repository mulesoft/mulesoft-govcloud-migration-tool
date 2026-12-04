/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { execute } from '../db'
import { jsonParam } from './jsonParam'

export interface TeamRow {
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

// Additive export (no logic change) — lets reconcile.ts build a TeamRow
// (header fields only) generically from an InventoryItem.raw via pick().
export const FIELD_KEYS: (keyof TeamRow)[] = [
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

const TEAM_SQL = `INSERT INTO teams (
  team_id, org_id, team_name, team_type, ancestor_team_ids, arc_namespace,
  caller_membership_type, caller_capabilities, created_at, updated_at
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT (team_id) DO UPDATE SET
  org_id = excluded.org_id,
  team_name = excluded.team_name,
  team_type = excluded.team_type,
  ancestor_team_ids = excluded.ancestor_team_ids,
  arc_namespace = excluded.arc_namespace,
  caller_membership_type = excluded.caller_membership_type,
  caller_capabilities = excluded.caller_capabilities,
  created_at = excluded.created_at,
  updated_at = excluded.updated_at`

export async function upsertTeam(row: TeamRow): Promise<void> {
  await execute(TEAM_SQL, [
    row.teamId,
    row.orgId,
    row.teamName ?? null,
    row.teamType ?? null,
    jsonParam(row.ancestorTeamIds),
    row.arcNamespace ?? null,
    row.callerMembershipType ?? null,
    jsonParam(row.callerCapabilities),
    row.createdAt ?? null,
    row.updatedAt ?? null
  ])
}

export interface TeamLimitRow {
  teamId: string
  limitId: string
  name?: string | null
  limitValue?: number | null
  usedValue?: number | null
  capturedAt: Date | string
}

const TEAM_LIMIT_SQL = `INSERT INTO team_limits (
  team_id, limit_id, name, limit_value, used_value, captured_at
) VALUES (?, ?, ?, ?, ?, ?)
ON CONFLICT (team_id, limit_id, captured_at) DO UPDATE SET
  name = excluded.name,
  limit_value = excluded.limit_value,
  used_value = excluded.used_value`

export async function upsertTeamLimit(row: TeamLimitRow): Promise<void> {
  await execute(TEAM_LIMIT_SQL, [
    row.teamId,
    row.limitId,
    row.name ?? null,
    row.limitValue ?? null,
    row.usedValue ?? null,
    row.capturedAt
  ])
}

export interface TeamRoleRow {
  teamId: string
  productId: string
  roleId: string
  roleName?: string | null
  orgId?: string
  environmentId?: string
}

const TEAM_ROLE_SQL = `INSERT INTO team_roles (
  team_id, product_id, role_id, role_name, org_id, environment_id
) VALUES (?, ?, ?, ?, ?, ?)
ON CONFLICT (team_id, product_id, role_id, org_id, environment_id) DO UPDATE SET role_name = excluded.role_name`

export async function upsertTeamRole(row: TeamRoleRow): Promise<void> {
  await execute(TEAM_ROLE_SQL, [
    row.teamId,
    row.productId,
    row.roleId,
    row.roleName ?? null,
    row.orgId ?? '',
    row.environmentId ?? ''
  ])
}

export interface TeamMemberRow {
  teamId: string
  identityType: 'user' | 'team'
  identityId: string
  identityName?: string | null
  membershipType?: string | null
  isAssignedViaExternalGroups?: boolean | null
  firstName?: string | null
  lastName?: string | null
  email?: string | null
  emailVerificationStatus?: string | null
  idproviderId?: string | null
  createdAt?: Date | string | null
  updatedAt?: Date | string | null
}

const TEAM_MEMBER_SQL = `INSERT INTO team_members (
  team_id, identity_type, identity_id, identity_name, membership_type,
  is_assigned_via_external_groups, first_name, last_name, email,
  email_verification_status, idprovider_id, created_at, updated_at
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT (team_id, identity_type, identity_id) DO UPDATE SET
  identity_name = excluded.identity_name,
  membership_type = excluded.membership_type,
  is_assigned_via_external_groups = excluded.is_assigned_via_external_groups,
  first_name = excluded.first_name,
  last_name = excluded.last_name,
  email = excluded.email,
  email_verification_status = excluded.email_verification_status,
  idprovider_id = excluded.idprovider_id,
  created_at = excluded.created_at,
  updated_at = excluded.updated_at`

export async function upsertTeamMember(row: TeamMemberRow): Promise<void> {
  await execute(TEAM_MEMBER_SQL, [
    row.teamId,
    row.identityType,
    row.identityId,
    row.identityName ?? null,
    row.membershipType ?? null,
    row.isAssignedViaExternalGroups ?? null,
    row.firstName ?? null,
    row.lastName ?? null,
    row.email ?? null,
    row.emailVerificationStatus ?? null,
    row.idproviderId ?? null,
    row.createdAt ?? null,
    row.updatedAt ?? null
  ])
}
