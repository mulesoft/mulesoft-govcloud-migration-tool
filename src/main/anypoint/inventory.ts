/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { authedGet, paginate, requireSession } from './httpClient'
import { logInfo } from '../logging/logger'
import type { IdentityProvider } from '../../shared/workspaceTypes'

export type InventoryCategoryKey =
  | 'business_groups'
  | 'environments'
  | 'teams'
  | 'users'
  | 'connected_apps'
  | 'role_groups'
  | 'trusted_domains'

export interface InventoryItem {
  id: string
  name: string
  detail?: string
  raw: Record<string, unknown>
}

export interface FetchInventoryArgs {
  label: 'source' | 'target'
  category: InventoryCategoryKey
  // Scopes the fetch to a specific business group (organization) rather than
  // the logged-in session's root org — e.g. listing the Environments that
  // belong to one Business Group in the Discover tree.
  orgId?: string
  // Role groups: read only these business groups' (a wave's scope), not the whole tree.
  orgIds?: ReadonlySet<string>
}

export interface FetchInventoryResult {
  items: InventoryItem[]
  count: number
}

// The Anypoint Accounts API has no bare "list business groups" endpoint —
// confirmed against the real Postman collection, which only has
// GET /accounts/api/organizations/{orgId} (the root org) and
// GET /accounts/api/organizations/{orgId}/hierarchy (its business group
// tree, nested under subOrganizations). Flatten that tree into a list.
export function flattenHierarchy(node: Record<string, unknown>, out: Record<string, unknown>[]): void {
  out.push(node)
  const children =
    (node.subOrganizations as unknown[]) ??
    (node.subOrgs as unknown[]) ??
    (node.organizations as unknown[]) ??
    (node.children as unknown[])
  if (Array.isArray(children)) {
    for (const child of children) {
      if (child && typeof child === 'object') flattenHierarchy(child as Record<string, unknown>, out)
    }
  }
}

// Per-org detail calls that enrich a thin hierarchy node with the fields the
// business_groups/org_limits/cloudhub_org_config schema tables expect. Each
// is independently optional — a 403/404 on one org (e.g. no permission on a
// sub-org, or CloudHub 1.0 config not present) must not fail the whole fetch.
async function tryFetch(label: 'source' | 'target', path: string): Promise<Record<string, unknown> | undefined> {
  try {
    return (await authedGet(label, path)) as Record<string, unknown>
  } catch {
    return undefined
  }
}

// Same fault-tolerance as tryFetch, for paginated list endpoints (team/role
// group roles, members, etc.) — a per-entity follow-up call failing (403 on
// one team out of hundreds) must not abort the whole category fetch.
async function tryPaginate(
  label: 'source' | 'target',
  path: string,
  extraParams: Record<string, string | number | boolean>,
  pageSize: number
): Promise<Record<string, unknown>[]> {
  try {
    return await paginate(label, path, extraParams, pageSize)
  } catch {
    return []
  }
}

function businessGroupItem(raw: Record<string, unknown>): InventoryItem {
  return {
    id: String(raw.id ?? ''),
    name: String(raw.name ?? raw.id ?? 'Unnamed business group'),
    detail: raw.domain ? String(raw.domain) : undefined,
    raw
  }
}

// The org's business groups as /hierarchy lists them: id, name and tree
// fields only, one call. enrichBusinessGroups adds the rest.
export async function fetchBusinessGroupNodes(label: 'source' | 'target'): Promise<InventoryItem[]> {
  const session = requireSession(label)

  const hierarchy = (await authedGet(
    label,
    `/accounts/api/organizations/${session.orgId}/hierarchy`
  )) as Record<string, unknown>

  const flat: Record<string, unknown>[] = []
  flattenHierarchy(hierarchy, flat)
  return flat.map(businessGroupItem)
}

async function fetchBusinessGroups(label: 'source' | 'target'): Promise<FetchInventoryResult> {
  const items = await enrichBusinessGroups(label, await fetchBusinessGroupNodes(label))
  return { items, count: items.length }
}

