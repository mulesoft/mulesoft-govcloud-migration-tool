/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { closeDb, execute, openDb, type Param } from '../db'
import { migrate } from '../migrate'
import * as assets from '../repositories/assets'
import * as catalog from '../repositories/catalog'
import * as logRuns from '../repositories/logRuns'
import type { AssetSort } from '../../../shared/workspaceTypes'

// The S-4 perf pass (SQLITE_MIGRATION_PLAN.md §7.1): the S-1 numbers re-checked
// through the real repositories, on 50k catalog objects (10k mappings with
// diffs, 2k selected) and a session log of 100k entries after 200k older ones.

const OBJECTS = 50_000
const LOG_ENTRIES = 100_000
const OLDER_ENTRIES = 200_000
const BUDGET_MS = 50
const NOW = '2026-10-26T10:00:00.000Z'
const BGS = Array.from({ length: 20 }, (_, i) => `bg${i}`)
const CATEGORIES = ['assets', 'apis', 'connectors', 'templates', 'examples']
const BATCH = 2000

const ctx: assets.AssetContext = {
  waveId: 1,
  module: 'exchange',
  sourceOrgId: 'root',
  targetOrgId: 'tgt',
  rootId: 'root',
  scope: BGS.map((bgId) => ({ bgId }))
}

const timings: Record<string, number> = {}

// Median of several runs, after one warm-up (the statement cache is warm in the app).
async function time(label: string, fn: () => Promise<unknown>, runs = 7): Promise<number> {
  await fn()
  const ms: number[] = []
  for (let i = 0; i < runs; i++) {
    const t = performance.now()
    await fn()
    ms.push(performance.now() - t)
  }
  ms.sort((a, b) => a - b)
  const median = ms[Math.floor(runs / 2)]
  timings[label] = Math.round(median * 10) / 10
  return median
}

const objectRow = (i: number, version = '1.0.'): catalog.CatalogObjectRow => {
  const bg = BGS[i % BGS.length]
  return {
    orgRole: 'source',
    orgId: 'root',
    module: 'exchange',
    category: CATEGORIES[i % CATEGORIES.length],
    objectId: `obj-${i}`,
    bgId: bg,
    envId: null,
    name: `Asset ${i}`,
    naturalKey: `group:asset-${i}`,
    summary: { version: version + i },
    fetchedAt: new Date(NOW)
  }
}

let logRunId = 0
let sessionId = 0

