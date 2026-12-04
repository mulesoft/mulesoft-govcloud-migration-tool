/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { afterAll, beforeAll, expect, it } from 'vitest'
import { closeDb, execute, openDb, query } from '../db'
import { migrate } from '../migrate'
import * as assets from '../repositories/assets'
import * as catalog from '../repositories/catalog'
import * as waves from '../repositories/waves'
import * as plans from '../repositories/plans'
import { storeRows, withLogRun, closeRunLogs } from '../../logging/runLog'


// The ported repositories end to end on an in-memory database (S-2): waves,
// catalog, assets (every sort, filter and module), plans and run logs, with
// each upsert run twice.

beforeAll(() => {
  openDb(':memory:', { onOpen: (db) => migrate(db) })
})
afterAll(() => closeDb())

const ok = (c: boolean, m: string): void => expect(c, m).toBe(true)

it('reads and writes through the ported repositories', async () => {
  const now = new Date('2026-10-26T10:00:00.000Z')
  await execute("INSERT INTO business_groups (id, name) VALUES ('root','Root'),('bg1','BG One')")
  await execute("INSERT INTO environments (id, organization_id, name) VALUES ('e1','bg1','Dev')")
  // waves
  const w = await waves.createWave({ sourceOrgId: 'root', targetOrgId: 'tgt', name: 'W1', owner: 'me' })
  ok(w.id === 1, 'createWave insertId')
  await waves.setWaveScope(w.id, [{ bgId: 'bg1' }, { bgId: 'bg1' }, { bgId: 'bg1', envId: 'e1' }])
  ok((await waves.getWaveScope(w.id)).length === 2, 'setWaveScope dedups')
  await waves.updateWave(w.id, { name: 'W1b', status: 'closed' as never })
  ok((await waves.getWave(w.id))?.name === 'W1b', 'updateWave')
  // catalog
  const mk = (i: number, running = 'yes'): catalog.CatalogObjectRow => ({ orgRole: 'source', orgId: 'root', module: 'runtime_manager', category: 'apps', objectId: 'a' + i, bgId: 'bg1', envId: 'e1', name: (i % 2 ? 'Foo_' : 'bar%') + i, naturalKey: 'k' + i, summary: { running, n: i }, payload: { p: [i] }, fetchedAt: now })
  const unit = { orgRole: 'source' as const, orgId: 'root', module: 'runtime_manager', unitKey: 'bg1/e1', categories: ['apps'], bgId: 'bg1', envId: 'e1' }
  await catalog.replaceCatalogUnit(unit, [mk(1), mk(2), mk(3, 'no'), mk(4)], now)
  await catalog.replaceCatalogUnit(unit, [mk(1), mk(2), mk(3, 'no'), mk(4), mk(5)], now, 'partial read')
  const objs = await catalog.getCatalogObjects(unit)
  ok(objs.length === 5 && objs[0].fetchedAt instanceof Date && (objs[0].summary as { n: number }).n === 1, 'replaceCatalogUnit x2 + JSON/Date reads')
  const r = await catalog.getCatalogRefresh('source', 'root', 'runtime_manager', 'bg1/e1')
  ok(r?.status === 'partial' && r.itemCount === 5 && r.refreshedAt instanceof Date, 'catalog_refresh upsert')
  await catalog.upsertCatalogObject({ ...mk(1), name: 'Renamed' })
  await catalog.upsertCatalogObject({ ...mk(1), name: 'Renamed2' })
  ok((await catalog.getCatalogObject(mk(1)))?.name === 'Renamed2', 'upsertCatalogObject x2')
  ok((await catalog.getCatalogObjectsById(mk(1), ['a1', 'a2'])).size === 2, 'getCatalogObjectsById')
  // mapping for status / diff
  await execute(`INSERT INTO object_migration_mapping (source_org_id, target_org_id, phase, category, source_object_id, reconcile_status, diff_json, last_reconciled_at) VALUES ('root','tgt','runtime_manager','apps','a2','differs',?,?)`, [JSON.stringify([{ field: 'x', same: false }, { field: 'y', same: true }, { field: 'z', same: false }]), now])
  const ctx: assets.AssetContext = { waveId: w.id, module: 'runtime_manager', sourceOrgId: 'root', targetOrgId: 'tgt', rootId: 'root', scope: [{ bgId: 'bg1' }] }
  const page = await assets.queryAssets(ctx, { filters: {}, sort: 'name', desc: false, page: 1, pageSize: 2 })
  ok(page.total === 4 && page.rows.length === 2, `queryAssets hides stopped: total ${page.total}`)
  const all = await assets.queryAssets(ctx, { filters: { showStopped: true }, sort: 'status', desc: true, page: 1, pageSize: 10 })
  ok(all.total === 5, 'showStopped')
  const a2 = all.rows.find((x) => x.objectId === 'a2')
  ok(a2?.status === 'differs' && a2.diffCount === 2 && a2.updatedAt === now.toISOString() && a2.summary?.n === 2, 'status/diff/updatedAt/summary')
  for (const sort of ['name', 'category', 'bg', 'status', 'updated'] as const) await assets.queryAssets(ctx, { filters: { statuses: ['differs', 'not_migrated'], categories: ['apps'], bgIds: ['bg1'], search: 'o_', selectedOnly: false }, sort, desc: true, page: 1, pageSize: 5 })
  ok(true, 'all sorts + filters prepare')
  const lit = await assets.queryAssets(ctx, { filters: { search: 'r%' }, sort: 'name', desc: false, page: 1, pageSize: 10 })
  ok(lit.total === 2, `LIKE escapes %: ${lit.total}`)
  const ci = await assets.queryAssets(ctx, { filters: { search: 'FOO' }, sort: 'name', desc: false, page: 1, pageSize: 10 })
  ok(ci.total === 1, `search case-insensitive: ${ci.total}`)
  const f = await assets.assetFacets(ctx, { showStopped: true })
  ok(f.statuses.differs === 1 && f.statuses.not_migrated === 4 && f.bgs[0].name === 'BG One', 'facets ' + JSON.stringify(f))
  ok((await assets.setSelectedMatching(ctx, { showStopped: true }, true, 'me', 100)) === 5, 'select all')
  await assets.setSelectedMatching(ctx, { showStopped: true }, true, 'me', 100)
  const [[c]] = await query<{ n: number }[]>('SELECT COUNT(*) AS n FROM migration_selection')
  ok(c.n === 5, 'select all twice: no dup')
  const sel = await assets.queryAssets(ctx, { filters: { selectedOnly: true }, sort: 'name', desc: false, page: 1, pageSize: 10 })
  ok(sel.total === 4 && sel.rows.every((x) => x.selected), 'selectedOnly')
  const cons = await assets.consolidatedAssets(ctx)
  const ca2 = cons.find((x) => x.objectId === 'a2')
  ok(cons.length === 5 && cons.every((x) => x.selected) && ca2?.status === 'differs' && ca2.differingFields.join() === 'x,z' && ca2.envName === 'Dev', 'consolidatedAssets')
  const sp = await assets.selectedForPlan(ctx)
  ok(sp.rows.length === 5 && sp.outsideScope === 0 && sp.rows.find((x) => x.objectId === 'a2')?.diffCount === 2, 'selectedForPlan')
  ok((await assets.setSelectedMatching(ctx, { search: 'foo' }, false, 'me', 100)) === 1, 'unselect matching')
  const [[c2]] = await query<{ n: number }[]>('SELECT COUNT(*) AS n FROM migration_selection')
  ok(c2.n === 4, 'unselect deleted 2 (left ' + c2.n + ')')
  const sp2 = await assets.selectedForPlan({ ...ctx, scope: [] })
  ok(sp2.rows.length === 0 && sp2.outsideScope === 4, 'outsideScope with empty scope')
  ok((await assets.assetsSyncedAt(ctx, ['bg1/e1'])) === now.toISOString(), 'assetsSyncedAt units')
  ok((await assets.unitWarnings(ctx, ['bg1/e1'], new Map())).length === 1, 'unitWarnings')
  // Access Management: a 'partial' last sync run per category, one line per warning
  await execute(`INSERT INTO sync_runs (id, object_type, org_role, status, error_message, started_at) VALUES (90,'reconcile:environments','source','partial',?,?),(91,'reconcile:teams','source','completed',NULL,?)`, ['A left out\nB left out', now, now])
  await execute(`INSERT INTO migration_category_status (source_org_id, target_org_id, phase, category, last_sync_run_id) VALUES ('root','tgt','access_management','environments',90),('root','tgt','access_management','teams',91)`)
  const amWarn = await assets.unitWarnings({ ...ctx, module: 'access_management' }, undefined, new Map())
  ok(amWarn.join('|') === 'A left out|B left out', 'unitWarnings AM: ' + amWarn.join('|'))
  ok((await assets.assetDetail(ctx, 'apps', 'a2')).diff?.length === 3, 'assetDetail')
  for (const module of ['access_management', 'exchange', 'api_manager', 'anypoint_mq'] as const) {
    const c3 = { ...ctx, module }
    await assets.queryAssets(c3, { filters: { includeOrgLevel: true, statuses: ['migrated'], selectedOnly: true, search: 'x' }, sort: 'bg', desc: false, page: 2, pageSize: 5 })
    await assets.assetFacets(c3, {})
    await assets.selectedForPlan(c3)
    await assets.setSelectedMatching(c3, {}, true, 'me', 10)
    await assets.setSelectedMatching(c3, {}, false, 'me', 10)
  }
  ok(true, 'other modules prepare (v_catalog for AM)')
  // plans
  const items = [{ seq: 1, category: 'apps', sourceObjectId: 'a1', name: 'A', parentSeq: null, action: 'create', reason: null, blockers: ['b1'], params: { k: 1 } }] as never
  const p1 = await plans.savePlan({ waveId: w.id, module: 'runtime_manager', signature: 's', createdBy: 'me', items })
  const p2 = await plans.savePlan({ waveId: w.id, module: 'runtime_manager', signature: 's2', createdBy: 'me', items })
  ok(p2 === p1 + 1 && (await plans.getPlan(p1))?.status === 'superseded', 'savePlan supersedes')
  const it = await plans.getPlanItems(p2)
  ok(JSON.stringify(it[0].blockers) === '["b1"]' && (it[0].params as { k: number }).k === 1, 'plan item JSON read')
  // runLog
  await withLogRun({ kind: 'sync', module: 'runtime_manager', startedBy: 'me' }, async () => {
    storeRows([{ ts: now, level: 'info', part: 1, parts: 1, message: 'hello' }, { ts: now, level: 'error', part: 1, parts: 1, message: 'bad' }])
  })
  await closeRunLogs(2000)
  const [lr] = await query<{ kind: string; entry_count: number; error_count: number; status: string }[]>('SELECT kind, entry_count, error_count, status FROM migration_log_run ORDER BY id')
  ok(lr.some((x) => x.kind === 'sync' && x.entry_count === 2 && x.error_count === 1 && x.status === 'succeeded'), 'runLog ' + JSON.stringify(lr))
})
