/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

// A matched user's access, source against target (USER_ONBOARDING_PLAN.md P5). Pure: the Users sync passes both
// users as read, the team and role group mappings of the last Teams and Role groups syncs, and the roles of the source
// user's teams and role groups. Each team, role group and direct role the target user hasn't got is one differing
// entry; memberships from the identity provider and access only in the target are listed, never counted. Execute (P6)
// adds what `adds` holds, in target ids.

import { mapRoleEntries, roleGroupRoleEntries, teamRoleEntries, teamRoleKey, type TeamRoleEntry } from '../anypoint/replicate'
import type { UserAccessInfo } from '../../shared/workspaceTypes'
import type { CompareEntry } from './reconcile'

export interface AccessContext {
  // Source team / role group id -> its target id (null: not in the target yet); absent: not synced yet.
  teamTargets: Map<string, string | null>
  roleGroupTargets: Map<string, string | null>
  // Source team / role group id -> its roles (GET .../roles).
  teamRoles: Map<string, Record<string, unknown>[]>
  roleGroupRoles: Map<string, Record<string, unknown>[]>
  orgIdMapping: Map<string, string>
  envIdMapping: Map<string, string>
  roleName: (roleId: string) => string
  // "Root org › Business group / Environment", in source ids.
  place: (ref: { org?: string; envId?: string }) => string
}

// What Execute can add for the user, in target ids. `field` is the entry's name, for the step's details.
export interface AccessAdds {
  teams: { field: string; teamId: string; membershipType: 'member' | 'maintainer' }[]
  roleGroups: { field: string; roleGroupId: string; orgId: string }[]
  roles: { field: string; entry: TeamRoleEntry }[]
  // Missing but not addable yet: "Field: reason".
  notYet: string[]
  // Source teams the user is in through an SSO group mapping.
  idpTeams: { teamId: string; name: string }[]
}

export interface AccessCompare {
  entries: CompareEntry[]
  info: UserAccessInfo
  adds: AccessAdds
}

const records = (v: unknown): Record<string, unknown>[] =>
  (Array.isArray(v) ? v : []).filter((x): x is Record<string, unknown> => !!x && typeof x === 'object')
const ancestors = (t: Record<string, unknown>): string[] =>
  Array.isArray(t.ancestor_team_ids) ? (t.ancestor_team_ids as unknown[]).map(String) : []
const isMaintainer = (t: Record<string, unknown>): boolean => String(t.membership_type ?? '') === 'maintainer'
// The root team is every member's (implicit); a membership from an SSO group mapping comes from the identity provider.
const isRoot = (t: Record<string, unknown>): boolean => ancestors(t).length === 0

const missing = (field: string, source: string, target: string): CompareEntry => ({ field, source, target, same: false })
const notYet = (reason: string): string => `Can't add yet: ${reason}`

