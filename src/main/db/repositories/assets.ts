/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { query, type Param, type Row } from '../db'
import { isoOrNull } from './sqlTime'
import { parseJson } from './jsonParam'
import { phaseCategories } from '../../../shared/phases'
import type {
  AssetDetail,
  AssetFacets,
  FieldDiff,
  AssetFilters,
  AssetRow,
  AssetSort,
  AssetStatus,
  ConsolidatedRow,
  UserMatchInfo,
  WaveScopeEntry,
  WorkspaceModule
} from '../../../shared/workspaceTypes'

// The asset table's reads (MIGRATION_WORKSPACE_PLAN.md §4, W-4): the source
// side of the catalog, with each object's mapping status and whether it is
// selected in the wave. Search, filters, sort and paging all run in SQL.
// Access Management reads v_catalog (its rows live in the AM tables); the other
// modules read catalog_objects directly. A query joins the mapping, selection,
// BG and env only when its filter, sort or columns need them, and a page is
// sorted and cut before its joins (SQLITE_MIGRATION_PLAN.md §7.1).

export interface AssetContext {
  waveId: number
  module: WorkspaceModule
  sourceOrgId: string
  targetOrgId: string
  // The source root BG (from the catalog), home of org-level objects.
  rootId: string
  scope: WaveScopeEntry[]
}

type Clause = { sql: string; params: Param[] }
type FacetKey = 'statuses' | 'categories' | 'bgs'
type Join = 'm' | 's' | 'bg' | 'en' | 'f'
type Where = Clause & { joins: Join[] }

// The status from the last sync alone (open follow-ups not counted); m = the mapping row.
export const STATUS_SQL = `CASE
  WHEN m.reconcile_status IS NULL OR m.reconcile_status = 'pending' THEN 'not_migrated'
  WHEN m.reconcile_status IN ('differs', 'ambiguous', 'conflict', 'idp_mismatch', 'idp_not_linked') THEN 'differs'
  WHEN m.reconcile_status IN ('exists', 'created', 'invited', 'differs_acknowledged') THEN 'migrated'
  WHEN m.reconcile_status = 'failed' THEN 'failed'
  ELSE 'skipped' END`

export const DIFF_COUNT_SQL = `(SELECT COUNT(*) FROM json_each(m.diff_json) d WHERE json_type(d.value, '$.same') = 'false')`
// A user's missing teams, role groups and direct roles (USER_ONBOARDING_PLAN.md P5: "Team x", "Role group y in …",
// "Role z in …"), the part of the differences Execute adds (P6).
const ACCESS_COUNT_SQL = `(SELECT COUNT(*) FROM json_each(m.diff_json) d WHERE json_type(d.value, '$.same') = 'false'
    AND (json_extract(d.value, '$.field') LIKE 'Team %' OR json_extract(d.value, '$.field') LIKE 'Role %'))`

// What Discover shows (F12): a migrated row with open follow-ups (f) differs until they're resolved.
const SHOWN_STATUS_SQL = `CASE WHEN COALESCE(f.n, 0) > 0 AND (${STATUS_SQL}) = 'migrated' THEN 'differs' ELSE ${STATUS_SQL} END`

const SORT_SQL: Record<AssetSort, string[]> = {
  name: ['v.name'],
  category: ['v.category', 'v.name'],
  bg: ['bg.name', 'v.name'],
  status: [SHOWN_STATUS_SQL, 'v.name'],
  updated: ['m.last_reconciled_at', 'v.name']
}

const SORT_JOINS: Record<AssetSort, Join[]> = { name: [], category: [], bg: ['bg'], status: ['m', 'f'], updated: ['m'] }

const SUPPORTED = new Set<string>(['access_management', 'exchange', 'api_manager', 'anypoint_mq', 'runtime_manager', 'network_configurations'])

const ALL_JOINS: Join[] = ['m', 's', 'bg', 'en', 'f']

function source(ctx: AssetContext): string {
  if (!SUPPORTED.has(ctx.module)) throw new Error(`The asset table doesn't support ${ctx.module} yet`)
  return ctx.module === 'access_management' ? 'v_catalog v' : 'catalog_objects v'
}

