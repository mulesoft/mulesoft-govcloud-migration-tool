/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { closeDb, execute, openDb, query, type Param, type Row } from '../db'
import { migrate } from '../migrate'

// Discover's queries on a large catalog (SQLITE_MIGRATION_PLAN.md S-1 perf
// check): 50k catalog objects, 10k mappings with diffs, 2k selected. The SQL is
// assets.ts's, ported to SQLite (json_each for JSON_TABLE, ->> for JSON_EXTRACT).

const OBJECTS = 50_000
const BUDGET_MS = 50
const NOW = '2026-10-23T10:00:00.000Z'
const BGS = Array.from({ length: 20 }, (_, i) => `bg${i}`)
const ENVS = BGS.flatMap((bg) => [`${bg}-dev`, `${bg}-prod`])
const CATEGORIES = ['assets', 'apis', 'connectors', 'templates', 'examples']

const STATUS_SQL = `CASE
  WHEN m.reconcile_status IS NULL OR m.reconcile_status = 'pending' THEN 'not_migrated'
  WHEN m.reconcile_status = 'differs' THEN 'differs'
  WHEN m.reconcile_status IN ('exists', 'created', 'invited', 'differs_acknowledged') THEN 'migrated'
  WHEN m.reconcile_status = 'failed' THEN 'failed'
  ELSE 'skipped' END`

const FROM = `FROM v_catalog v
  LEFT JOIN object_migration_mapping m
    ON m.source_org_id = ? AND m.target_org_id = ? AND m.category = v.category AND m.source_object_id = v.object_id
  LEFT JOIN migration_selection s
    ON s.wave_id = ? AND s.module = ? AND s.category = v.category AND s.source_object_id = v.object_id
  LEFT JOIN business_groups bg ON bg.id = v.bg_id
  LEFT JOIN environments en ON en.id = v.env_id`
const FROM_PARAMS: Param[] = ['root', 'tgt', 1, 'exchange']

const WHERE = `WHERE v.org_role = ? AND v.org_id = ? AND v.module = ?
  AND ((v.category = 'environments' AND (v.bg_id IN (?) OR v.env_id IN (?))) OR (v.category <> 'environments' AND v.bg_id IN (?)))`
const whereParams = (scopeBgs: string[]): Param[] => ['source', 'root', 'exchange', scopeBgs, [''], scopeBgs]

const timings: Record<string, number> = {}

// Median of several runs, after one warm-up (the statement cache is warm in the app).
async function time(label: string, fn: () => Promise<unknown>): Promise<number> {
  await fn()
  const runs: number[] = []
  for (let i = 0; i < 7; i++) {
    const t = performance.now()
    await fn()
    runs.push(performance.now() - t)
  }
  runs.sort((a, b) => a - b)
  timings[label] = Math.round(runs[3] * 10) / 10
  return runs[3]
}

beforeAll(async () => {
  openDb(':memory:', { onOpen: (db) => migrate(db) })
  await execute('INSERT INTO business_groups (id, name) VALUES ?', [[['root', 'Root'], ...BGS.map((bg) => [bg, `BG ${bg}`])]])
  await execute('INSERT INTO environments (id, organization_id, name) VALUES ?', [
    ENVS.map((e) => [e, e.split('-')[0], e.endsWith('dev') ? 'Dev' : 'Prod'])
  ])
  await execute(
    "INSERT INTO migration_wave (id, source_org_id, target_org_id, name, owner, created_at, updated_at) VALUES (1, 'root', 'tgt', 'W', 'me', ?, ?)",
    [NOW, NOW]
  )
  const BATCH = 2000
  for (let start = 0; start < OBJECTS; start += BATCH) {
    const rows: Param[][] = []
    const maps: Param[][] = []
    const sels: Param[][] = []
    for (let i = start; i < start + BATCH; i++) {
      const bg = BGS[i % BGS.length]
      const cat = CATEGORIES[i % CATEGORIES.length]
      const id = `obj-${i}`
      rows.push(['source', 'root', 'exchange', cat, id, bg, `${bg}-dev`, `Asset ${i}`, `group:asset-${i}`, JSON.stringify({ version: '1.0.' + i }), NOW])
      if (i % 5 === 0) {
        const diff = [{ field: 'a', same: i % 10 === 0 }, { field: 'b', same: true }, { field: 'c', same: false }]
        maps.push(['root', 'tgt', 'exchange', cat, id, i % 10 === 0 ? 'exists' : 'differs', JSON.stringify(diff), NOW])
      }
      if (i % 25 === 0) sels.push([1, 'exchange', cat, id, 'me', NOW])
    }
    await execute(
      `INSERT INTO catalog_objects (org_role, org_id, module, category, object_id, bg_id, env_id, name, natural_key, summary_json, fetched_at) VALUES ?`,
      [rows]
    )
    await execute(
      `INSERT INTO object_migration_mapping (source_org_id, target_org_id, phase, category, source_object_id, reconcile_status, diff_json, last_reconciled_at) VALUES ?`,
      [maps]
    )
    if (sels.length) {
      await execute('INSERT INTO migration_selection (wave_id, module, category, source_object_id, selected_by, selected_at) VALUES ?', [sels])
    }
  }
  await execute('ANALYZE')
}, 60_000)

