/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

// Reconciliation engine (RECONCILIATION_PLAN.md RP-2 Step 2.2). Fetches
// source + target inventory for a phase's categories, persists both
// snapshots, matches each source object to a target counterpart by the
// category's natural key (reusing replicate.ts's live-confirmed
// business-group/environment id mapping instead of reimplementing it),
// diffs the locked header-level confirmation fields (reconcileFields.ts),
// and rolls the per-object correlation up into category + phase status.
//
// Scope decision (locked, see reconcileFields.ts): confirmation-field
// diffing is header-level only (no child/limit tables, no mapped-correlation
// id fields). Most business_groups confirmation fields (the entitlement/
// capacity/subscription block) do live nested several levels deep in the
// real Anypoint API response though — confirmed against live response
// samples in responses/Org-level-details/getOrgDetails.json (the
// `entitlements`/`properties`/`subscription` objects) and
// getLogRetensionDetails.json (`auditRetention.data[0].retentionPeriod`) —
// so BUSINESS_GROUP_FIELD_PATHS below resolves those by real nested path
// instead of the flat pick() every other category uses.

import { getSession } from '../anypoint/authenticate'
import { httpStatusOf, requireSession } from '../anypoint/httpClient'
import {
  enrichBusinessGroups,
  fetchBusinessGroupNodes,
  fetchIdentityProviders,
  fetchInventory,
  fetchOpenInvites,
  InventoryItem,
  InventoryCategoryKey,
  ensureRoleNames,
  roleNameOf
} from '../anypoint/inventory'
import { bgMap, describePlaces, envMap, pairBusinessGroups, structure, type OrgStructure } from '../catalog/structure'
import { logError, logInfo } from '../logging/logger'
import {
  isBuiltInRoleGroup,
  mapPermissionScopes,
  mapRoleEntries,
  mapTeamRoles,
  pairTeams,
  permissionScopeEntries,
  placeName,
  roleGroupMatchKey,
  roleGroupRoleEntries,
  ScopeEntry,
  teamRoleEntries,
  teamRoleKey,
  UNASSIGNABLE_SCOPES,
  TARGET_UNAVAILABLE_SCOPES
} from '../anypoint/replicate'
import { PHASES, PhaseCategoryKey, phaseCategories } from '../../shared/phases'
import { isWorkspaceModule } from '../../shared/workspaceTypes'
import { resolveFollowUpsByAcknowledge } from './repositories/followUps'
import { BUSINESS_GROUP_FIELD_PATHS, CONFIRMATION_FIELDS } from './reconcileFields'

import {
  upsertBusinessGroup,
  BusinessGroupRow,
  FIELD_KEYS as BUSINESS_GROUP_FIELD_KEYS
} from './repositories/businessGroups'
import {
  upsertTargetBusinessGroup,
  TargetBusinessGroupRow,
  FIELD_KEYS as TARGET_BUSINESS_GROUP_FIELD_KEYS
} from './repositories/targetBusinessGroups'
import {
  upsertEnvironment,
  EnvironmentRow,
  FIELD_KEYS as ENVIRONMENT_FIELD_KEYS
} from './repositories/environments'
import {
  upsertTargetEnvironment,
  TargetEnvironmentRow,
  FIELD_KEYS as TARGET_ENVIRONMENT_FIELD_KEYS
} from './repositories/targetEnvironments'
import { upsertTeam, TeamRow, FIELD_KEYS as TEAM_FIELD_KEYS } from './repositories/teams'
import {
  upsertTargetTeam,
  TargetTeamRow,
  FIELD_KEYS as TARGET_TEAM_FIELD_KEYS
} from './repositories/targetTeams'
import { upsertUser, setUserAccess, UserRow, FIELD_KEYS as USER_FIELD_KEYS } from './repositories/users'
import type { UserAccess, UserMatchInfo } from '../../shared/workspaceTypes'
import { getIdentityProviders, getSavedLinks, providerNameKey, replaceIdentityProviders, resolveLinks } from './repositories/identityProviders'
import { getUserPicks } from './repositories/userTargetPicks'
import { candidateOf, matchUsers, MatchProvider, MatchUser, ProviderLink } from './userMatch'
import { compareUserAccess } from './userAccessDiff'
import { accessContext } from './userAccessContext'
import {
  setTargetUserAccess,
  upsertTargetUser,
  TargetUserRow,
  FIELD_KEYS as TARGET_USER_FIELD_KEYS
} from './repositories/targetUsers'
import {
  upsertConnectedApp,
  ConnectedAppRow,
  FIELD_KEYS as CONNECTED_APP_FIELD_KEYS
} from './repositories/connectedApps'
import {
  upsertTargetConnectedApp,
  TargetConnectedAppRow,
  FIELD_KEYS as TARGET_CONNECTED_APP_FIELD_KEYS
} from './repositories/targetConnectedApps'
import { upsertRoleGroup, RoleGroupRow, FIELD_KEYS as ROLE_GROUP_FIELD_KEYS } from './repositories/roleGroups'
import {
  upsertTargetRoleGroup,
  TargetRoleGroupRow,
  FIELD_KEYS as TARGET_ROLE_GROUP_FIELD_KEYS
} from './repositories/targetRoleGroups'
import {
  upsertTrustedDomain,
  TrustedDomainRow,
  FIELD_KEYS as TRUSTED_DOMAIN_FIELD_KEYS
} from './repositories/trustedDomains'
import {
  upsertTargetTrustedDomain,
  TargetTrustedDomainRow,
  FIELD_KEYS as TARGET_TRUSTED_DOMAIN_FIELD_KEYS
} from './repositories/targetTrustedDomains'

import {
  upsertObjectMigrationMapping,
  getObjectMigrationMapping,
  getObjectMigrationMappingById,
  getObjectMigrationMappingsForCategory,
  acknowledgeObjectMigrationMapping
} from './repositories/objectMigrationMapping'
import {
  upsertMigrationCategoryStatus,
  getMigrationCategoryStatuses,
  MigrationCategoryStatusRow
} from './repositories/migrationCategoryStatus'
import {
  upsertMigrationPhaseStatus,
  getMigrationPhaseStatuses
} from './repositories/migrationPhaseStatus'
import { insertSyncRun, completeSyncRun } from './repositories/syncRuns'

// ---------------------------------------------------------------------------
// Generic, casing-tolerant field reader (per RECONCILIATION_PLAN.md RP-2
// Step 2.2) — avoids ~115 bespoke per-field mappers given the mixed
// camelCase/snake_case raw casing across categories.
// ---------------------------------------------------------------------------