// The LEFT JOINs asked for, always in the same order.
function joins(ctx: AssetContext, wanted: Join[]): Clause {
  const sql: string[] = []
  const params: Param[] = []
  if (wanted.includes('m')) {
    sql.push(`LEFT JOIN object_migration_mapping m
        ON m.source_org_id = ? AND m.target_org_id = ? AND m.category = v.category AND m.source_object_id = v.object_id`)
    params.push(ctx.sourceOrgId, ctx.targetOrgId)
  }
  if (wanted.includes('s')) {
    sql.push(`LEFT JOIN migration_selection s
        ON s.wave_id = ? AND s.module = ? AND s.category = v.category AND s.source_object_id = v.object_id`)
    params.push(ctx.waveId, ctx.module)
  }
  if (wanted.includes('bg')) sql.push('LEFT JOIN business_groups bg ON bg.id = v.bg_id')
  if (wanted.includes('en')) sql.push('LEFT JOIN environments en ON en.id = v.env_id')
  // Open follow-ups per Discover row, in every wave of the org pair.
  if (wanted.includes('f')) {
    sql.push(`LEFT JOIN (SELECT fu.discover_category AS category, fu.discover_object_id AS object_id, COUNT(*) AS n
          FROM migration_follow_up fu JOIN migration_wave fw ON fw.id = fu.wave_id
         WHERE fw.source_org_id = ? AND fw.target_org_id = ? AND fu.module = ? AND fu.resolved_at IS NULL
           AND fu.discover_object_id IS NOT NULL
         GROUP BY fu.discover_category, fu.discover_object_id) f
        ON f.category = v.category AND f.object_id = v.object_id`)
    params.push(ctx.sourceOrgId, ctx.targetOrgId, ctx.module)
  }
  return { sql: sql.join('\n      '), params }
}

// FROM the module's rows with the joins `w` and `extra` need.
function from(ctx: AssetContext, w: Where, extra: Join[] = []): Clause {
  const j = joins(ctx, [...w.joins, ...extra])
  return { sql: `FROM ${source(ctx)} ${j.sql}`, params: j.params }
}

// Environments are in scope through their BG (whole) or by id; everything
// else through its BG, whether the whole BG or some of its envs are picked.
// Org-level objects sit on the root BG (Access Management only). API
// Manager, Anypoint MQ and Runtime Manager objects live in an environment, so they follow the
// env scope; API Manager's client apps are org-level and always shown.
function scopeClause(ctx: AssetContext, includeOrgLevel: boolean): Clause {
  const whole = ctx.scope.filter((e) => !e.envId).map((e) => e.bgId)
  const envIds = ctx.scope.filter((e) => e.envId).map((e) => e.envId as string)
  const anyBg = [...new Set(ctx.scope.map((e) => e.bgId))]
  if (ctx.module === 'api_manager') {
    return {
      sql: "((v.env_id IS NOT NULL AND (v.bg_id IN (?) OR v.env_id IN (?))) OR v.category = 'client_apps')",
      params: [whole, envIds]
    }
  }
  if (ctx.module === 'anypoint_mq' || ctx.module === 'runtime_manager') {
    return { sql: '(v.env_id IS NOT NULL AND (v.bg_id IN (?) OR v.env_id IN (?)))', params: [whole, envIds] }
  }
  const parts = [
    "(v.category = 'environments' AND (v.bg_id IN (?) OR v.env_id IN (?)))",
    "(v.category <> 'environments' AND v.bg_id IN (?))"
  ]
  const params: Param[] = [whole, envIds, anyBg]
  if (includeOrgLevel && ctx.module === 'access_management') {
    parts.push("(v.bg_id = ? AND v.category NOT IN ('business_groups', 'environments'))")
    params.push(ctx.rootId)
  }
  return { sql: `(${parts.join(' OR ')})`, params }
}

function escapeLike(s: string): string {
  return s.replace(/[\\%_]/g, (c) => `\\${c}`)
}