afterAll(() => closeDb())

// Two shapes. "view" is assets.ts ported as-is: every query reads v_catalog and
// joins all four tables for every row in scope. "direct" is what S-2 ports it
// to (§11.1, S-1 finding): modules whose rows live only in catalog_objects read
// the table; a page is sorted and cut before the joins; a query joins the
// mapping and selection only when its filter needs them; the plan's rows start
// from the selection.
const DIRECT_FROM = FROM.replace('FROM v_catalog v', 'FROM catalog_objects v')
const BARE_FROM = 'FROM catalog_objects v LEFT JOIN business_groups bg ON bg.id = v.bg_id'
const JOINS = FROM.slice(FROM.indexOf('LEFT JOIN'))
const all = (): Param[] => whereParams(BGS)
const p = (): Param[] => [...FROM_PARAMS, ...all()]

const COLUMNS = `v.category, v.object_id, v.name, bg.name AS bg_name, en.name AS env_name, ${STATUS_SQL} AS status,
    (SELECT COUNT(*) FROM json_each(m.diff_json) d WHERE json_type(d.value, '$.same') = 'false') AS diff_count,
    s.source_object_id IS NOT NULL AS selected, v.summary_json`
const ORDER = 'ORDER BY v.name ASC, v.category, v.object_id'
const PAGE = `SELECT ${COLUMNS} ${FROM} ${WHERE} ${ORDER} LIMIT ? OFFSET ?`
// Params: the scope, limit, offset, then the joins'.
const PAGE_FIRST = `SELECT ${COLUMNS}
  FROM (SELECT v.* FROM catalog_objects v ${WHERE} ${ORDER} LIMIT ? OFFSET ?) v ${JOINS} ${ORDER}`
const SEARCH = (from: string): string => `SELECT v.object_id ${from} ${WHERE}
    AND ${STATUS_SQL} IN (?) AND (lower(v.name) LIKE ? ESCAPE '\\' OR v.natural_key LIKE ? ESCAPE '\\' OR v.object_id = ?)
  ORDER BY v.name LIMIT 50`
const SELECTED = `SELECT v.category, v.object_id, m.reconcile_status ${FROM} ${WHERE}
    AND s.source_object_id IS NOT NULL ORDER BY v.category, v.name, v.object_id`
// Params: the mapping join's two, the scope, then wave and module.
const SELECTED_FROM_S = `SELECT v.category, v.object_id, m.reconcile_status
  FROM migration_selection s
  JOIN catalog_objects v ON v.category = s.category AND v.object_id = s.source_object_id
  LEFT JOIN object_migration_mapping m
    ON m.source_org_id = ? AND m.target_org_id = ? AND m.category = v.category AND m.source_object_id = v.object_id
  ${WHERE} AND s.wave_id = ? AND s.module = ?
  ORDER BY v.category, v.name, v.object_id`