export async function enrichBusinessGroups(label: 'source' | 'target', nodes: InventoryItem[]): Promise<InventoryItem[]> {
  const session = requireSession(label)

  logInfo(`Enriching ${nodes.length} business group(s) with org details, limits, retention, and CloudHub config`, label)

  return Promise.all(
    nodes.map(async ({ raw: node }) => {
      const orgId = String(node.id ?? '')

      const [orgDetails, orgLimits, auditRetention, cloudhubOrgConfig] = await Promise.all([
        tryFetch(label, `/accounts/api/organizations/${orgId}`),
        tryFetch(label, `/accounts/api/cs/organizations/${orgId}/limits`),
        tryFetch(label, `/audit/v2/organizations/${orgId}/retentionSettings`),
        // Root-org-only, no id in the path — only meaningful for the org this
        // session's token belongs to, not for sub-orgs in the tree.
        orgId === session.orgId ? tryFetch(label, `/cloudhub/api/organization`) : Promise.resolve(undefined)
      ])

      const raw: Record<string, unknown> = { ...node, ...orgDetails }
      if (orgLimits) raw.orgLimits = orgLimits
      if (auditRetention) raw.auditRetention = auditRetention
      if (cloudhubOrgConfig) raw.cloudhubOrgConfig = cloudhubOrgConfig

      return businessGroupItem(raw)
    })
  )
}

async function fetchEnvironments(label: 'source' | 'target', orgId?: string): Promise<FetchInventoryResult> {
  const session = requireSession(label)

  const raw = await paginate(label, `/accounts/api/organizations/${orgId ?? session.orgId}/environments`, {}, 100)

  const items: InventoryItem[] = raw.map((env) => ({
    id: String(env.id ?? ''),
    name: String(env.name ?? env.id ?? 'Unnamed environment'),
    detail: env.type ? String(env.type) : env.isProduction ? 'production' : undefined,
    raw: env
  }))

  return { items, count: items.length }
}

async function fetchTeams(label: 'source' | 'target'): Promise<FetchInventoryResult> {
  const session = requireSession(label)

  // Confirmed real endpoint is under /cs/, with include_capabilities — the
  // plain /accounts/api/organizations/{orgId}/teams path used previously
  // returns a thinner shape and misses caller_capabilities.
  const teamsRaw = await paginate(
    label,
    `/accounts/api/cs/organizations/${session.orgId}/teams`,
    { include_capabilities: true },
    500
  )

  logInfo(`Fetching limits/roles/members for ${teamsRaw.length} team(s)`, label)

  const items: InventoryItem[] = await Promise.all(
    teamsRaw.map(async (team) => {
      const teamId = String(team.team_id ?? team.id ?? '')

      const [limits, roles, members] = await Promise.all([
        tryFetch(label, `/accounts/api/cs/organizations/${session.orgId}/teams/${teamId}/limits`),
        // Nested shape: data[] of { organization_id, environment_id, data: [{ product_id, role_ids[] }] }
        tryPaginate(label, `/accounts/api/cs/organizations/${session.orgId}/teams/${teamId}/roles`, {}, 500),
        tryPaginate(
          label,
          `/accounts/api/organizations/${session.orgId}/teams/${teamId}/members`,
          { identity_type: 'user', displayUserDetails: true },
          25
        )
      ])

      teamRolesRead.set(teamId, roles)
      const raw: Record<string, unknown> = { ...team, roles, members }
      if (limits) raw.limits = limits

      return {
        id: teamId,
        name: String(team.team_name ?? team.name ?? 'Unnamed team'),
        detail: team.team_type ? String(team.team_type) : undefined,
        raw
      }
    })
  )

  return { items, count: items.length }
}

