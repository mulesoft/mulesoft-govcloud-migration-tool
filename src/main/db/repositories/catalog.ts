/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { execute, query, transaction, type Param, type Row } from '../db'
import { jsonParam, parseJson } from './jsonParam'

// catalog_objects / catalog_refresh (MIGRATION_WORKSPACE_PLAN.md §6.3–6.4).
// Rows never carry secrets — callers strip them before building a row.

export type OrgRole = 'source' | 'target'

export interface CatalogObjectRow {
  orgRole: OrgRole
  orgId: string
  module: string
  category: string
  objectId: string
  bgId?: string | null
  envId?: string | null
  parentObjectId?: string | null
  name?: string | null
  naturalKey?: string | null
  summary?: unknown
  payload?: unknown
  fetchedAt: Date
}

export interface CatalogRefreshRow {
  refreshedAt: Date
  status: string
  itemCount: number | null
  error: string | null
}

// One sync unit: the categories it covers, narrowed to a BG / env when set.
export interface CatalogUnit {
  orgRole: OrgRole
  orgId: string
  module: string
  unitKey: string
  categories: string[]
  bgId?: string
  envId?: string
}

const COLUMNS = [
  'org_role',
  'org_id',
  'module',
  'category',
  'object_id',
  'bg_id',
  'env_id',
  'parent_object_id',
  'name',
  'natural_key',
  'summary_json',
  'payload_json',
  'fetched_at'
] as const

const UPSERT_SQL = `INSERT INTO catalog_objects (${COLUMNS.join(', ')})
  VALUES (${COLUMNS.map(() => '?').join(', ')})
  ON CONFLICT (org_role, org_id, module, category, object_id) DO UPDATE SET
  ${COLUMNS.slice(5)
    .map((c) => `${c} = excluded.${c}`)
    .join(', ')}`

function params(row: CatalogObjectRow): (string | Date | null)[] {
  return [
    row.orgRole,
    row.orgId,
    row.module,
    row.category,
    row.objectId,
    row.bgId ?? null,
    row.envId ?? null,
    row.parentObjectId ?? null,
    row.name ?? null,
    row.naturalKey ?? null,
    jsonParam(row.summary),
    jsonParam(row.payload),
    row.fetchedAt
  ]
}

function fromDb(r: Row): CatalogObjectRow {
  return {
    orgRole: r.org_role as OrgRole,
    orgId: String(r.org_id),
    module: String(r.module),
    category: String(r.category),
    objectId: String(r.object_id),
    bgId: (r.bg_id as string | null) ?? null,
    envId: (r.env_id as string | null) ?? null,
    parentObjectId: (r.parent_object_id as string | null) ?? null,
    name: (r.name as string | null) ?? null,
    naturalKey: (r.natural_key as string | null) ?? null,
    summary: parseJson(r.summary_json) ?? undefined,
    payload: parseJson(r.payload_json) ?? undefined,
    fetchedAt: new Date(r.fetched_at as string)
  }
}

export async function getCatalogRefresh(
  orgRole: OrgRole,
  orgId: string,
  module: string,
  unitKey: string
): Promise<CatalogRefreshRow | undefined> {
  const [rows] = await query<Row[]>(
    'SELECT refreshed_at, status, item_count, error FROM catalog_refresh WHERE org_role = ? AND org_id = ? AND module = ? AND unit_key = ?',
    [orgRole, orgId, module, unitKey]
  )
  const r = rows[0]
  return r
    ? {
        refreshedAt: new Date(r.refreshed_at as string),
        status: String(r.status),
        itemCount: (r.item_count as number | null) ?? null,
        error: (r.error as string | null) ?? null
      }
    : undefined
}

export async function getCatalogObjects(unit: Omit<CatalogUnit, 'unitKey'>): Promise<CatalogObjectRow[]> {
  const where = ['org_role = ?', 'org_id = ?', 'module = ?', 'category IN (?)']
  const args: Param[] = [unit.orgRole, unit.orgId, unit.module, unit.categories]
  if (unit.bgId) {
    where.push('bg_id = ?')
    args.push(unit.bgId)
  }
  if (unit.envId) {
    where.push('env_id = ?')
    args.push(unit.envId)
  }
  const [rows] = await query<Row[]>(`SELECT * FROM catalog_objects WHERE ${where.join(' AND ')}`, args)
  return rows.map(fromDb)
}

export async function getCatalogObject(
  key: Pick<CatalogObjectRow, 'orgRole' | 'orgId' | 'module' | 'category' | 'objectId'>
): Promise<CatalogObjectRow | undefined> {
  const [rows] = await query<Row[]>(
    'SELECT * FROM catalog_objects WHERE org_role = ? AND org_id = ? AND module = ? AND category = ? AND object_id = ?',
    [key.orgRole, key.orgId, key.module, key.category, key.objectId]
  )
  return rows[0] ? fromDb(rows[0]) : undefined
}

// Several objects of one module by id (any category), keyed by object id.
export async function getCatalogObjectsById(
  key: Pick<CatalogObjectRow, 'orgRole' | 'orgId' | 'module'>,
  objectIds: string[]
): Promise<Map<string, CatalogObjectRow>> {
  if (objectIds.length === 0) return new Map()
  const [rows] = await query<Row[]>(
    'SELECT * FROM catalog_objects WHERE org_role = ? AND org_id = ? AND module = ? AND object_id IN (?)',
    [key.orgRole, key.orgId, key.module, objectIds]
  )
  return new Map(rows.map((r) => [String(r.object_id), fromDb(r)]))
}

// Replaces everything the unit covers with `rows` and stamps the unit's
// refresh time, in one transaction — a failed write leaves the old snapshot.
// A warning (part of the unit couldn't be read) marks the unit 'partial'.
export async function replaceCatalogUnit(
  unit: CatalogUnit,
  rows: CatalogObjectRow[],
  refreshedAt: Date,
  warning?: string
): Promise<void> {
  const where = ['org_role = ?', 'org_id = ?', 'module = ?', 'category IN (?)']
  const args: Param[] = [unit.orgRole, unit.orgId, unit.module, unit.categories]
  if (unit.bgId) {
    where.push('bg_id = ?')
    args.push(unit.bgId)
  }
  if (unit.envId) {
    where.push('env_id = ?')
    args.push(unit.envId)
  }
  transaction((tx) => {
    tx.execute(`DELETE FROM catalog_objects WHERE ${where.join(' AND ')}`, args)
    for (const row of rows) tx.execute(UPSERT_SQL, params(row))
    tx.execute(
      `INSERT INTO catalog_refresh (org_role, org_id, module, unit_key, refreshed_at, status, item_count, error)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (org_role, org_id, module, unit_key) DO UPDATE SET refreshed_at = excluded.refreshed_at,
          status = excluded.status, item_count = excluded.item_count, error = excluded.error`,
      [unit.orgRole, unit.orgId, unit.module, unit.unitKey, refreshedAt, warning ? 'partial' : 'ok', rows.length, warning ?? null]
    )
  })
}

// Write-through of one object (created by the tool), leaving the unit's
// refresh time alone.
export async function upsertCatalogObject(row: CatalogObjectRow): Promise<void> {
  await execute(UPSERT_SQL, params(row))
}