const selectedFromSParams = (): Param[] => ['root', 'tgt', ...all(), 1, 'exchange']
const searchParams = (): Param[] => [...all(), ['differs'], '%asset 1%', '%asset 1%', 'asset 1']
const STATUS_FACET = (from: string): string => `SELECT ${STATUS_SQL} AS k, COUNT(*) AS n ${from} ${WHERE} GROUP BY k`

describe(`Discover on ${OBJECTS} catalog objects`, { timeout: 60_000 }, () => {
  it('returns the same answers from both shapes', async () => {
    const [viewPage] = await query<Row[]>(PAGE, [...p(), 50, 100])
    const [directPage] = await query<Row[]>(PAGE_FIRST, [...all(), 50, 100, ...FROM_PARAMS])
    expect(directPage).toEqual(viewPage)
    expect(viewPage).toHaveLength(50)
    expect(viewPage.filter((r) => r.status === 'differs').every((r) => r.diff_count === 2)).toBe(true)

    const [[count]] = await query<Row[]>(`SELECT COUNT(*) AS n ${BARE_FROM} ${WHERE}`, all())
    expect(count.n).toBe(OBJECTS)
    const [statuses] = await query<Row[]>(STATUS_FACET(DIRECT_FROM), p())
    expect(Object.fromEntries(statuses.map((r) => [r.k, r.n]))).toEqual({ not_migrated: 40_000, differs: 5000, migrated: 5000 })
    const [viewSelected] = await query<Row[]>(SELECTED, p())
    const [directSelected] = await query<Row[]>(SELECTED_FROM_S, selectedFromSParams())
    expect(directSelected).toEqual(viewSelected)
    expect(viewSelected).toHaveLength(OBJECTS / 25)
  })

  // A regression ceiling, not the budget: the straight port is known to be slow.
  it('view shape stays under its ceiling', async () => {
    const CEILING = 250
    const ms = [
      await time('view: count', () => query(`SELECT COUNT(*) ${FROM} ${WHERE}`, p())),
      await time('view: page 3 by name', () => query(PAGE, [...p(), 50, 100])),
      await time('view: status filter + search', () => query(SEARCH(FROM), [...FROM_PARAMS, ...searchParams()])),
      await time('view: status facet', () => query(STATUS_FACET(FROM), p())),
      await time('view: bg facet', () => query(`SELECT v.bg_id, bg.name, COUNT(*) ${FROM} ${WHERE} GROUP BY v.bg_id, bg.name`, p())),
      await time('view: selected for plan', () => query(SELECTED, p()))
    ]
    for (const m of ms) expect(m).toBeLessThan(CEILING)
  })

  it(`direct shape meets the ${BUDGET_MS} ms budget`, async () => {
    const budgeted = [
      await time('direct: count', () => query(`SELECT COUNT(*) ${BARE_FROM} ${WHERE}`, all())),
      await time('direct: page 3 by name', () => query(PAGE_FIRST, [...all(), 50, 100, ...FROM_PARAMS])),
      await time('direct: status filter + search', () => query(SEARCH(DIRECT_FROM), [...FROM_PARAMS, ...searchParams()])),
      await time('direct: bg facet', () => query(`SELECT v.bg_id, bg.name, COUNT(*) ${BARE_FROM} ${WHERE} GROUP BY v.bg_id, bg.name`, all())),
      await time('direct: selected for plan', () => query(SELECTED_FROM_S, selectedFromSParams()))
    ]
    for (const m of budgeted) expect(m).toBeLessThan(BUDGET_MS)
    // Status facet and sort must read every row's mapping: twice the budget.
    const byStatus = [
      await time('direct: status facet', () => query(STATUS_FACET(DIRECT_FROM), p())),
      await time('direct: page sorted by status', () =>
        query(`SELECT ${COLUMNS} ${DIRECT_FROM} ${WHERE} ORDER BY ${STATUS_SQL}, v.name LIMIT 50`, p())
      )
    ]
    for (const m of byStatus) expect(m).toBeLessThan(BUDGET_MS * 2)
  })

  // Last, so the S-1 checkpoint output shows every timing.
  it('reports the timings', () => {
    console.log(`perf (median of 7, ${OBJECTS} catalog objects, budget ${BUDGET_MS} ms):`, timings)
    expect(Object.keys(timings)).toHaveLength(13)
  })
})