export function compareUserAccess(sourceRaw: Record<string, unknown>, targetRaw: Record<string, unknown>, ctx: AccessContext): AccessCompare {
  const entries: CompareEntry[] = []
  const info: UserAccessInfo = { fromIdentityProvider: [], onlyInTarget: [] }
  const adds: AccessAdds = { teams: [], roleGroups: [], roles: [], notYet: [], idpTeams: [] }
  const later = (field: string, source: string, reason: string): void => {
    entries.push(missing(field, source, notYet(reason)))
    adds.notYet.push(`${field}: ${reason}`)
  }

  // Teams, by the team mapping, and as maintainer where the source user is one.
  const sourceTeams = records(sourceRaw.teams).filter((t) => t.team_id)
  const targetTeams = new Map(records(targetRaw.teams).map((t) => [String(t.team_id ?? ''), t]))
  const pairedTargetTeams = new Set<string>()
  for (const t of sourceTeams) {
    if (isRoot(t)) continue
    const name = String(t.team_name ?? t.team_id)
    const field = `Team ${name}`
    if (t.is_assigned_via_external_groups === true) {
      info.fromIdentityProvider.push(field)
      adds.idpTeams.push({ teamId: String(t.team_id), name })
      continue
    }
    const as = isMaintainer(t) ? 'Maintainer' : 'Member'
    const targetId = ctx.teamTargets.get(String(t.team_id))
    if (targetId === undefined) {
      later(field, as, 'the team is not compared yet. Sync Teams.')
      continue
    }
    if (targetId === null) {
      later(field, as, "the team isn't in the target yet")
      continue
    }
    pairedTargetTeams.add(targetId)
    const theirs = targetTeams.get(targetId)
    const add = !theirs ? 'Not a member' : as === 'Maintainer' && !isMaintainer(theirs) ? 'Member' : undefined
    if (add) {
      entries.push(missing(field, as, add))
      adds.teams.push({ field, teamId: targetId, membershipType: as === 'Maintainer' ? 'maintainer' : 'member' })
    }
  }
  for (const [id, t] of targetTeams) {
    if (!id || isRoot(t) || t.is_assigned_via_external_groups === true || pairedTargetTeams.has(id)) continue
    info.onlyInTarget.push(`Team ${String(t.team_name ?? id)}`)
  }

  // Role groups, by the role group mapping.
  const sourceGroups = records(sourceRaw.roleGroups).filter((g) => g.role_group_id)
  const targetGroups = new Map(records(targetRaw.roleGroups).map((g) => [String(g.role_group_id ?? ''), g]))
  const pairedTargetGroups = new Set<string>()
  for (const g of sourceGroups) {
    const field = `Role group ${String(g.name ?? g.role_group_id)} in ${ctx.place({ org: String(g.org_id ?? '') })}`
    const targetId = ctx.roleGroupTargets.get(String(g.role_group_id))
    if (targetId === undefined) {
      later(field, 'Member', 'the role group is not compared yet. Sync Role groups with its business group in scope.')
      continue
    }
    if (targetId === null) {
      later(field, 'Member', "the role group isn't in the target yet")
      continue
    }
    pairedTargetGroups.add(targetId)
    const targetOrgId = ctx.orgIdMapping.get(String(g.org_id ?? ''))
    if (targetGroups.has(targetId)) continue
    if (!targetOrgId) {
      later(field, 'Member', "its business group isn't in the target yet")
      continue
    }
    entries.push(missing(field, 'Member', 'Not a member'))
    adds.roleGroups.push({ field, roleGroupId: targetId, orgId: targetOrgId })
  }
  for (const [id, g] of targetGroups) {
    if (id && !pairedTargetGroups.has(id)) info.onlyInTarget.push(`Role group ${String(g.name ?? id)}`)
  }

  // Direct roles: the user's roles but those of their teams (and the teams above them) and role groups. Missing when
  // the target user hasn't got the role at all, however they got it there.
  const inherited = new Set<string>()
  for (const t of sourceTeams) {
    for (const id of [String(t.team_id), ...ancestors(t)]) {
      for (const e of teamRoleEntries({ roles: ctx.teamRoles.get(id) ?? [] })) inherited.add(teamRoleKey(e))
    }
  }
  for (const g of sourceGroups) {
    for (const e of roleGroupRoleEntries({ roles: ctx.roleGroupRoles.get(String(g.role_group_id)) ?? [] })) inherited.add(teamRoleKey(e))
  }
  const targetRoles = new Set(teamRoleEntries(targetRaw).map(teamRoleKey))
  const direct = new Map<string, TeamRoleEntry>()
  for (const e of teamRoleEntries(sourceRaw)) if (!inherited.has(teamRoleKey(e))) direct.set(teamRoleKey(e), e)
  for (const e of direct.values()) {
    const field = `Role ${ctx.roleName(e.role_id)} in ${ctx.place(e.context_params)}`
    const { mapped } = mapRoleEntries([e], ctx.orgIdMapping, ctx.envIdMapping)
    if (mapped.length === 0) later(field, 'Given directly', "its business group or environment isn't in the target yet")
    else if (!targetRoles.has(teamRoleKey(mapped[0]))) {
      entries.push(missing(field, 'Given directly', 'Missing'))
      adds.roles.push({ field, entry: mapped[0] })
    }
  }

  return { entries, info, adds }
}