async function fetchUsers(label: 'source' | 'target'): Promise<FetchInventoryResult> {
  const session = requireSession(label)

  const usersRaw = await paginate(
    label,
    `/accounts/api/organizations/${session.orgId}/users`,
    { includeProfiles: true },
    500
  )

  logInfo(`Fetching detail/roles/identity-profiles/limits/rolegroups/teams for ${usersRaw.length} user(s)`, label)

  const items: InventoryItem[] = await Promise.all(
    usersRaw.map(async (user) => {
      const userId = String(user.id ?? user.userId ?? '')

      const [detail, roles, idpProfiles, limits, roleGroups, teams] = await Promise.all([
        tryFetch(label, `/accounts/api/organizations/${session.orgId}/users/${userId}`),
        tryPaginate(label, `/accounts/api/cs/organizations/${session.orgId}/users/${userId}/roles`, {}, 500),
        tryFetch(label, `/accounts/api/organizations/${session.orgId}/users/${userId}/identityProviderProfiles`),
        tryFetch(label, `/accounts/api/cs/organizations/${session.orgId}/users/${userId}/limits`),
        tryPaginate(label, `/accounts/api/cs/users/${userId}/rolegroups`, {}, 500),
        tryPaginate(label, `/accounts/api/organizations/${session.orgId}/users/${userId}/teams`, {}, 500)
      ])

      const raw: Record<string, unknown> = { ...user, ...detail, roles, roleGroups, teams }
      if (idpProfiles) raw.identityProviderProfiles = idpProfiles
      if (limits) raw.limits = limits

      const fullName = [raw.firstName, raw.lastName].filter(Boolean).join(' ')
      return {
        id: userId,
        name: fullName || String(raw.username ?? raw.email ?? 'Unnamed user'),
        detail: raw.email ? String(raw.email) : undefined,
        raw
      }
    })
  )

  return { items, count: items.length }
}

// The root org's identity providers (GET .../identityProviders: data[] { provider_id, name, type { name, description } }).
export async function fetchIdentityProviders(label: 'source' | 'target'): Promise<IdentityProvider[]> {
  const session = requireSession(label)
  const body = (await authedGet(label, `/accounts/api/organizations/${session.orgId}/identityProviders`)) as { data?: Record<string, unknown>[] }
  return (body.data ?? [])
    .filter((p) => p.provider_id)
    .map((p) => {
      const type = p.type as { name?: unknown; description?: unknown } | undefined
      return {
        id: String(p.provider_id),
        name: String(p.name ?? p.provider_id),
        type: type?.description ? String(type.description) : type?.name ? String(type.name) : null
      }
    })
}

export interface OpenInvite {
  email: string
  invitedAt: string | null
  invitedBy: string | null
  invitedTo: string | null
  expiresAt: string | null
}

const CLOSED_INVITE = new Set(['EXPIRED', 'CANCELED', 'CANCELLED', 'REVOKED', 'DECLINED', 'REJECTED', 'ACCEPTED', 'COMPLETED'])

// Invites still open in the whole tenant (every business group), by lowercase email, whoever sent them.
export async function fetchOpenInvites(label: 'source' | 'target'): Promise<Map<string, OpenInvite>> {
  const session = requireSession(label)
  const rows = await paginate(label, `/accounts/api/organizations/${session.orgId}/invites`, { forTenant: true }, 500)
  const now = Date.now()
  const open = new Map<string, OpenInvite>()
  for (const r of rows) {
    const email = String(r.invited_email ?? '').toLowerCase()
    const status = String(r.status ?? '').toUpperCase()
    const expiresAt = r.expires_at ? String(r.expires_at) : null
    if (!email || CLOSED_INVITE.has(status) || (expiresAt && Date.parse(expiresAt) <= now)) continue
    const by = r.invited_by_user as Record<string, unknown> | undefined
    const to = r.invited_to_org as Record<string, unknown> | undefined
    open.set(email, {
      email,
      invitedAt: r.invited_at ? String(r.invited_at) : null,
      invitedBy: by ? String(by.username ?? ([by.first_name, by.last_name].filter(Boolean).join(' ') || by.id)) : null,
      invitedTo: to ? String(to.name ?? to.id) : null,
      expiresAt
    })
  }
  return open
}