function camelToSnake(key: string): string {
  return key.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`)
}

function pick(raw: Record<string, unknown>, camelKey: string): unknown {
  if (camelKey in raw) return raw[camelKey]
  const snake = camelToSnake(camelKey)
  return snake in raw ? raw[snake] : undefined
}

// Dot-path resolver supporting numeric segments as array indices (e.g.
// 'auditRetention.data.0.retentionPeriod') for the nested shapes real
// Anypoint API responses use (see BUSINESS_GROUP_FIELD_PATHS below).
function getPath(raw: Record<string, unknown>, path: string): unknown {
  let cur: unknown = raw
  for (const segment of path.split('.')) {
    if (cur === null || cur === undefined) return undefined
    if (Array.isArray(cur)) {
      const idx = Number(segment)
      cur = Number.isNaN(idx) ? undefined : cur[idx]
    } else if (typeof cur === 'object') {
      cur = (cur as Record<string, unknown>)[segment]
    } else {
      return undefined
    }
  }
  return cur
}

// Category-aware field reader: business_groups resolves via its confirmed
// nested paths first, falling back to the flat pick() for anything not in
// the map (top-level fields, or fields whose real nested location isn't
// confirmed yet); every other category uses the flat pick() directly, since
// their inventory.ts raw shapes are already flat (confirmed in RP-2).
function resolveField(category: PhaseCategoryKey, raw: Record<string, unknown>, camelKey: string): unknown {
  if (category === 'business_groups') {
    const path = BUSINESS_GROUP_FIELD_PATHS[camelKey]
    if (path) return getPath(raw, path)
  }
  // The create never sends these, so they don't count as a difference.
  if (category === 'connected_apps' && camelKey === 'scopes' && Array.isArray(raw.scopes)) {
    return raw.scopes.filter((x) => !(typeof x === 'string' && TARGET_UNAVAILABLE_SCOPES.has(x)))
  }
  return pick(raw, camelKey)
}

// Anypoint API responses return createdAt/updatedAt/deletedAt/
// subscription.expiration etc. as ISO strings. The db adapter already stores
// a Date, or an ISO string with a Z/offset, as Date.toISOString() text, so
// for those this is a no-op; it still matters for an ISO string without a
// zone, which becomes a Date (read as local time) and so the same UTC text.
const ISO_DATETIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z?$/

function normalizeDbValue(value: unknown): unknown {
  return typeof value === 'string' && ISO_DATETIME_RE.test(value) ? new Date(value) : value
}

// Builds a full persistence Row generically from an InventoryItem's raw
// object + the Row interface's FIELD_KEYS list, with explicit overrides for
// id/org-id fields that must never come from resolveField() (primary keys,
// mapped target org ids, etc).
function buildRow<T extends object>(
  category: PhaseCategoryKey,
  fieldKeys: readonly (keyof T)[],
  raw: Record<string, unknown>,
  overrides: Partial<T>
): T {
  const row = {} as T
  for (const key of fieldKeys) {
    row[key] = (normalizeDbValue(resolveField(category, raw, key as string)) ?? null) as T[typeof key]
  }
  return { ...row, ...overrides }
}

function normalize(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (typeof value === 'object') return JSON.stringify(value)
  return String(value)
}

// One compared field, as stored in object_migration_mapping.diff_json
// (W-4c): every compared field, so the drawer can show all of them.
export interface CompareEntry {
  field: string
  source: string | null
  target: string | null
  same: boolean
}

// A matched pair's comparison. `fields` are the diverging ones (empty =
// everything agrees); `detail` is the readable legacy text for those.
export interface FieldDiff {
  fields: string[]
  detail: string
  entries: CompareEntry[]
}

// Compares the category's locked confirmation fields (reconcileFields.ts)
// between a matched source/target raw pair. null when the category has no
// confirmation fields; otherwise every field's entry, plus the diverging
// field name(s) and a readable "field: source=X target=Y" detail string.
function diffFields(
  category: PhaseCategoryKey,
  sourceRaw: Record<string, unknown>,
  targetRaw: Record<string, unknown>
): FieldDiff | null {
  const fields = CONFIRMATION_FIELDS[category]
  if (!fields || fields.length === 0) return null

  const diverging: string[] = []
  const parts: string[] = []
  const entries: CompareEntry[] = []
  for (const field of fields) {
    const sourceValue = normalize(resolveField(category, sourceRaw, field))
    const targetValue = normalize(resolveField(category, targetRaw, field))
    const same = sourceValue === targetValue
    entries.push({ field, source: sourceValue || null, target: targetValue || null, same })
    if (!same) {
      diverging.push(field)
      parts.push(`${field}: source=${sourceValue || '∅'} target=${targetValue || '∅'}`)
    }
  }
  return { fields: diverging, detail: parts.join('; '), entries }
}

// A child set (scopes, roles, members) as one entry: equal sets show their
// size; otherwise the source side lists what's missing in the target (and
// what can't be mapped), the target side what's only in the target.
function setDiff(
  field: string,
  size: number,
  missing: string[],
  unmapped: { org?: string; envId?: string }[],
  extra: string[],
  describe: (keys: string[]) => string
): FieldDiff {
  if (missing.length === 0 && extra.length === 0 && unmapped.length === 0) {
    return { fields: [], detail: '', entries: [{ field, source: String(size), target: String(size), same: true }] }
  }
  const parts: string[] = []
  const sourceSide: string[] = []
  if (missing.length > 0) {
    parts.push(`${missing.length} missing in target (${describe(missing)})`)
    sourceSide.push(`${missing.length} missing in target: ${describe(missing)}`)
  }
  if (unmapped.length > 0) {
    const text = `${unmapped.length} with no target business group/environment (${describePlaces(unmapped)})`
    parts.push(text)
    sourceSide.push(text)
  }
  if (extra.length > 0) parts.push(`${extra.length} only in target (${describe(extra)})`)
  return {
    fields: [field],
    detail: `${field}: ${parts.join(', ')}`,
    entries: [
      {
        field,
        source: sourceSide.join(' · ') || null,
        target: extra.length > 0 ? `${extra.length} only in target: ${describe(extra)}` : null,
        same: false
      }
    ]
  }
}

// Parses the diverging field names back out of a previously-stored `detail`
// string (built by diffFields above) so the re-reconcile exception can tell
// whether the drift set changed since the user clicked Ignore.
function parseFieldNames(detail: string | null | undefined): string[] {
  if (!detail) return []
  return detail
    .split(';')
    .map((part) => part.split(':')[0]?.trim())
    .filter((f): f is string => Boolean(f))
    .sort()
}

function sameFieldSet(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((f, i) => f === b[i])
}

// The diverging field names of a stored diff_json, or null when the row
// predates it (then parseFieldNames reads the legacy detail).
function storedDivergingFields(diffJson: unknown): string[] | null {
  const parsed = typeof diffJson === 'string' ? safeJson(diffJson) : diffJson
  if (!Array.isArray(parsed)) return null
  return (parsed as CompareEntry[])
    .filter((e) => e && e.same === false)
    .map((e) => e.field)
    .sort()
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

export interface ResolvedStatus {
  status: string
  detail?: string | null
  acknowledgedAt?: Date | string | null
  diff?: CompareEntry[] | null
}

// Decides exists / differs / differs_acknowledged for one matched pair,
// applying the re-reconcile exception: a previously-acknowledged `differs`
// row stays `differs_acknowledged` as long as the diverging field set is
// unchanged; otherwise it reverts to a fresh `differs`.
export async function resolveFieldStatus(
  sourceOrgId: string,
  targetOrgId: string,
  category: string,
  sourceObjectId: string,
  diff: FieldDiff | null
): Promise<ResolvedStatus> {
  if (!diff || diff.fields.length === 0) return { status: 'exists', diff: diff?.entries ?? null }

  const existing = await getObjectMigrationMapping(sourceOrgId, targetOrgId, category, sourceObjectId)
  if (existing?.reconcileStatus === 'differs_acknowledged') {
    const previousFields = storedDivergingFields(existing.diffJson) ?? parseFieldNames(existing.detail)
    const currentFields = [...diff.fields].sort()
    if (sameFieldSet(previousFields, currentFields)) {
      return {
        status: 'differs_acknowledged',
        detail: diff.detail,
        acknowledgedAt: existing.acknowledgedAt,
        diff: diff.entries
      }
    }
  }
  return { status: 'differs', detail: diff.detail, diff: diff.entries }
}

// The source object's business group and environment, for the asset
// table's scope (§6.3). Org-level objects sit on the source root.
function sourceScope(
  category: string,
  sourceOrgId: string,
  item: InventoryItem
): { bgId: string; envId: string | null } {
  switch (category) {
    case 'business_groups':
      return { bgId: item.id, envId: null }
    case 'environments':
      return { bgId: String(item.raw.organizationId ?? sourceOrgId), envId: item.id }
    case 'role_groups':
      return { bgId: String(item.raw.org_id ?? sourceOrgId), envId: null }
    default:
      return { bgId: sourceOrgId, envId: null }
  }
}

// Who ran the sync or the acknowledgement: the source login, else the target.
function currentActor(): string | null {
  return getSession('source')?.username || getSession('target')?.username || null
}

async function writeMapping(
  phase: string,
  category: string,
  sourceOrgId: string,
  targetOrgId: string,
  sourceItem: InventoryItem,
  targetItem: InventoryItem | undefined,
  matchKey: string,
  status: string,
  detail?: string | null,
  acknowledgedAt?: Date | string | null,
  diff?: CompareEntry[] | null,
  match?: UserMatchInfo
): Promise<void> {
  const scope = sourceScope(category, sourceOrgId, sourceItem)
  await upsertObjectMigrationMapping({
    sourceOrgId,
    targetOrgId,
    phase,
    category,
    module: phase,
    sourceBgId: scope.bgId,
    sourceEnvId: scope.envId,
    diff: diff ?? null,
    updatedBy: currentActor(),
    sourceObjectId: sourceItem.id,
    sourceObjectName: sourceItem.name,
    matchKey,
    targetObjectId: targetItem?.id ?? null,
    targetObjectName: targetItem?.name ?? null,
    reconcileStatus: status,
    detail: detail ?? null,
    acknowledgedAt: acknowledgedAt ?? null,
    lastReconciledAt: new Date(),
    match
  })
}

interface CategoryRollup {
  sourceCount: number
  targetCount: number
  matched: number
  pending: number
  differs: number
  // What couldn't be read and was left out (a business group the user has no access to).
  warnings?: string[]
}

// A wave's business groups: Discover syncs the scope only (§6.4). Without
// one, the whole org pair. Business groups, environments and role groups
// follow it; teams, users, connected apps and trusted domains are org-level
// and always read whole.
export type ReconcileScope = ReadonlySet<string> | undefined

// ---------------------------------------------------------------------------
// Per-category reconcile implementations
// ---------------------------------------------------------------------------

// A group created or deleted outside the tool leaves the stored structure
// (bgMap/envMap) stale; re-read it live when the live list differs.
async function refreshStaleStructure(role: 'source' | 'target', live: InventoryItem[]): Promise<void> {
  const stored = new Set((await structure(role)).businessGroups.map((g) => g.id))
  if (stored.size === live.length && live.every((g) => stored.has(g.id))) return
  logInfo(`reconcile: ${role} business groups changed since the last structure read — refreshing it`, role)
  await structure(role, { refresh: true })
}

async function reconcileBusinessGroupsCategory(phase: string, scope: ReconcileScope): Promise<CategoryRollup> {
  const category: PhaseCategoryKey = 'business_groups'
  const sourceSession = requireSession('source')
  const targetSession = requireSession('target')

  const [sourceNodes, targetNodes] = await Promise.all([fetchBusinessGroupNodes('source'), fetchBusinessGroupNodes('target')])
  await refreshStaleStructure('source', sourceNodes)
  await refreshStaleStructure('target', targetNodes)

  // Pair the lists just read with the catalog's rule (root -> root, the rest
  // by name) — no second read of either org. Only the scope's groups, and the
  // target groups they pair with, get the per-group detail calls.
  const { orgIdMapping } = pairBusinessGroups(
    { rootId: sourceSession.orgId, groups: sourceNodes },
    { rootId: targetSession.orgId, groups: targetNodes }
  )
  const sourceInScope = scope ? sourceNodes.filter((g) => scope.has(g.id)) : sourceNodes
  const pairedTargets = new Set(sourceInScope.map((g) => orgIdMapping.get(g.id)))
  const [sourceItems, targetItems] = await Promise.all([
    enrichBusinessGroups('source', sourceInScope),
    enrichBusinessGroups('target', scope ? targetNodes.filter((g) => pairedTargets.has(g.id)) : targetNodes)
  ])

  for (const item of sourceItems) {
    await upsertBusinessGroup(
      buildRow<BusinessGroupRow>(category, BUSINESS_GROUP_FIELD_KEYS, item.raw, { id: item.id })
    )
  }
  for (const item of targetItems) {
    await upsertTargetBusinessGroup(
      buildRow<TargetBusinessGroupRow>(category, TARGET_BUSINESS_GROUP_FIELD_KEYS, item.raw, {
        targetOrgId: targetSession.orgId,
        id: item.id
      })
    )
  }

  const targetById = new Map(targetItems.map((t) => [t.id, t]))

  let matched = 0
  let pending = 0
  let differs = 0

  for (const item of sourceItems) {
    const targetId = orgIdMapping.get(item.id)
    const targetItem = targetId ? targetById.get(targetId) : undefined
    const matchKey = item.name.toLowerCase()

    if (!targetItem) {
      await writeMapping(phase, category, sourceSession.orgId, targetSession.orgId, item, undefined, matchKey, 'pending')
      pending++
      continue
    }

    const diff = diffFields(category, item.raw, targetItem.raw)
    const resolved = await resolveFieldStatus(sourceSession.orgId, targetSession.orgId, category, item.id, diff)
    await writeMapping(
      phase,
      category,
      sourceSession.orgId,
      targetSession.orgId,
      item,
      targetItem,
      matchKey,
      resolved.status,
      resolved.detail,
      resolved.acknowledgedAt,
      resolved.diff
    )
    if (resolved.status === 'differs') differs++
    else matched++
  }

  return { sourceCount: sourceItems.length, targetCount: targetItems.length, matched, pending, differs }
}

// Environments are scoped per business group (mirrors replicateEnvironments'
// per-group loop) — a source BG with no target counterpart still has its
// environments fetched/persisted/written as `pending`, it just can't match.
// A source BG whose environments the user can't read is left out, with a
// warning: not everyone has access to every business group.
async function reconcileEnvironmentsCategory(phase: string, scope: ReconcileScope): Promise<CategoryRollup> {
  const category: PhaseCategoryKey = 'environments'
  const sourceSession = requireSession('source')
  const targetSession = requireSession('target')
  const { orgIdMapping, sourceGroups } = await bgMap()

  let sourceCount = 0
  let targetCount = 0
  let matched = 0
  let pending = 0
  let differs = 0
  const warnings: string[] = []
  // Target BG id -> its live env ids, to spot a stale stored structure (envMap).
  const liveTargetEnvs = new Map<string, Set<string>>()

  for (const group of sourceGroups) {
    if (scope && !scope.has(group.id)) continue
    const targetOrgId = orgIdMapping.get(group.id)

    let sourceEnvs: Awaited<ReturnType<typeof fetchInventory>>
    try {
      sourceEnvs = await fetchInventory({ label: 'source', category: 'environments', orgId: group.id })
    } catch (err) {
      const status = httpStatusOf(err)
      if (status !== 401 && status !== 403 && status !== 404) throw err
      const warning = `Environments of business group ${group.name} not readable (HTTP ${status}) — left out`
      logError(`reconcile: ${warning}`, 'source')
      warnings.push(warning)
      continue
    }
    for (const env of sourceEnvs.items) {
      await upsertEnvironment(
        buildRow<EnvironmentRow>(category, ENVIRONMENT_FIELD_KEYS, env.raw, { id: env.id, organizationId: group.id })
      )
    }
    sourceCount += sourceEnvs.items.length

    if (!targetOrgId) {
      for (const env of sourceEnvs.items) {
        await writeMapping(
          phase,
          category,
          sourceSession.orgId,
          targetSession.orgId,
          env,
          undefined,
          env.name.toLowerCase(),
          'pending'
        )
        pending++
      }
      continue
    }

    let targetEnvs: Awaited<ReturnType<typeof fetchInventory>>
    try {
      targetEnvs = await fetchInventory({ label: 'target', category: 'environments', orgId: targetOrgId })
    } catch (err) {
      // The mapped target group is gone (deleted since the structure was read)
      // or not readable: this group's environments stay pending, keep going.
      const status = httpStatusOf(err)
      if (status !== 401 && status !== 403 && status !== 404) throw err
      logError(`reconcile: environments of target business group ${targetOrgId} not readable (HTTP ${status})`, 'target')
      for (const env of sourceEnvs.items) {
        await writeMapping(
          phase,
          category,
          sourceSession.orgId,
          targetSession.orgId,
          env,
          undefined,
          env.name.toLowerCase(),
          'pending',
          `Target business group ${group.name} not found or not readable (HTTP ${status}). Sync Business groups, or refresh with ↻.`
        )
        pending++
      }
      continue
    }
    for (const env of targetEnvs.items) {
      await upsertTargetEnvironment(
        buildRow<TargetEnvironmentRow>(category, TARGET_ENVIRONMENT_FIELD_KEYS, env.raw, {
          targetOrgId: targetSession.orgId,
          id: env.id,
          organizationId: targetOrgId
        })
      )
    }
    targetCount += targetEnvs.items.length
    liveTargetEnvs.set(targetOrgId, new Set(targetEnvs.items.map((e) => e.id)))

    const targetByName = new Map(targetEnvs.items.map((e) => [e.name.toLowerCase(), e]))
    for (const env of sourceEnvs.items) {
      const matchKey = env.name.toLowerCase()
      const targetItem = targetByName.get(matchKey)

      if (!targetItem) {
        await writeMapping(phase, category, sourceSession.orgId, targetSession.orgId, env, undefined, matchKey, 'pending')
        pending++
        continue
      }

      const diff = diffFields(category, env.raw, targetItem.raw)
      const resolved = await resolveFieldStatus(sourceSession.orgId, targetSession.orgId, category, env.id, diff)
      await writeMapping(
        phase,
        category,
        sourceSession.orgId,
        targetSession.orgId,
        env,
        targetItem,
        matchKey,
        resolved.status,
        resolved.detail,
        resolved.acknowledgedAt,
        resolved.diff
      )
      if (resolved.status === 'differs') differs++
      else matched++
    }
  }

  await refreshStaleEnvironments(liveTargetEnvs)
  return { sourceCount, targetCount, matched, pending, differs, warnings }
}

// An environment created since the structure was read (e.g. by a run) would
// keep its API Manager rows unselectable until ↻; re-read it when it differs.
async function refreshStaleEnvironments(live: Map<string, Set<string>>): Promise<void> {
  const stored = (await structure('target')).environments
  for (const [bgId, ids] of live) {
    const had = stored.filter((e) => e.bgId === bgId)
    if (had.length === ids.size && had.every((e) => ids.has(e.id))) continue
    logInfo('reconcile: target environments changed since the last structure read — refreshing it', 'target')
    await structure('target', { refresh: true })
    return
  }
}

async function reconcileTeamsCategory(phase: string): Promise<CategoryRollup> {
  const category: PhaseCategoryKey = 'teams'
  const sourceSession = requireSession('source')
  const targetSession = requireSession('target')

  const [sourceTeams, targetTeams] = await Promise.all([
    fetchInventory({ label: 'source', category }),
    fetchInventory({ label: 'target', category })
  ])

  for (const team of sourceTeams.items) {
    await upsertTeam(
      buildRow<TeamRow>(category, TEAM_FIELD_KEYS, team.raw, {
        teamId: team.id,
        orgId: String(team.raw.org_id ?? sourceSession.orgId)
      })
    )
  }
  for (const team of targetTeams.items) {
    await upsertTargetTeam(
      buildRow<TargetTeamRow>(category, TARGET_TEAM_FIELD_KEYS, team.raw, {
        targetOrgId: targetSession.orgId,
        teamId: team.id,
        orgId: String(team.raw.org_id ?? targetSession.orgId)
      })
    )
  }

  const [{ orgIdMapping }, envIdMapping, targetStructure] = await Promise.all([bgMap(), envMap(), structure('target'), ensureRoleNames()])

  const paired = pairTeams(sourceTeams.items, targetTeams.items)
  let matched = 0
  let pending = 0
  let differs = 0

  for (const team of sourceTeams.items) {
    const matchKey = team.name.toLowerCase()
    const targetItem = paired.get(team.id)

    if (!targetItem) {
      await writeMapping(phase, category, sourceSession.orgId, targetSession.orgId, team, undefined, matchKey, 'pending')
      pending++
      continue
    }

    const diff = mergeDiffs(
      diffFields(category, team.raw, targetItem.raw),
      diffTeamRoles(team.raw, targetItem.raw, orgIdMapping, envIdMapping, targetStructure)
    )
    const resolved = await resolveFieldStatus(sourceSession.orgId, targetSession.orgId, category, team.id, diff)
    await writeMapping(
      phase,
      category,
      sourceSession.orgId,
      targetSession.orgId,
      team,
      targetItem,
      matchKey,
      resolved.status,
      resolved.detail,
      resolved.acknowledgedAt,
      resolved.diff
    )
    if (resolved.status === 'differs') differs++
    else matched++
  }

  return { sourceCount: sourceTeams.items.length, targetCount: targetTeams.items.length, matched, pending, differs }
}

const records = (v: unknown): Record<string, unknown>[] => {
  const list = Array.isArray(v) ? v : v && typeof v === 'object' && Array.isArray((v as { data?: unknown }).data) ? (v as { data: unknown[] }).data : []
  return list.filter((x): x is Record<string, unknown> => !!x && typeof x === 'object')
}

// The root "organization" team is left out, as the invite leaves it out.
function userAccess(raw: Record<string, unknown>): UserAccess {
  return {
    identityProviders: records(raw.identityProviderProfiles).map((p) => ({
      ...(p.providerId ? { providerId: String(p.providerId) } : {}),
      name: String(p.providerName ?? p.providerId ?? ''),
      idpUserName: p.idpUserName ? String(p.idpUserName) : null,
      federated: p.isFederated === true
    })),
    teams: records(raw.teams)
      .filter((t) => t.team_name && t.team_type !== 'organization')
      .map((t) => ({
        name: String(t.team_name),
        membershipType: String(t.membership_type ?? 'member'),
        viaIdpGroups: t.is_assigned_via_external_groups === true
      })),
    roleGroups: records(raw.roleGroups)
      .filter((g) => g.name)
      .map((g) => ({ name: String(g.name), bgId: String(g.org_id ?? '') }))
  }
}

function userEmailOf(item: InventoryItem): string {
  return String(item.raw.email ?? item.detail ?? '').toLowerCase()
}

export function matchUserOf(item: InventoryItem): MatchUser {
  return {
    id: item.id,
    username: String(item.raw.username ?? ''),
    email: userEmailOf(item),
    name: item.name,
    providers: userAccess(item.raw)
      .identityProviders.filter((p) => p.federated)
      .map((p) => ({ id: p.providerId ?? null, name: p.name, idpUserName: p.idpUserName }))
  }
}

// Each source provider's link as Discover's Identity providers card shows it (the provider lists of the last read).
async function providerLinks(sourceOrgId: string, targetOrgId: string): Promise<(p: MatchProvider) => ProviderLink> {
  const [source, target, saved] = await Promise.all([
    getIdentityProviders('source', sourceOrgId),
    getIdentityProviders('target', targetOrgId),
    getSavedLinks(sourceOrgId, targetOrgId)
  ])
  const rows = resolveLinks(source.providers, target.providers, saved)
  const byId = new Map(rows.map((r) => [r.source.id, r]))
  const byName = new Map(rows.map((r) => [providerNameKey(r.source.name), r]))
  return (p) => {
    const row = (p.id ? byId.get(p.id) : undefined) ?? byName.get(providerNameKey(p.name))
    // A provider missing from the source list: the target provider with the same name, on the target user's profile.
    if (!row) return { kind: 'linked', id: null, name: p.name }
    if (row.target) return { kind: 'linked', id: row.target.id, name: row.target.name }
    return row.linkedBy === 'user' && !row.targetGone ? { kind: 'not_in_target' } : { kind: 'none' }
  }
}

async function reconcileUsersCategory(phase: string): Promise<CategoryRollup> {
  const category: PhaseCategoryKey = 'users'
  const sourceSession = requireSession('source')
  const targetSession = requireSession('target')

  const warnings: string[] = []
  const [sourceUsers, targetUsers, openInvites] = await Promise.all([
    fetchInventory({ label: 'source', category }),
    fetchInventory({ label: 'target', category }),
    // Without the target's invite list, only the invites this tool sent count (their saved 'invited' status).
    fetchOpenInvites('target').catch((err) => {
      if (httpStatusOf(err) === 401) throw err
      const warning = `Target invites not readable (${(err as Error).message}): only invites sent by this tool count as Invited`
      logError(`reconcile: ${warning}`, 'target')
      warnings.push(warning)
      return undefined
    })
  ])

  // Both orgs' identity providers, for Discover's Identity providers card. Unreadable: the last list read is kept.
  for (const label of ['source', 'target'] as const) {
    try {
      await replaceIdentityProviders(label, requireSession(label).orgId, await fetchIdentityProviders(label))
    } catch (err) {
      if (httpStatusOf(err) === 401) throw err
      const warning = `${label === 'source' ? 'Source' : 'Target'} identity providers not readable (${(err as Error).message}): the Identity providers card shows the last list read`
      logError(`reconcile: ${warning}`, label)
      warnings.push(warning)
    }
  }

  for (const user of sourceUsers.items) {
    await upsertUser(
      buildRow<UserRow>(category, USER_FIELD_KEYS, user.raw, { id: user.id, organizationId: sourceSession.orgId })
    )
    await setUserAccess(user.id, userAccess(user.raw))
  }
  for (const user of targetUsers.items) {
    await upsertTargetUser(
      buildRow<TargetUserRow>(category, TARGET_USER_FIELD_KEYS, user.raw, {
        targetOrgId: targetSession.orgId,
        id: user.id,
        organizationId: targetSession.orgId
      })
    )
    await setTargetUserAccess(targetSession.orgId, user.id, userAccess(user.raw))
  }

  // Match on email + identity provider (USER_ONBOARDING_PLAN.md P4), with the links as Discover's card shows them.
  const linkOf = await providerLinks(sourceSession.orgId, targetSession.orgId)
  const picks = await getUserPicks(sourceSession.orgId, targetSession.orgId)
  const sourceById = new Map(sourceUsers.items.map((u) => [u.id, u]))
  const targetById = new Map(targetUsers.items.map((u) => [u.id, u]))
  const matches = matchUsers(sourceUsers.items.map(matchUserOf), targetUsers.items.map(matchUserOf), linkOf, picks)
  const matchedUsers = [...matches].filter(([, m]) => m.status === 'matched').map(([id]) => sourceById.get(id)!)
  const access = matchedUsers.length > 0 ? await accessContext(sourceSession.orgId, targetSession.orgId, matchedUsers) : undefined

  let matched = 0
  let pending = 0
  let differs = 0

  for (const [sourceId, m] of matches) {
    const user = sourceById.get(sourceId)!
    const email = userEmailOf(user)
    const match: UserMatchInfo = {
      sourceProviders: matchUserOf(user).providers.map((p) => p.name),
      target: m.target && candidateOf(m.target),
      candidates: m.candidates.map(candidateOf),
      byHand: m.byHand,
      heldBy: m.heldBy
    }
    const write = (status: string, targetItem?: InventoryItem, detail?: string | null, ackAt?: Date | string | null, diff?: CompareEntry[] | null) =>
      writeMapping(phase, category, sourceSession.orgId, targetSession.orgId, user, targetItem, email, status, detail, ackAt, diff, match)

    if (m.status === 'matched') {
      const targetItem = targetById.get(m.target!.id)!
      // The five fields, then each team, role group and direct role the target user hasn't got.
      const compared = compareUserAccess(user.raw, targetItem.raw, access!)
      match.access = compared.info
      const accessDiff: FieldDiff | null = compared.entries.length
        ? { fields: compared.entries.map((e) => e.field), detail: compared.entries.map((e) => `${e.field}: ${e.target}`).join('; '), entries: compared.entries }
        : null
      const diff = mergeDiffs(diffFields(category, user.raw, targetItem.raw), accessDiff)
      const resolved = await resolveFieldStatus(sourceSession.orgId, targetSession.orgId, category, user.id, diff)
      await write(resolved.status, targetItem, resolved.detail, resolved.acknowledgedAt, resolved.diff)
      if (resolved.status === 'differs') differs++
      else matched++
      continue
    }
    if (m.status === 'ambiguous' || m.status === 'conflict') {
      await write(m.status, undefined, m.detail)
      differs++
      continue
    }

    // No target user: an invited user only appears in the target once they accept, so an open invite counts as done, whoever sent it.
    const invite = email ? openInvites?.get(email) : undefined
    if (invite) {
      const detail = [
        `invite pending in the target`,
        invite.invitedTo && `to ${invite.invitedTo}`,
        invite.invitedBy && `sent by ${invite.invitedBy}`,
        invite.invitedAt && `on ${invite.invitedAt.slice(0, 10)}`,
        invite.expiresAt && `expires ${invite.expiresAt.slice(0, 10)}`
      ]
        .filter(Boolean)
        .join(' ')
      await write('invited', undefined, detail)
      matched++
      continue
    }
    // The invite list wins when it was read: an invite the tool sent that has expired or was cancelled is pending again.
    const existing = openInvites ? undefined : await getObjectMigrationMapping(sourceSession.orgId, targetSession.orgId, category, user.id)
    if (existing?.reconcileStatus === 'invited') {
      await write('invited', undefined, existing.detail)
      matched++
      continue
    }
    if (m.status === 'idp_mismatch' || m.status === 'idp_not_linked') {
      await write(m.status, undefined, m.detail)
      differs++
      continue
    }
    await write('pending')
    pending++
  }

  return { sourceCount: sourceUsers.items.length, targetCount: targetUsers.items.length, matched, pending, differs, warnings }
}

function scopeKey(entry: ScopeEntry): string {
  const ctx = entry.context_params ?? {}
  return [entry.scope, ctx.org ?? '', ctx.envId ?? ''].join('|')
}

function describeScopes(keys: string[]): string {
  const shown = keys.slice(0, 10).map((k) => {
    const [scope, org, env] = k.split('|')
    return env ? `${scope} [org ${org} env ${env}]` : org ? `${scope} [org ${org}]` : scope
  })
  return shown.join(', ') + (keys.length > 10 ? `, +${keys.length - 10} more` : '')
}

// Permission scopes (org/env grants) compared in target-id space: source
// entries are translated with the same mapping Sync uses, so a failed or
// partial scopes PATCH surfaces as drift. UNASSIGNABLE_SCOPES are excluded.
// No ';' in the detail — parseFieldNames splits fields on it.
function diffPermissionScopes(
  sourceRaw: Record<string, unknown>,
  targetRaw: Record<string, unknown>,
  orgIdMapping: Map<string, string>,
  envIdMapping: Map<string, string>
): FieldDiff | null {
  const { mapped, unmapped } = mapPermissionScopes(sourceRaw, orgIdMapping, envIdMapping)
  const sourceKeys = new Set(mapped.map(scopeKey))
  const targetKeys = new Set(
    permissionScopeEntries(targetRaw)
      .filter((e) => !UNASSIGNABLE_SCOPES.has(e.scope) && !TARGET_UNAVAILABLE_SCOPES.has(e.scope))
      .map(scopeKey)
  )
  const missing = [...sourceKeys].filter((k) => !targetKeys.has(k))
  const extra = [...targetKeys].filter((k) => !sourceKeys.has(k))
  return setDiff('permissionScopes', sourceKeys.size, missing, unmapped.map((e) => e.context_params ?? {}), extra, describeScopes)
}

// Role grant keys (target ids) by name, per place: "Root › BG / Env: Design Center Creator, Design Center Viewer".
// No ';': parseFieldNames splits fields on it.
function roleDescriber(target: OrgStructure): (keys: string[]) => string {
  return (keys) => {
    const byPlace = new Map<string, string[]>()
    for (const k of keys) {
      const [roleId, org, envId] = k.split('|')
      const place = placeName(target, { org, envId: envId || undefined })
      byPlace.set(place, [...(byPlace.get(place) ?? []), roleNameOf(roleId)])
    }
    const parts = [...byPlace]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([place, names]) => `${place}: ${names.sort((a, b) => a.localeCompare(b)).join(', ')}`)
    const shown = parts.slice(0, 10).join(' · ') + (parts.length > 10 ? ` · +${parts.length - 10} more places` : '')
    return shown.replace(/;/g, ',')
  }
}

// Team role grants compared in target-id space, same approach as
// diffPermissionScopes — a team created without its roles surfaces as drift.
function diffTeamRoles(
  sourceRaw: Record<string, unknown>,
  targetRaw: Record<string, unknown>,
  orgIdMapping: Map<string, string>,
  envIdMapping: Map<string, string>,
  target: OrgStructure
): FieldDiff | null {
  const { mapped, unmapped } = mapTeamRoles(sourceRaw, orgIdMapping, envIdMapping)
  const sourceKeys = new Set(mapped.map(teamRoleKey))
  const targetKeys = new Set(teamRoleEntries(targetRaw).map(teamRoleKey))
  const missing = [...sourceKeys].filter((k) => !targetKeys.has(k))
  const extra = [...targetKeys].filter((k) => !sourceKeys.has(k))
  return setDiff('roles', sourceKeys.size, missing, unmapped.map((e) => e.context_params), extra, roleDescriber(target))
}

function mergeDiffs(a: FieldDiff | null, b: FieldDiff | null): FieldDiff | null {
  if (!a) return b
  if (!b) return a
  return {
    fields: [...a.fields, ...b.fields],
    detail: [a.detail, b.detail].filter(Boolean).join('; '),
    entries: [...a.entries, ...b.entries]
  }
}

async function reconcileConnectedAppsCategory(phase: string): Promise<CategoryRollup> {
  const category: PhaseCategoryKey = 'connected_apps'
  const sourceSession = requireSession('source')
  const targetSession = requireSession('target')

  const [sourceApps, targetApps] = await Promise.all([
    fetchInventory({ label: 'source', category }),
    fetchInventory({ label: 'target', category })
  ])

  for (const app of sourceApps.items) {
    await upsertConnectedApp(
      buildRow<ConnectedAppRow>(category, CONNECTED_APP_FIELD_KEYS, app.raw, {
        clientId: app.id,
        orgId: String(app.raw.org_id ?? sourceSession.orgId)
      })
    )
  }
  for (const app of targetApps.items) {
    await upsertTargetConnectedApp(
      buildRow<TargetConnectedAppRow>(category, TARGET_CONNECTED_APP_FIELD_KEYS, app.raw, {
        targetOrgId: targetSession.orgId,
        clientId: app.id,
        orgId: String(app.raw.org_id ?? targetSession.orgId)
      })
    )
  }

  const [{ orgIdMapping }, envIdMapping] = await Promise.all([bgMap(), envMap()])

  const targetByName = new Map(targetApps.items.map((a) => [a.name.toLowerCase(), a]))
  let matched = 0
  let pending = 0
  let differs = 0

  for (const app of sourceApps.items) {
    const matchKey = app.name.toLowerCase()
    const targetItem = targetByName.get(matchKey)

    if (!targetItem) {
      await writeMapping(phase, category, sourceSession.orgId, targetSession.orgId, app, undefined, matchKey, 'pending')
      pending++
      continue
    }

    const diff = mergeDiffs(
      diffFields(category, app.raw, targetItem.raw),
      diffPermissionScopes(app.raw, targetItem.raw, orgIdMapping, envIdMapping)
    )
    const resolved = await resolveFieldStatus(sourceSession.orgId, targetSession.orgId, category, app.id, diff)
    await writeMapping(
      phase,
      category,
      sourceSession.orgId,
      targetSession.orgId,
      app,
      targetItem,
      matchKey,
      resolved.status,
      resolved.detail,
      resolved.acknowledgedAt,
      resolved.diff
    )
    if (resolved.status === 'differs') differs++
    else matched++
  }

  return { sourceCount: sourceApps.items.length, targetCount: targetApps.items.length, matched, pending, differs }
}

async function reconcileTrustedDomainsCategory(phase: string): Promise<CategoryRollup> {
  const category: PhaseCategoryKey = 'trusted_domains'
  const sourceSession = requireSession('source')
  const targetSession = requireSession('target')

  const [sourceDomains, targetDomains] = await Promise.all([
    fetchInventory({ label: 'source', category }),
    fetchInventory({ label: 'target', category })
  ])

  for (const domain of sourceDomains.items) {
    await upsertTrustedDomain(
      buildRow<TrustedDomainRow>(category, TRUSTED_DOMAIN_FIELD_KEYS, domain.raw, {
        id: domain.id,
        orgId: sourceSession.orgId
      })
    )
  }
  for (const domain of targetDomains.items) {
    await upsertTargetTrustedDomain(
      buildRow<TargetTrustedDomainRow>(category, TARGET_TRUSTED_DOMAIN_FIELD_KEYS, domain.raw, {
        targetOrgId: targetSession.orgId,
        id: domain.id,
        orgId: targetSession.orgId
      })
    )
  }

  const targetByName = new Map(targetDomains.items.map((d) => [d.name.toLowerCase(), d]))
  let matched = 0
  let pending = 0
  let differs = 0

  for (const domain of sourceDomains.items) {
    const matchKey = domain.name.toLowerCase()
    const targetItem = targetByName.get(matchKey)

    if (!targetItem) {
      await writeMapping(phase, category, sourceSession.orgId, targetSession.orgId, domain, undefined, matchKey, 'pending')
      pending++
      continue
    }

    const diff = diffFields(category, domain.raw, targetItem.raw)
    const resolved = await resolveFieldStatus(sourceSession.orgId, targetSession.orgId, category, domain.id, diff)
    await writeMapping(
      phase,
      category,
      sourceSession.orgId,
      targetSession.orgId,
      domain,
      targetItem,
      matchKey,
      resolved.status,
      resolved.detail,
      resolved.acknowledgedAt,
      resolved.diff
    )
    if (resolved.status === 'differs') differs++
    else matched++
  }

  return { sourceCount: sourceDomains.items.length, targetCount: targetDomains.items.length, matched, pending, differs }
}

// Role group roles compared in target-id space (custom groups only — built-ins
// are platform-managed and Sync never re-permissions them).
function diffRoleGroupRoles(
  sourceRaw: Record<string, unknown>,
  targetRaw: Record<string, unknown>,
  orgIdMapping: Map<string, string>,
  envIdMapping: Map<string, string>,
  target: OrgStructure
): FieldDiff | null {
  if (isBuiltInRoleGroup(sourceRaw)) return null
  const { mapped, unmapped } = mapRoleEntries(roleGroupRoleEntries(sourceRaw), orgIdMapping, envIdMapping)
  const sourceKeys = new Set(mapped.map(teamRoleKey))
  const targetKeys = new Set(roleGroupRoleEntries(targetRaw).map(teamRoleKey))
  const missing = [...sourceKeys].filter((k) => !targetKeys.has(k))
  const extra = [...targetKeys].filter((k) => !sourceKeys.has(k))
  return setDiff('roles', sourceKeys.size, missing, unmapped.map((e) => e.context_params), extra, roleDescriber(target))
}

// Role groups are per business group: each source group is matched to the
// target group with the same name in the mapped target BG. A built-in group
// missing from the target BG can't be created → skipped_unsupported.
async function reconcileRoleGroupsCategory(phase: string, scope: ReconcileScope): Promise<CategoryRollup> {
  const category: PhaseCategoryKey = 'role_groups'
  const sourceSession = requireSession('source')
  const targetSession = requireSession('target')

  const [{ orgIdMapping }, envIdMapping, targetStructure] = await Promise.all([bgMap(), envMap(), structure('target'), ensureRoleNames()])
  // The scope's groups, and the target groups they pair with.
  const targetScope = scope && new Set([...scope].flatMap((id) => orgIdMapping.get(id) ?? []))
  const [sourceGroups, targetGroups] = await Promise.all([
    fetchInventory({ label: 'source', category, orgIds: scope }),
    fetchInventory({ label: 'target', category, orgIds: targetScope })
  ])

  for (const group of sourceGroups.items) {
    await upsertRoleGroup(
      buildRow<RoleGroupRow>(category, ROLE_GROUP_FIELD_KEYS, group.raw, {
        roleGroupId: group.id,
        orgId: String(group.raw.org_id ?? sourceSession.orgId)
      })
    )
  }
  for (const group of targetGroups.items) {
    await upsertTargetRoleGroup(
      buildRow<TargetRoleGroupRow>(category, TARGET_ROLE_GROUP_FIELD_KEYS, group.raw, {
        targetOrgId: targetSession.orgId,
        roleGroupId: group.id,
        orgId: String(group.raw.org_id ?? targetSession.orgId)
      })
    )
  }

  const targetByKey = new Map(
    targetGroups.items.map((g) => [roleGroupMatchKey(String(g.raw.org_id ?? ''), g.name), g])
  )

  let matched = 0
  let pending = 0
  let differs = 0

  for (const group of sourceGroups.items) {
    const matchKey = `${String(group.raw.orgName ?? group.raw.org_id ?? '').toLowerCase()}/${group.name.toLowerCase()}`
    const targetOrgId = orgIdMapping.get(String(group.raw.org_id ?? ''))
    const targetItem = targetOrgId ? targetByKey.get(roleGroupMatchKey(targetOrgId, group.name)) : undefined

    if (!targetItem) {
      if (targetOrgId && isBuiltInRoleGroup(group.raw)) {
        await writeMapping(phase, category, sourceSession.orgId, targetSession.orgId, group, undefined, matchKey, 'skipped_unsupported', 'built-in role group not provisioned in target business group')
        continue
      }
      await writeMapping(phase, category, sourceSession.orgId, targetSession.orgId, group, undefined, matchKey, 'pending')
      pending++
      continue
    }

    // Members are compared on each user's row (P6: the Users step adds them).
    const diff = mergeDiffs(
      diffFields(category, group.raw, targetItem.raw),
      diffRoleGroupRoles(group.raw, targetItem.raw, orgIdMapping, envIdMapping, targetStructure)
    )
    const resolved = await resolveFieldStatus(sourceSession.orgId, targetSession.orgId, category, group.id, diff)
    await writeMapping(
      phase,
      category,
      sourceSession.orgId,
      targetSession.orgId,
      group,
      targetItem,
      matchKey,
      resolved.status,
      resolved.detail,
      resolved.acknowledgedAt,
      resolved.diff
    )
    if (resolved.status === 'differs') differs++
    else matched++
  }

  return { sourceCount: sourceGroups.items.length, targetCount: targetGroups.items.length, matched, pending, differs }
}

// ---------------------------------------------------------------------------
// Rollups
// ---------------------------------------------------------------------------

// Recomputes migration_phase_status for `phase` from whatever
// migration_category_status rows currently exist for its categories.
// Unsupported categories (no CONFIRMATION_FIELDS entry, e.g.
// role_groups) never carry pending/differs counts, so
// they never block phase-reconciled — per the plan's open item, they're
// treated as manual/informational rather than gating.
async function rollupPhase(phase: string, sourceOrgId: string, targetOrgId: string): Promise<void> {
  const categories = phaseCategories(phase)
  const categoryStatuses = await getMigrationCategoryStatuses(sourceOrgId, targetOrgId)
  const byCategory = new Map(
    categoryStatuses.filter((c) => c.phase === phase).map((c) => [c.category, c])
  )

  let reconciled = categories.length > 0
  for (const category of categories) {
    const status = byCategory.get(category)
    if (!status || (status.pendingCount ?? 0) > 0 || (status.differsCount ?? 0) > 0) {
      reconciled = false
    }
  }

  const existingPhases = await getMigrationPhaseStatuses(sourceOrgId, targetOrgId)
  const existing = existingPhases.find((p) => p.phase === phase)
  const status = reconciled ? 'reconciled' : 'in_progress'

  await upsertMigrationPhaseStatus({
    sourceOrgId,
    targetOrgId,
    phase,
    status,
    startedAt: existing?.startedAt ?? new Date(),
    completedAt: status === 'reconciled' ? new Date() : null,
    lastReconciledAt: new Date()
  })
}

// ---------------------------------------------------------------------------
// Public engine API
// ---------------------------------------------------------------------------

export interface ReconcileCategoryResult {
  phase: string
  category: PhaseCategoryKey
  status: string
  sourceCount: number
  targetCount: number
  matchedCount: number
  pendingCount: number
  failedCount: number
  differsCount: number
  warnings: string[]
}

export async function reconcileCategory(
  phase: string,
  category: PhaseCategoryKey,
  scope?: ReconcileScope
): Promise<ReconcileCategoryResult> {
  const sourceSession = requireSession('source')
  const targetSession = requireSession('target')

  const syncRunId = await insertSyncRun({
    objectType: `reconcile:${category}`,
    orgRole: 'source',
    organizationId: sourceSession.orgId,
    status: 'running',
    startedAt: new Date()
  })

  let rollup: CategoryRollup
  try {
    switch (category) {
      case 'business_groups':
        rollup = await reconcileBusinessGroupsCategory(phase, scope)
        break
      case 'environments':
        rollup = await reconcileEnvironmentsCategory(phase, scope)
        break
      case 'teams':
        rollup = await reconcileTeamsCategory(phase)
        break
      case 'users':
        rollup = await reconcileUsersCategory(phase)
        break
      case 'connected_apps':
        rollup = await reconcileConnectedAppsCategory(phase)
        break
      case 'role_groups':
        rollup = await reconcileRoleGroupsCategory(phase, scope)
        break
      case 'trusted_domains':
        rollup = await reconcileTrustedDomainsCategory(phase)
        break
      default:
        throw new Error(`Unknown reconcile category: ${category as string}`)
    }
  } catch (err) {
    await completeSyncRun(syncRunId, 'failed', 0, new Date(), (err as Error).message)
    throw err
  }

  // Discover shows a 'partial' run's lines as sync warnings until the category's next sync (unitWarnings).
  const warnings = rollup.warnings ?? []
  await completeSyncRun(syncRunId, warnings.length ? 'partial' : 'completed', rollup.sourceCount, new Date(), warnings.join('\n') || null)

  const status = rollup.pending + rollup.differs === 0 ? 'reconciled' : 'in_progress'
  await upsertMigrationCategoryStatus({
    sourceOrgId: sourceSession.orgId,
    targetOrgId: targetSession.orgId,
    phase,
    category,
    status,
    sourceCount: rollup.sourceCount,
    targetCount: rollup.targetCount,
    matchedCount: rollup.matched,
    createdCount: 0,
    failedCount: 0,
    pendingCount: rollup.pending,
    differsCount: rollup.differs,
    lastSyncRunId: syncRunId,
    lastReconciledAt: new Date()
  })

  await rollupPhase(phase, sourceSession.orgId, targetSession.orgId)

  return {
    phase,
    category,
    status,
    sourceCount: rollup.sourceCount,
    targetCount: rollup.targetCount,
    matchedCount: rollup.matched,
    pendingCount: rollup.pending,
    failedCount: 0,
    differsCount: rollup.differs,
    warnings
  }
}

// One run per phase and scope at a time: a second request (auto-sync on
// reopen, a click) joins the running one instead of fetching both orgs again.
const runningPhases = new Map<string, Promise<ReconcileCategoryResult[]>>()

export function reconcilePhase(phase: string, scope?: ReconcileScope): Promise<ReconcileCategoryResult[]> {
  const key = scope ? `${phase}|${[...scope].sort().join(',')}` : phase
  const running = runningPhases.get(key)
  if (running) return running
  const run = reconcilePhaseOnce(phase, scope).finally(() => runningPhases.delete(key))
  runningPhases.set(key, run)
  return run
}

// Reconciles every category in the phase sequentially (not parallel —
// avoids hammering the Anypoint API, same rationale as replicate.ts's
// per-business-group sequential loop).
async function reconcilePhaseOnce(phase: string, scope: ReconcileScope): Promise<ReconcileCategoryResult[]> {
  const results: ReconcileCategoryResult[] = []
  for (const category of phaseCategories(phase)) {
    results.push(await reconcileCategory(phase, category, scope))
  }
  return results
}

export interface MigrationStateCategory {
  category: string
  status: string
  sourceCount: number
  targetCount: number
  matchedCount: number
  pendingCount: number
  failedCount: number
  differsCount: number
  lastReconciledAt?: Date | string | null
}

export interface MigrationStatePhase {
  phase: string
  status: string
  startedAt?: Date | string | null
  completedAt?: Date | string | null
  lastReconciledAt?: Date | string | null
  categories: MigrationStateCategory[]
}

// Dashboard read model (consumed for real starting RP-4) — one entry per
// registered phase (incl. inactive ones, with empty categories/no status row
// yet), each carrying its persisted category breakdown.
export async function getMigrationState(
  sourceOrgId: string,
  targetOrgId: string
): Promise<MigrationStatePhase[]> {
  const [phaseRows, categoryRows] = await Promise.all([
    getMigrationPhaseStatuses(sourceOrgId, targetOrgId),
    getMigrationCategoryStatuses(sourceOrgId, targetOrgId)
  ])

  return PHASES.map((phaseDef) => {
    const phaseRow = phaseRows.find((p) => p.phase === phaseDef.key)
    // Only registered categories — rows left over from a removed category
    // (e.g. identity_providers) are ignored.
    const categories: MigrationStateCategory[] = categoryRows
      .filter((c) => c.phase === phaseDef.key && (phaseDef.categories as string[]).includes(c.category))
      .map((c: MigrationCategoryStatusRow) => ({
        category: c.category,
        status: c.status,
        sourceCount: c.sourceCount ?? 0,
        targetCount: c.targetCount ?? 0,
        matchedCount: c.matchedCount ?? 0,
        pendingCount: c.pendingCount ?? 0,
        failedCount: c.failedCount ?? 0,
        differsCount: c.differsCount ?? 0,
        lastReconciledAt: c.lastReconciledAt ?? null
      }))

    return {
      phase: phaseDef.key,
      status: phaseRow?.status ?? 'not_started',
      startedAt: phaseRow?.startedAt ?? null,
      completedAt: phaseRow?.completedAt ?? null,
      lastReconciledAt: phaseRow?.lastReconciledAt ?? null,
      categories
    }
  })
}

// User-triggered only (the Ignore button on a `differs` row) — flips the one
// mapping row then recomputes just its category's rollup (+ the owning
// phase's rollup), scoped to that (sourceOrgId, targetOrgId, category).
const MAX_ACK_REASON = 1000

// `reason` is optional free text from the drawer (W-4c).
export async function acknowledgeDifference(mappingId: number, reason?: unknown): Promise<void> {
  if (!Number.isInteger(mappingId) || mappingId <= 0) throw new Error('Invalid mapping id')
  if (reason !== undefined && reason !== null && typeof reason !== 'string') throw new Error('Invalid reason')
  const text = typeof reason === 'string' ? reason.trim() : ''
  if (text.length > MAX_ACK_REASON) throw new Error(`Reason is longer than ${MAX_ACK_REASON} characters`)
  await acknowledgeObjectMigrationMapping(mappingId, text || null, currentActor())

  const mapping = await getObjectMigrationMappingById(mappingId)
  if (!mapping) return
  const { sourceOrgId, targetOrgId, phase, category } = mapping
  if (isWorkspaceModule(phase)) {
    const n = await resolveFollowUpsByAcknowledge({
      sourceOrgId,
      targetOrgId,
      module: phase,
      category,
      objectId: mapping.sourceObjectId,
      actor: currentActor() ?? 'Discover',
      reason: text || null
    })
    if (n > 0) logInfo(`Acknowledged ${mapping.sourceObjectName ?? mapping.sourceObjectId}: resolved ${n} open follow-up(s)`)
  }

  const rows = await getObjectMigrationMappingsForCategory(sourceOrgId, targetOrgId, category)
  let matched = 0
  let pending = 0
  let differs = 0
  for (const row of rows) {
    switch (row.reconcileStatus) {
      case 'exists':
      case 'created':
      case 'invited':
      case 'differs_acknowledged':
        matched++
        break
      case 'pending':
        pending++
        break
      case 'differs':
      case 'ambiguous':
      case 'conflict':
      case 'idp_mismatch':
      case 'idp_not_linked':
        differs++
        break
      default:
        break
    }
  }

  const existingCategoryStatuses = await getMigrationCategoryStatuses(sourceOrgId, targetOrgId)
  const existing = existingCategoryStatuses.find((c) => c.phase === phase && c.category === category)
  const status = pending + differs === 0 ? 'reconciled' : 'in_progress'

  await upsertMigrationCategoryStatus({
    sourceOrgId,
    targetOrgId,
    phase,
    category,
    status,
    sourceCount: existing?.sourceCount ?? rows.length,
    targetCount: existing?.targetCount ?? 0,
    matchedCount: matched,
    createdCount: existing?.createdCount ?? 0,
    failedCount: existing?.failedCount ?? 0,
    pendingCount: pending,
    differsCount: differs,
    lastSyncRunId: existing?.lastSyncRunId ?? null,
    lastReconciledAt: new Date()
  })

  await rollupPhase(phase, sourceOrgId, targetOrgId)
}

// Re-exported for IPC handler argument typing convenience.
export type { InventoryCategoryKey }