// The WHERE for a query, and the joins it reads; `omit` leaves out one facet's own filter.
function where(ctx: AssetContext, filters: AssetFilters, omit?: FacetKey): Where {
  const parts = ['v.org_role = ?', 'v.org_id = ?', 'v.module = ?']
  const params: Param[] = ['source', ctx.rootId, ctx.module]
  const needs: Join[] = []
  const scope = scopeClause(ctx, filters.includeOrgLevel === true)
  parts.push(scope.sql)
  params.push(...scope.params)
  if (filters.statuses?.length && omit !== 'statuses') {
    parts.push(`${SHOWN_STATUS_SQL} IN (?)`)
    params.push(filters.statuses)
    needs.push('m', 'f')
  }
  if (filters.categories?.length && omit !== 'categories') {
    parts.push('v.category IN (?)')
    params.push(filters.categories)
  }
  if (filters.bgIds?.length && omit !== 'bgs') {
    parts.push('v.bg_id IN (?)')
    params.push(filters.bgIds)
  }
  if (filters.search) {
    const like = `%${escapeLike(filters.search.toLowerCase())}%`
    parts.push("(lower(v.name) LIKE ? ESCAPE '\\' OR v.natural_key LIKE ? ESCAPE '\\' OR v.object_id = ?)")
    params.push(like, like, filters.search)
  }
  if (filters.selectedOnly) {
    parts.push('s.source_object_id IS NOT NULL')
    needs.push('s')
  }
  // Network Configurations: with any VPC selected, the other sections keep only that VPC's objects.
  if (filters.forSelectedVpcs && ctx.module === 'network_configurations') {
    const picked = `FROM migration_selection sv JOIN catalog_objects vv
        ON vv.org_role = v.org_role AND vv.org_id = v.org_id AND vv.module = v.module
       AND vv.category = 'network_isolation' AND vv.object_id = sv.source_object_id
      WHERE sv.wave_id = ? AND sv.module = ? AND sv.category = 'network_isolation'`
    parts.push(`(v.category = 'network_isolation' OR NOT EXISTS (SELECT 1 ${picked})
      OR EXISTS (SELECT 1 ${picked} AND vv.bg_id = v.bg_id AND vv.summary_json ->> '$.vpc' = v.summary_json ->> '$.vpc'))`)
    params.push(ctx.waveId, ctx.module, ctx.waveId, ctx.module)
  }
  // Runtime Manager hides stopped apps unless asked (W-7b1).
  if (ctx.module === 'runtime_manager' && !filters.showStopped) {
    parts.push("COALESCE(v.summary_json ->> '$.running', 'yes') <> 'no'")
  }
  return { sql: `WHERE ${parts.join(' AND ')}`, params, joins: needs }
}

function json(v: unknown): Record<string, unknown> | null {
  if (v == null) return null
  if (typeof v === 'string') {
    try {
      return JSON.parse(v) as Record<string, unknown>
    } catch {
      return null
    }
  }
  return v as Record<string, unknown>
}

// Exchange and API Manager rows whose business group or environment isn't in
// the target yet: Discover can't tick them (Plan still checks live).
export interface NoTarget {
  bgIds: string[]
  envIds: string[]
}

// Matches the NoTarget rows; undefined when there are none.
function noTargetClause(b: NoTarget | undefined): Clause | undefined {
  const parts: string[] = []
  const params: Param[] = []
  if (b?.bgIds.length) {
    parts.push('v.bg_id IN (?)')
    params.push(b.bgIds)
  }
  if (b?.envIds.length) {
    // IS NOT NULL keeps a NULL out of NOT (...): org-level rows have no env.
    parts.push('(v.env_id IS NOT NULL AND v.env_id IN (?))')
    params.push(b.envIds)
  }
  return parts.length ? { sql: `(${parts.join(' OR ')})`, params } : undefined
}

function andClause(w: Where, c: Clause, negate = false): Where {
  return { ...w, sql: `${w.sql} AND ${negate ? 'NOT ' : ''}${c.sql}`, params: [...w.params, ...c.params] }
}