async function fetchConnectedApps(label: 'source' | 'target'): Promise<FetchInventoryResult> {
  const session = requireSession(label)

  const raw = await paginate(
    label,
    `/accounts/api/organizations/${session.orgId}/connectedApplications`,
    { includeUsage: true },
    100
  )

  logInfo(`Fetching scopes for ${raw.length} connected app(s)`, label)

  const items: InventoryItem[] = await Promise.all(
    raw.map(async (app) => {
      const appId = String(app.client_id ?? app.id ?? '')

      // Org/env-scoped permission grants (context_params.org/envId) live behind
      // their own endpoint. Kept separate from app.scopes, which is the flat
      // user-delegated scope-name list the create call takes as-is.
      const permissionScopes = await tryPaginate(
        label,
        `/accounts/api/organizations/${session.orgId}/connectedApplications/${appId}/scopes`,
        {},
        100
      )

      // client_secret is never forwarded to the renderer — strip it before it
      // leaves the main process, along with any other credential-shaped field.
      const { client_secret: _clientSecret, ...safe } = app as Record<string, unknown> & {
        client_secret?: unknown
      }
      safe.permissionScopes = permissionScopes

      return {
        id: appId,
        name: String(app.client_name ?? app.name ?? 'Unnamed connected app'),
        detail: app.enabled === false ? 'disabled' : undefined,
        raw: safe
      }
    })
  )

  return { items, count: items.length }
}

// Role groups (Anypoint "Permissions" / custom roles) are scoped per business
// group — every BG has its own list, including platform built-ins
// (editable: false). Walk the whole hierarchy and list each BG's groups, plus
// the roles a group carries and the users granted it directly. raw.org_id is
// the owning BG; raw.orgName is added for display/matching. Limits are not
// read: /cs/.../limits allows 50 calls per 10 minutes and an org has one
// group per BG per built-in role, so they ran out and returned 429s.
async function fetchRoleGroups(label: 'source' | 'target', orgIds?: ReadonlySet<string>): Promise<FetchInventoryResult> {
  const session = requireSession(label)

  const hierarchy = (await authedGet(
    label,
    `/accounts/api/organizations/${session.orgId}/hierarchy`
  )) as Record<string, unknown>
  const all: Record<string, unknown>[] = []
  flattenHierarchy(hierarchy, all)
  const orgs = orgIds ? all.filter((o) => orgIds.has(String(o.id ?? ''))) : all

  const perOrg = await Promise.all(
    orgs.map(async (org) => {
      const orgId = String(org.id ?? '')
      const groups = await tryPaginate(
        label,
        `/accounts/api/organizations/${orgId}/rolegroups`,
        { displayProviderId: true },
        500
      )
      return groups.map((group) => ({ orgId, orgName: String(org.name ?? orgId), group }))
    })
  )
  // Defensive dedupe in case a parent listing ever includes descendants.
  const unique = new Map<string, { orgId: string; orgName: string; group: Record<string, unknown> }>()
  for (const entry of perOrg.flat()) {
    const id = String(entry.group.role_group_id ?? entry.group.id ?? '')
    if (id && !unique.has(id)) unique.set(id, entry)
  }

  logInfo(`Fetching roles/members for ${unique.size} role group(s) across ${orgs.length} business group(s)`, label)

  const items: InventoryItem[] = await Promise.all(
    [...unique.entries()].map(async ([groupId, { orgId, orgName, group }]) => {
      const groupOrgId = String(group.org_id ?? orgId)
      const [roles, users] = await Promise.all([
        tryPaginate(label, `/accounts/api/organizations/${groupOrgId}/rolegroups/${groupId}/roles`, {}, 100),
        tryPaginate(label, `/accounts/api/organizations/${groupOrgId}/rolegroups/${groupId}/users`, {}, 25)
      ])

      for (const role of roles) if (role.role_id && role.name) roleNames.set(String(role.role_id), String(role.name))
      roleGroupRolesRead.set(groupId, roles)
      const raw: Record<string, unknown> = { ...group, org_id: groupOrgId, orgName, roles, users }

      return {
        id: groupId,
        name: String(raw.name ?? groupId),
        detail: `${orgName}${raw.editable === false ? ' · built-in' : ''}`,
        raw
      }
    })
  )

  return { items, count: items.length }
}

// Role id -> name, from every role group's roles read this session. Role ids are platform-wide, and team role
// grants carry ids only, so an Execute step's details name a team's roles from here.
export const roleNames = new Map<string, string>()

export const roleNameOf = (id: string): string => roleNames.get(id) ?? `role ${id}`