beforeAll(async () => {
  openDb(':memory:', { onOpen: (db) => migrate(db) })
  await execute('INSERT INTO business_groups (id, name) VALUES ?', [[['root', 'Root'], ...BGS.map((bg) => [bg, `BG ${bg}`])]])
  await execute(
    "INSERT INTO migration_wave (id, source_org_id, target_org_id, name, owner, created_at, updated_at) VALUES (1, 'root', 'tgt', 'W', 'me', ?, ?)",
    [NOW, NOW]
  )
  for (let start = 0; start < OBJECTS; start += BATCH) {
    const rows: Param[][] = []
    const maps: Param[][] = []
    const sels: Param[][] = []
    for (let i = start; i < start + BATCH; i++) {
      const o = objectRow(i)
      rows.push(['source', 'root', 'exchange', o.category, o.objectId, o.bgId!, o.name!, o.naturalKey!, JSON.stringify(o.summary), NOW])
      if (i % 5 === 0) {
        const diff = [{ field: 'a', same: i % 10 === 0 }, { field: 'b', same: true }, { field: 'c', same: false }]
        maps.push(['root', 'tgt', 'exchange', o.category, o.objectId, i % 10 === 0 ? 'exists' : 'differs', JSON.stringify(diff), NOW])
      }
      if (i % 25 === 0) sels.push([1, 'exchange', o.category, o.objectId, 'me', NOW])
    }
    await execute(
      'INSERT INTO catalog_objects (org_role, org_id, module, category, object_id, bg_id, name, natural_key, summary_json, fetched_at) VALUES ?',
      [rows]
    )
    await execute(
      'INSERT INTO object_migration_mapping (source_org_id, target_org_id, phase, category, source_object_id, reconcile_status, diff_json, last_reconciled_at) VALUES ?',
      [maps]
    )
    await execute('INSERT INTO migration_selection (wave_id, module, category, source_object_id, selected_by, selected_at) VALUES ?', [sels])
  }

  // An earlier session's log (OLDER_ENTRIES), then the one read: a session and
  // its large Execute, every 50th entry an error and every 100th in 2 parts.
  const logRun = async (kind: string, sessionId: number | null, startedAt: string): Promise<number> => {
    const [r] = await execute<{ insertId: number }>(
      "INSERT INTO migration_log_run (session_id, module, kind, started_by, started_at, status) VALUES (?, 'exchange', ?, 'me', ?, 'succeeded')",
      [sessionId, kind, startedAt]
    )
    return r.insertId
  }
  const t0 = Date.parse(NOW)
  // One entry a second, ending 2 hours before the session (past the reads' 1-hour margin).
  const oldStart = t0 - OLDER_ENTRIES * 1000 - 7_200_000
  const oldSession = await logRun('session', null, new Date(oldStart).toISOString())
  const oldRun = await logRun('sync', oldSession, new Date(oldStart).toISOString())
  for (let start = 0; start < OLDER_ENTRIES; start += BATCH) {
    const rows: Param[][] = []
    for (let i = start; i < start + BATCH; i++) rows.push([oldRun, new Date(oldStart + i * 1000).toISOString(), 'info', `Synced ${i}`])
    await execute('INSERT INTO migration_log_entry (log_run_id, ts, level, message) VALUES ?', [rows])
  }
  sessionId = await logRun('session', null, NOW)
  logRunId = await logRun('execute', sessionId, NOW)
  for (let start = 0; start < LOG_ENTRIES; start += BATCH) {
    const rows: Param[][] = []
    for (let i = start; i < start + BATCH; i++) {
      const ts = new Date(t0 + i).toISOString()
      const level = i % 50 === 0 ? 'error' : 'info'
      const parts = i % 100 === 0 ? 2 : 1
      rows.push([logRunId, ts, level, 'POST', `/exchange/api/v2/assets/obj-${i}`, 201, i % 500, `obj-${i}`, 1, parts, `Published asset ${i} version 1.0.${i}`])
      if (parts === 2) rows.push([logRunId, ts, level, null, null, null, null, `obj-${i}`, 2, 2, ` (continued ${i})`])
    }
    await execute(
      'INSERT INTO migration_log_entry (log_run_id, ts, level, method, path, http_status, plan_seq, source_object_id, part, parts, message) VALUES ?',
      [rows]
    )
  }
  await execute('ANALYZE')
}, 120_000)

afterAll(() => closeDb())