// How many rows the filters match that can't be ticked.
export async function countNoTarget(ctx: AssetContext, filters: AssetFilters, b: NoTarget | undefined): Promise<number> {
  const c = noTargetClause(b)
  return c ? count(ctx, andClause(where(ctx, filters), c)) : 0
}

// The business group and environment of some rows of one category.
export async function rowPlaces(
  ctx: AssetContext,
  category: string,
  objectIds: string[]
): Promise<{ objectId: string; name: string; bgId: string; envId: string | null }[]> {
  if (objectIds.length === 0) return []
  const [rows] = await query<Row[]>(
    `SELECT v.object_id, v.name, v.bg_id, v.env_id FROM ${source(ctx)}
      WHERE v.org_role = 'source' AND v.org_id = ? AND v.module = ? AND v.category = ? AND v.object_id IN (?)`,
    [ctx.rootId, ctx.module, category, objectIds]
  )
  return rows.map((r) => ({
    objectId: String(r.object_id),
    name: String(r.name ?? r.object_id),
    bgId: String(r.bg_id),
    envId: r.env_id == null ? null : String(r.env_id)
  }))
}

async function count(ctx: AssetContext, w: Where): Promise<number> {
  const f = from(ctx, w)
  const [rows] = await query<Row[]>(`SELECT COUNT(*) AS n ${f.sql} ${w.sql}`, [...f.params, ...w.params])
  return Number(rows[0]?.n ?? 0)
}

export async function queryAssets(
  ctx: AssetContext,
  args: { filters: AssetFilters; sort: AssetSort; desc: boolean; page: number; pageSize: number }
): Promise<{ rows: AssetRow[]; total: number }> {
  const w = where(ctx, args.filters)
  const dir = args.desc ? 'DESC' : 'ASC'
  const order = `ORDER BY ${SORT_SQL[args.sort].map((col) => `${col} ${dir}`).join(', ')}, v.category, v.object_id`
  // The page's rows first (with only the joins its filter and sort read), then
  // every join for its columns. The joins match at most one row each.
  const inner = from(ctx, w, SORT_JOINS[args.sort])
  const outer = joins(ctx, ALL_JOINS)
  const [total, [rows]] = await Promise.all([
    count(ctx, w),
    query<Row[]>(
      `SELECT v.category, v.object_id, v.name, v.bg_id, bg.name AS bg_name, v.env_id, en.name AS env_name,
              ${SHOWN_STATUS_SQL} AS status, m.reconcile_status, ${DIFF_COUNT_SQL} AS diff_count, COALESCE(f.n, 0) AS follow_ups,
              m.target_object_id, m.target_object_name, m.last_reconciled_at, m.updated_by,
              s.source_object_id IS NOT NULL AS selected, v.summary_json, m.match_json
         FROM (SELECT v.* ${inner.sql} ${w.sql} ${order} LIMIT ? OFFSET ?) v
         ${outer.sql}
         ${order}`,
      [...inner.params, ...w.params, args.pageSize, (args.page - 1) * args.pageSize, ...outer.params]
    )
  ])
  return {
    total,
    rows: rows.map((r) => ({
      category: String(r.category),
      objectId: String(r.object_id),
      name: String(r.name ?? r.object_id),
      bgId: String(r.bg_id),
      bgName: r.bg_name == null ? null : String(r.bg_name),
      envId: r.env_id == null ? null : String(r.env_id),
      envName: r.env_name == null ? null : String(r.env_name),
      status: r.status as AssetStatus,
      reconcileStatus: r.reconcile_status == null ? null : String(r.reconcile_status),
      diffCount: r.diff_count == null ? null : Number(r.diff_count),
      targetObjectId: r.target_object_id == null ? null : String(r.target_object_id),
      targetObjectName: r.target_object_name == null ? null : String(r.target_object_name),
      updatedAt: isoOrNull(r.last_reconciled_at),
      updatedBy: r.updated_by == null ? null : String(r.updated_by),
      selected: Number(r.selected) === 1,
      summary: withUserMatch(json(r.summary_json), r.match_json),
      noTarget: null,
      followUps: Number(r.follow_ups)
    }))
  }
}