// Every role's name (GET /accounts/api/roles: data[] { role_id, name }, the same ids on both control planes), read
// once per session. Unreadable: the names role groups gave, else "role <id>"; tried again next time.
let allRoleNames: Promise<void> | undefined
export function ensureRoleNames(): Promise<void> {
  allRoleNames ??= paginate('source', '/accounts/api/roles', {}, 500)
    .then((roles) => {
      for (const role of roles) if (role.role_id && role.name) roleNames.set(String(role.role_id), String(role.name))
    })
    .catch(() => {
      allRoleNames = undefined
    })
  return allRoleNames
}

// Team and role group role grants read this session (team or role group id -> GET .../roles), by the Teams and Role
// groups syncs or on demand. A user's roles include those they get through their teams and role groups; the Users
// sync takes these off to find the roles given to the user directly (USER_ONBOARDING_PLAN.md P5).
const teamRolesRead = new Map<string, Record<string, unknown>[]>()
const roleGroupRolesRead = new Map<string, Record<string, unknown>[]>()

// The roles of these teams: as read this session, the rest read now, in parallel.
export async function teamRoles(label: 'source' | 'target', teamIds: string[]): Promise<Map<string, Record<string, unknown>[]>> {
  const session = requireSession(label)
  const ids = [...new Set(teamIds)]
  await Promise.all(
    ids
      .filter((id) => !teamRolesRead.has(id))
      .map(async (id) => teamRolesRead.set(id, await tryPaginate(label, `/accounts/api/cs/organizations/${session.orgId}/teams/${id}/roles`, {}, 500)))
  )
  return new Map(ids.map((id) => [id, teamRolesRead.get(id) ?? []]))
}

// The roles of these role groups, the same way.
export async function roleGroupRoles(
  label: 'source' | 'target',
  groups: { id: string; orgId: string }[]
): Promise<Map<string, Record<string, unknown>[]>> {
  const byId = new Map(groups.map((g) => [g.id, g.orgId]))
  await Promise.all(
    [...byId]
      .filter(([id]) => !roleGroupRolesRead.has(id))
      .map(async ([id, orgId]) => roleGroupRolesRead.set(id, await tryPaginate(label, `/accounts/api/organizations/${orgId}/rolegroups/${id}/roles`, {}, 100)))
  )
  return new Map([...byId.keys()].map((id) => [id, roleGroupRolesRead.get(id) ?? []]))
}

// API Console trusted domains (confirmed via browser HAR). The endpoint
// returns a bare, unpaginated array, scoped to the root org.
async function fetchTrustedDomains(label: 'source' | 'target'): Promise<FetchInventoryResult> {
  const session = requireSession(label)

  const body = await authedGet(label, `/apiconsoleproxy/trusted-domains/api/organizations/${session.orgId}/domains`)
  const raw = Array.isArray(body) ? (body as Record<string, unknown>[]) : []

  const items: InventoryItem[] = raw.map((domain) => ({
    id: String(domain.id ?? ''),
    name: String(domain.name ?? domain.id ?? 'Unnamed domain'),
    detail: domain.source ? String(domain.source).toLowerCase() : undefined,
    raw: domain
  }))

  return { items, count: items.length }
}

export async function fetchInventory(args: FetchInventoryArgs): Promise<FetchInventoryResult> {
  logInfo(`Starting fetch: ${args.category} (${args.label})`, args.label)
  const result = await fetchInventoryByCategory(args)
  logInfo(`Finished fetch: ${args.category} (${args.label}) — ${result.count} item(s)`, args.label)
  return result
}

async function fetchInventoryByCategory(args: FetchInventoryArgs): Promise<FetchInventoryResult> {
  switch (args.category) {
    case 'business_groups':
      return fetchBusinessGroups(args.label)
    case 'environments':
      return fetchEnvironments(args.label, args.orgId)
    case 'teams':
      return fetchTeams(args.label)
    case 'users':
      return fetchUsers(args.label)
    case 'connected_apps':
      return fetchConnectedApps(args.label)
    case 'role_groups':
      return fetchRoleGroups(args.label, args.orgIds)
    case 'trusted_domains':
      return fetchTrustedDomains(args.label)
  }
}