describe(`repositories on ${OBJECTS} catalog objects and ${LOG_ENTRIES} log entries`, { timeout: 120_000 }, () => {
  it('Discover reads', async () => {
    const page = (sort: AssetSort, filters: Parameters<typeof assets.queryAssets>[1]['filters'] = {}) =>
      assets.queryAssets(ctx, { filters, sort, desc: false, page: 3, pageSize: 50 })
    const first = await page('name')
    expect(first.total).toBe(OBJECTS)
    expect(first.rows).toHaveLength(50)
    expect((await assets.assetFacets(ctx, {})).statuses).toEqual({ not_migrated: 40_000, differs: 5000, migrated: 5000 })
    expect((await assets.selectedForPlan(ctx)).rows).toHaveLength(OBJECTS / 25)

    await time('queryAssets: page 3 by name', () => page('name'))
    await time('queryAssets: page 3 by category', () => page('category'))
    await time('queryAssets: page 3 by bg', () => page('bg'))
    await time('queryAssets: page 3 by status', () => page('status'))
    await time('queryAssets: page 3 by updated', () => page('updated'))
    await time('queryAssets: search', () => page('name', { search: 'asset 1' }))
    await time('queryAssets: status filter + search', () => page('name', { statuses: ['differs'], search: 'asset 1' }))
    await time('queryAssets: selected only', () => page('name', { selectedOnly: true }))
    await time('assetFacets', () => assets.assetFacets(ctx, {}))
    await time('assetFacets: with search', () => assets.assetFacets(ctx, { search: 'asset 1' }))
    await time('selectedForPlan', () => assets.selectedForPlan(ctx))
  })

  it('catalog writes', async () => {
    // One scope BG re-synced (2,500 objects), and a whole 50k-object org in one unit.
    const bg0 = Array.from({ length: OBJECTS / BGS.length }, (_, k) => objectRow(k * BGS.length, '2.0.'))
    const bgUnit: catalog.CatalogUnit = { orgRole: 'source', orgId: 'root', module: 'exchange', unitKey: 'bg0', categories: CATEGORIES, bgId: 'bg0' }
    await time('replaceCatalogUnit: 1 BG (2,500)', () => catalog.replaceCatalogUnit(bgUnit, bg0, new Date(NOW)), 5)
    const whole = Array.from({ length: OBJECTS }, (_, i) => objectRow(i, '3.0.'))
    const orgUnit: catalog.CatalogUnit = { orgRole: 'source', orgId: 'root', module: 'exchange', unitKey: '', categories: CATEGORIES }
    await time('replaceCatalogUnit: whole org (50,000)', () => catalog.replaceCatalogUnit(orgUnit, whole, new Date(NOW)), 3)
    expect((await assets.queryAssets(ctx, { filters: {}, sort: 'name', desc: false, page: 1, pageSize: 1 })).total).toBe(OBJECTS)
  })

  it('run log reads', async () => {
    // A session's log is read as the session and its runs.
    const ids = [sessionId, logRunId]
    await time('listLogEntries: page 1', () => logRuns.listLogEntries(ids, {}, 0, 100))
    await time('listLogEntries: last page', () => logRuns.listLogEntries(ids, {}, LOG_ENTRIES - 100, 100))
    await time('listLogEntries: errors', () => logRuns.listLogEntries(ids, { level: 'error' }, 0, 100))
    await time('listLogEntries: search', () => logRuns.listLogEntries(ids, { search: 'continued 99' }, 0, 100))
    await time('listLogEntries: object', () => logRuns.listLogEntries(ids, { object: 'obj-4242' }, 0, 100))
    await time('listLoginSessions: search', () => logRuns.listLoginSessions(0, 10, 'continued 99'))

    // Export: each page blocks the main process; the generator yields between pages.
    let pages = 0
    let entries = 0
    let slowest = 0
    const t = performance.now()
    let last = performance.now()
    for await (const rows of logRuns.allLogEntries(ids)) {
      slowest = Math.max(slowest, performance.now() - last)
      pages++
      entries += rows.length
      last = performance.now()
    }
    timings['allLogEntries: slowest page (2,000)'] = Math.round(slowest * 10) / 10
    timings['allLogEntries: whole export'] = Math.round(performance.now() - t)
    expect(entries).toBe(LOG_ENTRIES)
    expect(pages).toBe(LOG_ENTRIES / 2000)
  })

  // Last, so the checkpoint output shows every timing. Everything else is held to
  // the budget; these read every row in scope (§7.1, accepted in S-4) and get a
  // regression ceiling instead.
  it('reports the timings and holds them to the budget', () => {
    console.log(`perf through the repositories (median, budget ${BUDGET_MS} ms):`, timings)
    const twice = BUDGET_MS * 2
    const CEILING: Record<string, number> = {
      'queryAssets: page 3 by status': twice,
      'queryAssets: page 3 by updated': twice,
      'queryAssets: search': twice,
      'queryAssets: status filter + search': twice,
      'queryAssets: selected only': twice,
      assetFacets: twice,
      'assetFacets: with search': BUDGET_MS * 3,
      'listLoginSessions: search': twice,
      'replaceCatalogUnit: whole org (50,000)': 1500,
      'allLogEntries: whole export': 3000
    }
    expect(Object.keys(timings)).toHaveLength(21)
    for (const [label, ms] of Object.entries(timings)) expect(ms, label).toBeLessThan(CEILING[label] ?? BUDGET_MS)
  })
})