// Users: the identity providers each side signs in with and the target user matched, from the last Users sync.
function withUserMatch(summary: Record<string, unknown> | null, matchJson: unknown): Record<string, unknown> | null {
  const match = parseJson<UserMatchInfo>(matchJson)
  if (!match) return summary
  const providers = (names: string[]): string => (names.length ? names.join(', ') : 'Anypoint password')
  return {
    ...summary,
    identity_provider: providers(match.sourceProviders),
    ...(match.target ? { target_username: match.target.username, target_identity_provider: providers(match.target.identityProviders) } : {})
  }
}

export async function assetFacets(ctx: AssetContext, filters: AssetFilters): Promise<AssetFacets> {
  const group = (omit: FacetKey, select: string, by: string, extra: Join[]): Promise<Row[]> => {
    const w = where(ctx, filters, omit)
    const f = from(ctx, w, extra)
    return query<Row[]>(`SELECT ${select}, COUNT(*) AS n ${f.sql} ${w.sql} GROUP BY ${by}`, [...f.params, ...w.params]).then(
      ([rows]) => rows
    )
  }
  const [statuses, categories, bgs] = await Promise.all([
    group('statuses', `${SHOWN_STATUS_SQL} AS k`, 'k', ['m', 'f']),
    group('categories', 'v.category AS k', 'v.category', []),
    group('bgs', 'v.bg_id AS k, bg.name AS bg_name', 'v.bg_id, bg.name', ['bg'])
  ])
  return {
    statuses: Object.fromEntries(statuses.map((r) => [String(r.k), Number(r.n)])),
    categories: Object.fromEntries(categories.map((r) => [String(r.k), Number(r.n)])),
    bgs: bgs
      .map((r) => ({ id: String(r.k), name: r.bg_name == null ? null : String(r.bg_name), count: Number(r.n) }))
      .sort((a, b) => (a.name ?? a.id).localeCompare(b.name ?? b.id))
  }
}

// The module's sync age: its least recently reconciled category. Modules
// that sync in units (Exchange: scope BGs; API Manager: scope envs and the
// client apps) pass them: the oldest unit, null while any isn't synced.
export async function assetsSyncedAt(ctx: AssetContext, units?: string[]): Promise<string | null> {
  if (units) {
    if (units.length === 0) return null
    const [rows] = await query<Row[]>(
      `SELECT COUNT(*) AS n, MIN(refreshed_at) AS oldest
         FROM catalog_refresh
        WHERE org_role = 'source' AND org_id = ? AND module = ? AND unit_key IN (?)`,
      [ctx.rootId, ctx.module, units]
    )
    return Number(rows[0]?.n ?? 0) < units.length ? null : isoOrNull(rows[0]?.oldest)
  }
  const categories = phaseCategories(ctx.module)
  const [rows] = await query<Row[]>(
    `SELECT COUNT(last_reconciled_at) AS n, MIN(last_reconciled_at) AS oldest
       FROM migration_category_status
      WHERE source_org_id = ? AND target_org_id = ? AND phase = ? AND category IN (?)`,
    [ctx.sourceOrgId, ctx.targetOrgId, ctx.module, categories]
  )
  return Number(rows[0]?.n ?? 0) < categories.length ? null : isoOrNull(rows[0]?.oldest)
}

