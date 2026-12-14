/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { ensureRoleNames, roleGroupRoles, roleNameOf, teamRoles, type InventoryItem } from '../anypoint/inventory'
import { placeName } from '../anypoint/replicate'
import { bgMap, envMap, structure } from '../catalog/structure'
import { getObjectMigrationMappingsForCategory } from './repositories/objectMigrationMapping'
import type { AccessContext } from './userAccessDiff'

const records = (v: unknown): Record<string, unknown>[] =>
  (Array.isArray(v) ? v : []).filter((x): x is Record<string, unknown> => !!x && typeof x === 'object')

// What a matched user's access is compared with (P5): the team and role group mappings of the last Teams and Role
// groups syncs, and the roles of the source users' teams (and the teams above them) and role groups. Those come from
// the syncs' reads this session; only the ones not read yet are read now, in parallel.
export async function accessContext(sourceOrgId: string, targetOrgId: string, users: InventoryItem[]): Promise<AccessContext> {
  const memberships = users.flatMap((u) => records(u.raw.teams))
  const teamIds = memberships.flatMap((t) => [t.team_id, ...(Array.isArray(t.ancestor_team_ids) ? t.ancestor_team_ids : [])].map((id) => String(id ?? ''))).filter(Boolean)
  const groups = users
    .flatMap((u) => records(u.raw.roleGroups))
    .filter((g) => g.role_group_id)
    .map((g) => ({ id: String(g.role_group_id), orgId: String(g.org_id ?? sourceOrgId) }))
  const [teamRows, groupRows, teamRoleMap, groupRoleMap, { orgIdMapping }, envIdMapping, source] = await Promise.all([
    getObjectMigrationMappingsForCategory(sourceOrgId, targetOrgId, 'teams'),
    getObjectMigrationMappingsForCategory(sourceOrgId, targetOrgId, 'role_groups'),
    teamRoles('source', teamIds),
    roleGroupRoles('source', groups),
    bgMap(),
    envMap(),
    structure('source'),
    ensureRoleNames()
  ])
  const targets = (rows: { sourceObjectId: string; targetObjectId?: string | null }[]): Map<string, string | null> =>
    new Map(rows.map((r) => [r.sourceObjectId, r.targetObjectId ?? null]))
  return {
    teamTargets: targets(teamRows),
    roleGroupTargets: targets(groupRows),
    teamRoles: teamRoleMap,
    roleGroupRoles: groupRoleMap,
    orgIdMapping,
    envIdMapping,
    roleName: roleNameOf,
    place: (ref) => placeName(source, ref)
  }
}