// The units' warnings from their last sync ("BG / env: what wasn't read").
// Access Management (no units): the lines of each category's last sync run.
export async function unitWarnings(ctx: AssetContext, units: string[] | undefined, names: Map<string, string>): Promise<string[]> {
  if (!units) {
    const [rows] = await query<Row[]>(
      `SELECT r.error_message AS error
         FROM migration_category_status m JOIN sync_runs r ON r.id = m.last_sync_run_id
        WHERE m.source_org_id = ? AND m.target_org_id = ? AND m.phase = ? AND m.category IN (?)
          AND r.status = 'partial' AND r.error_message IS NOT NULL
        ORDER BY m.category`,
      [ctx.sourceOrgId, ctx.targetOrgId, ctx.module, phaseCategories(ctx.module)]
    )
    return rows.flatMap((r) => String(r.error).split('\n'))
  }
  if (units.length === 0) return []
  const [rows] = await query<Row[]>(
    `SELECT unit_key, error FROM catalog_refresh
      WHERE org_role = 'source' AND org_id = ? AND module = ? AND unit_key IN (?) AND status = 'partial' AND error IS NOT NULL
      ORDER BY unit_key`,
    [ctx.rootId, ctx.module, units]
  )
  return rows.map((r) => `${names.get(String(r.unit_key)) ?? String(r.unit_key)}: ${String(r.error)}`)
}

// The mapping read; the caller adds the object's follow-ups.
export async function assetDetail(
  ctx: AssetContext,
  category: string,
  objectId: string
): Promise<Omit<AssetDetail, 'followUps'>> {
  const [rows] = await query<Row[]>(
    `SELECT id, reconcile_status, detail, diff_json, acknowledged_at, ack_reason, target_object_id,
            target_object_name, last_reconciled_at, updated_by
       FROM object_migration_mapping
      WHERE source_org_id = ? AND target_org_id = ? AND category = ? AND source_object_id = ?`,
    [ctx.sourceOrgId, ctx.targetOrgId, category, objectId]
  )
  const r = rows[0]
  const str = (v: unknown): string | null => (v == null ? null : String(v))
  const diff = r ? json(r.diff_json) : null
  return {
    mappingId: r ? Number(r.id) : null,
    reconcileStatus: str(r?.reconcile_status),
    detail: str(r?.detail),
    diff: Array.isArray(diff) ? (diff as unknown as FieldDiff[]) : null,
    acknowledgedAt: isoOrNull(r?.acknowledged_at),
    ackReason: str(r?.ack_reason),
    targetObjectId: str(r?.target_object_id),
    targetObjectName: str(r?.target_object_name),
    lastReconciledAt: isoOrNull(r?.last_reconciled_at),
    updatedBy: str(r?.updated_by)
  }
}

// The consolidated report's rows (F55): every row in the wave's scope (org-level and stopped ones too), with its mapping.
export async function consolidatedAssets(
  ctx: AssetContext
): Promise<Omit<ConsolidatedRow, 'step' | 'parts' | 'followUpNotes'>[]> {
  const w = where(ctx, { includeOrgLevel: true, showStopped: true })
  const f = from(ctx, w, ALL_JOINS)
  const [rows] = await query<Row[]>(
    `SELECT v.category, v.object_id, v.name, bg.name AS bg_name, en.name AS env_name,
            ${SHOWN_STATUS_SQL} AS status, m.reconcile_status, ${DIFF_COUNT_SQL} AS diff_count, m.diff_json, m.detail,
            m.acknowledged_at, m.ack_reason, m.target_object_id, m.target_object_name, m.last_reconciled_at,
            COALESCE(f.n, 0) AS follow_ups, s.source_object_id IS NOT NULL AS selected, v.summary_json
       ${f.sql} ${w.sql}
      ORDER BY v.category, v.name, v.object_id`,
    [...f.params, ...w.params]
  )
  const str = (v: unknown): string | null => (v == null ? null : String(v))
  return rows.map((r) => {
    const diff = json(r.diff_json)
    return {
      category: String(r.category),
      objectId: String(r.object_id),
      name: String(r.name ?? r.object_id),
      bgName: str(r.bg_name),
      envName: str(r.env_name),
      status: r.status as AssetStatus,
      reconcileStatus: str(r.reconcile_status),
      diffCount: r.diff_count == null ? null : Number(r.diff_count),
      differingFields: Array.isArray(diff) ? (diff as unknown as FieldDiff[]).filter((d) => d.same === false).map((d) => d.field) : [],
      detail: str(r.detail),
      acknowledgedAt: isoOrNull(r.acknowledged_at),
      ackReason: str(r.ack_reason),
      targetObjectId: str(r.target_object_id),
      targetObjectName: str(r.target_object_name),
      lastReconciledAt: isoOrNull(r.last_reconciled_at),
      selected: Number(r.selected) === 1,
      summary: json(r.summary_json),
      followUps: Number(r.follow_ups)
    }
  })
}

// What a plan is built from (W-4d): every selected row in the wave's scope,
// with its mapping status, plus how many selected rows the scope leaves out.
export interface PlanSourceRow {
  category: string
  objectId: string
  name: string
  bgId: string
  envId: string | null
  parentId: string | null
  reconcileStatus: string | null
  targetObjectId: string | null
  diffCount: number | null
  // Users: how many of the differences are missing access.
  accessCount: number | null
}

export async function selectedForPlan(ctx: AssetContext): Promise<{ rows: PlanSourceRow[]; outsideScope: number }> {
  // A selected app stays planned when it's stopped (hidden from Discover's default view).
  const w = where(ctx, { includeOrgLevel: true, showStopped: true })
  // Starts from the wave's selection, the few rows a plan is built from.
  const m = joins(ctx, ['m'])
  const [[rows], [total]] = await Promise.all([
    query<Row[]>(
      `SELECT v.category, v.object_id, v.name, v.bg_id, v.env_id, v.parent_object_id, m.reconcile_status,
              m.target_object_id, ${DIFF_COUNT_SQL} AS diff_count, ${ACCESS_COUNT_SQL} AS access_count
         FROM migration_selection s
         JOIN ${source(ctx)} ON v.category = s.category AND v.object_id = s.source_object_id
         ${m.sql}
         ${w.sql} AND s.wave_id = ? AND s.module = ?
         ORDER BY v.category, v.name, v.object_id`,
      [...m.params, ...w.params, ctx.waveId, ctx.module]
    ),
    query<Row[]>('SELECT COUNT(*) AS n FROM migration_selection WHERE wave_id = ? AND module = ?', [ctx.waveId, ctx.module])
  ])
  const str = (v: unknown): string | null => (v == null ? null : String(v))
  return {
    rows: rows.map((r) => ({
      category: String(r.category),
      objectId: String(r.object_id),
      name: String(r.name ?? r.object_id),
      bgId: String(r.bg_id),
      envId: str(r.env_id),
      parentId: str(r.parent_object_id),
      reconcileStatus: str(r.reconcile_status),
      targetObjectId: str(r.target_object_id),
      diffCount: r.diff_count == null ? null : Number(r.diff_count),
      accessCount: r.access_count == null ? null : Number(r.access_count)
    })),
    outsideScope: Math.max(0, Number(total[0]?.n ?? 0) - rows.length)
  }
}

// "Select all N matching": ticks or unticks every row the filters match, not
// just the page. Ticking leaves out the NoTarget rows. Returns how many rows
// were ticked or unticked.
export async function setSelectedMatching(
  ctx: AssetContext,
  filters: AssetFilters,
  selected: boolean,
  actor: string,
  max: number,
  noTarget?: NoTarget
): Promise<number> {
  const blocked = selected ? noTargetClause(noTarget) : undefined
  const w = blocked ? andClause(where(ctx, filters), blocked, true) : where(ctx, filters)
  const n = await count(ctx, w)
  if (n > max) throw new Error(`${n} rows match; narrow the filter to ${max} or fewer`)
  if (n === 0) return 0
  const f = from(ctx, w)
  if (selected) {
    await query(
      `INSERT INTO migration_selection (wave_id, module, category, source_object_id, selected_by, selected_at)
       SELECT ?, ?, v.category, v.object_id, ?, ? ${f.sql} ${w.sql}
       ON CONFLICT DO NOTHING`,
      [ctx.waveId, ctx.module, actor, new Date(), ...f.params, ...w.params]
    )
  } else {
    await query(
      `DELETE FROM migration_selection WHERE wave_id = ? AND module = ? AND (category, source_object_id) IN (
         SELECT v.category, v.object_id ${f.sql} ${w.sql})`,
      [ctx.waveId, ctx.module, ...f.params, ...w.params]
    )
  }
  return n
}
