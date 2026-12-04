/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { execute, query, type Param, type Row } from '../db'
import { iso, isoOrNull } from './sqlTime'
import { currentLogRunId } from '../../logging/runLog'
import { DIFF_COUNT_SQL, STATUS_SQL } from './assets'
import { discoverKey } from './followUpKey'
import type { AssetStatus, FollowUp, FollowUpEvent, FollowUpHistoryEntry, WorkspaceModule } from '../../../shared/workspaceTypes'

// migration_follow_up (MIGRATION_WORKSPACE_PLAN.md §6.3): manual work the
// tool can't do. Written by main (plan/run executors); resolved by the user.

function fromDb(r: Row): FollowUp {
  return {
    id: Number(r.id),
    waveId: Number(r.wave_id),
    module: r.module as WorkspaceModule,
    category: String(r.category),
    sourceObjectId: String(r.source_object_id),
    reason: String(r.reason),
    whatToDo: String(r.what_to_do),
    createdBy: String(r.created_by),
    createdAt: iso(r.created_at),
    resolvedBy: (r.resolved_by as string | null) ?? null,
    resolvedAt: isoOrNull(r.resolved_at),
    resolutionNote: (r.resolution_note as string | null) ?? null,
    discover:
      r.discover_category != null && r.discover_object_id != null && (r.discover_link === 'self' || r.discover_link === 'parent')
        ? {
            category: String(r.discover_category),
            objectId: String(r.discover_object_id),
            link: r.discover_link,
            name: null,
            status: null,
            compared: r.module !== 'network_configurations'
          }
        : null,
    flag: null
  }
}

const FLAG_STATUS: Partial<Record<AssetStatus, string>> = { differs: 'Differs', not_migrated: 'Not migrated', failed: 'Failed' }

// Fills in each follow-up's Discover row (name and status from the last sync), and flags a resolved
// one whose own object a sync since it was resolved shows as not done (F12: flagged, not reopened).
async function withDiscover(list: FollowUp[]): Promise<FollowUp[]> {
  const keyed = list.filter((f) => f.discover)
  if (keyed.length === 0) return list
  const [waves] = await query<Row[]>('SELECT id, source_org_id, target_org_id FROM migration_wave WHERE id IN (?)', [
    [...new Set(keyed.map((f) => f.waveId))]
  ])
  const pairOf = new Map(waves.map((w) => [Number(w.id), { source: String(w.source_org_id), target: String(w.target_org_id) }]))
  const groups = new Map<string, FollowUp[]>()
  for (const f of keyed) {
    const pair = pairOf.get(f.waveId)
    if (!pair) continue
    const k = JSON.stringify([pair.source, pair.target, f.module])
    groups.set(k, [...(groups.get(k) ?? []), f])
  }
  for (const [k, fs] of groups) {
    const [source, target, module] = JSON.parse(k) as [string, string, WorkspaceModule]
    const ids = [...new Set(fs.map((f) => f.discover!.objectId))]
    const [[maps], [names]] = await Promise.all([
      query<Row[]>(
        `SELECT m.category, m.source_object_id, ${STATUS_SQL} AS status, m.last_reconciled_at
           FROM object_migration_mapping m
          WHERE m.source_org_id = ? AND m.target_org_id = ? AND m.source_object_id IN (?)`,
        [source, target, ids]
      ),
      query<Row[]>(
        `SELECT v.category, v.object_id, v.name FROM ${module === 'access_management' ? 'v_catalog' : 'catalog_objects'} v
          WHERE v.org_role = 'source' AND v.org_id = ? AND v.module = ? AND v.object_id IN (?)`,
        [source, module, ids]
      )
    ])
    const mapOf = new Map(maps.map((m) => [`${String(m.category)} ${String(m.source_object_id)}`, m]))
    const nameOf = new Map(names.map((n) => [`${String(n.category)} ${String(n.object_id)}`, n.name == null ? null : String(n.name)]))
    for (const f of fs) {
      const d = f.discover!
      const key = `${d.category} ${d.objectId}`
      const m = mapOf.get(key)
      d.name = nameOf.get(key) ?? null
      d.status = m && d.compared ? (m.status as AssetStatus) : null
      const shows = d.status ? FLAG_STATUS[d.status] : undefined
      const since = m?.last_reconciled_at == null ? null : iso(m.last_reconciled_at)
      if (f.resolvedAt && d.link === 'self' && shows && since && since > f.resolvedAt) f.flag = `Discover now shows ${shows}`
    }
  }
  return list
}

// migration_follow_up_history (RUN_LOGS_PLAN.md §2.3): one row per change. The run id is the
// Execute run whose log run is current. A missing history table never stops the follow-up write.
async function addHistory(
  rows: { followUpId: number; event: FollowUpEvent; whatToDo: string; actor: string; note?: string }[]
): Promise<void> {
  if (rows.length === 0) return
  const at = new Date()
  const runId = currentLogRunId() ?? null
  try {
    await query(
      'INSERT INTO migration_follow_up_history (follow_up_id, run_id, event, what_to_do, actor, note, at) VALUES ?',
      [rows.map((r) => [r.followUpId, runId, r.event, r.whatToDo, r.actor.slice(0, 255), r.note ?? null, at])]
    )
  } catch (err) {
    console.warn(`follow-up history not written: ${(err as Error).message}`)
  }
}

export async function listFollowUpHistory(followUpId: number): Promise<FollowUpHistoryEntry[]> {
  const [rows] = await query<Row[]>(
    'SELECT * FROM migration_follow_up_history WHERE follow_up_id = ? ORDER BY at, id',
    [followUpId]
  )
  return rows.map((r) => ({
    id: Number(r.id),
    runId: r.run_id === null ? null : Number(r.run_id),
    event: r.event as FollowUpEvent,
    whatToDo: String(r.what_to_do),
    actor: String(r.actor),
    note: (r.note as string | null) ?? null,
    at: iso(r.at)
  }))
}

// Re-raising an existing follow-up refreshes the text and reopens it.
// History: raised (new), reopened (was resolved), updated (text changed); unchanged writes none.
export async function upsertFollowUp(f: {
  waveId: number
  module: WorkspaceModule
  category: string
  sourceObjectId: string
  reason: string
  whatToDo: string
  actor: string
  // Raise it only if it was never raised: one already there (open or resolved) is left as it is.
  onlyIfNew?: boolean
  // With onlyIfNew: one raised in any wave counts, not only in this one.
  anyWave?: boolean
}): Promise<void> {
  const [prev] = await query<Row[]>(
    `SELECT id, what_to_do, resolved_at FROM migration_follow_up
      WHERE wave_id = ? AND module = ? AND category = ? AND source_object_id = ? AND reason = ?`,
    [f.waveId, f.module, f.category, f.sourceObjectId, f.reason]
  )
  if (f.onlyIfNew && prev.length > 0) return
  if (f.onlyIfNew && f.anyWave) {
    const [other] = await query<Row[]>(
      `SELECT 1 FROM migration_follow_up
        WHERE module = ? AND category = ? AND source_object_id = ? AND reason = ? LIMIT 1`,
      [f.module, f.category, f.sourceObjectId, f.reason]
    )
    if (other.length > 0) return
  }
  // RETURNING gives the row's id whether it was inserted or updated (insertId
  // is only meaningful for an insert, and the row may appear after the SELECT above).
  const k = discoverKey(f.module, f.category, f.sourceObjectId)
  const [saved] = await query<Row[]>(
    `INSERT INTO migration_follow_up
       (wave_id, module, category, source_object_id, reason, what_to_do, created_by, created_at,
        discover_category, discover_object_id, discover_link)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (wave_id, module, category, source_object_id, reason) DO UPDATE SET
       what_to_do = excluded.what_to_do, resolved_by = NULL, resolved_at = NULL, resolution_note = NULL
     RETURNING id`,
    [f.waveId, f.module, f.category, f.sourceObjectId, f.reason, f.whatToDo, f.actor, new Date(), k.category, k.objectId, k.link]
  )
  const old = prev[0]
  const event: FollowUpEvent | undefined = !old
    ? 'raised'
    : old.resolved_at
      ? 'reopened'
      : String(old.what_to_do) !== f.whatToDo
        ? 'updated'
        : undefined
  if (event) await addHistory([{ followUpId: Number(saved[0].id), event, whatToDo: f.whatToDo, actor: f.actor }])
}

// Which of the ids already have a follow-up (open or resolved) in the wave,
// as `${sourceObjectId} ${reason}`.
export async function raisedFollowUps(f: {
  waveId: number
  module: WorkspaceModule
  category: string
  sourceObjectIds: string[]
}): Promise<Set<string>> {
  if (f.sourceObjectIds.length === 0) return new Set()
  const [rows] = await query<Row[]>(
    `SELECT source_object_id, reason FROM migration_follow_up
      WHERE wave_id = ? AND module = ? AND category = ? AND source_object_id IN (?)`,
    [f.waveId, f.module, f.category, f.sourceObjectIds]
  )
  return new Set(rows.map((r) => `${String(r.source_object_id)} ${String(r.reason)}`))
}

export async function listFollowUps(waveId: number, opts: { module?: WorkspaceModule; includeResolved?: boolean } = {}): Promise<FollowUp[]> {
  const where = ['wave_id = ?']
  const args: Param[] = [waveId]
  if (opts.module) {
    where.push('module = ?')
    args.push(opts.module)
  }
  if (!opts.includeResolved) where.push('resolved_at IS NULL')
  const [rows] = await query<Row[]>(
    `SELECT * FROM migration_follow_up WHERE ${where.join(' AND ')} ORDER BY module, category, created_at`,
    args
  )
  return withDiscover(rows.map(fromDb))
}

export async function getFollowUp(id: number): Promise<FollowUp | undefined> {
  const [rows] = await query<Row[]>('SELECT * FROM migration_follow_up WHERE id = ?', [id])
  return rows[0] ? (await withDiscover([fromDb(rows[0])]))[0] : undefined
}

// One Discover row's follow-ups in every wave of the org pair (the drawer): the open
// ones, and resolved ones Discover flags. Open first.
export async function followUpsOnObject(a: {
  sourceOrgId: string
  targetOrgId: string
  module: WorkspaceModule
  category: string
  objectId: string
}): Promise<FollowUp[]> {
  const [rows] = await query<Row[]>(
    `SELECT fu.* FROM migration_follow_up fu JOIN migration_wave w ON w.id = fu.wave_id
      WHERE w.source_org_id = ? AND w.target_org_id = ? AND fu.module = ? AND fu.discover_category = ? AND fu.discover_object_id = ?
      ORDER BY fu.resolved_at IS NOT NULL, fu.created_at, fu.id`,
    [a.sourceOrgId, a.targetOrgId, a.module, a.category, a.objectId]
  )
  return (await withDiscover(rows.map(fromDb))).filter((f) => !f.resolvedAt || f.flag)
}

export const SYNC_ACTOR = 'Discover sync'
const SYNC_NOTE = 'Discover found it migrated with no differences.'

// After a Discover sync (F12): a failed or blocked follow-up whose own object a sync since it was
// raised finds migrated with no differences is closed, in every wave of the org pair. Manual ones
// stay open. Returns how many were closed.
export async function closeFollowUpsBySync(a: { sourceOrgId: string; targetOrgId: string; module: WorkspaceModule }): Promise<number> {
  const [rows] = await query<Row[]>(
    `SELECT fu.id, fu.what_to_do FROM migration_follow_up fu
       JOIN migration_wave w ON w.id = fu.wave_id
       JOIN object_migration_mapping m
         ON m.source_org_id = w.source_org_id AND m.target_org_id = w.target_org_id
        AND m.category = fu.discover_category AND m.source_object_id = fu.discover_object_id
      WHERE w.source_org_id = ? AND w.target_org_id = ? AND fu.module = ? AND fu.resolved_at IS NULL
        AND fu.reason IN ('failed', 'blocked') AND fu.discover_link = 'self'
        AND m.reconcile_status IN ('exists', 'created', 'invited', 'differs_acknowledged') AND ${DIFF_COUNT_SQL} = 0
        AND m.last_reconciled_at > fu.created_at`,
    [a.sourceOrgId, a.targetOrgId, a.module]
  )
  if (rows.length === 0) return 0
  await query('UPDATE migration_follow_up SET resolved_by = ?, resolved_at = ?, resolution_note = ? WHERE id IN (?) AND resolved_at IS NULL', [
    SYNC_ACTOR,
    new Date(),
    SYNC_NOTE,
    rows.map((r) => Number(r.id))
  ])
  await addHistory(
    rows.map((r) => ({ followUpId: Number(r.id), event: 'resolved' as const, whatToDo: String(r.what_to_do), actor: SYNC_ACTOR, note: SYNC_NOTE }))
  )
  return rows.length
}

// Acknowledging an object's differences on Discover accepts it as it is in the target: its open follow-ups, in any wave
// of the org pair, are resolved with the acknowledgement's reason (F25). Returns how many.
export async function resolveFollowUpsByAcknowledge(a: {
  sourceOrgId: string
  targetOrgId: string
  module: WorkspaceModule
  category: string
  objectId: string
  actor: string
  reason: string | null
}): Promise<number> {
  const [rows] = await query<Row[]>(
    `SELECT fu.id, fu.what_to_do FROM migration_follow_up fu JOIN migration_wave w ON w.id = fu.wave_id
      WHERE w.source_org_id = ? AND w.target_org_id = ? AND fu.module = ? AND fu.discover_category = ?
        AND fu.discover_object_id = ? AND fu.discover_link = 'self' AND fu.resolved_at IS NULL`,
    [a.sourceOrgId, a.targetOrgId, a.module, a.category, a.objectId]
  )
  if (rows.length === 0) return 0
  const note = `Differences acknowledged on Discover${a.reason ? `: ${a.reason}` : ''}`
  await query('UPDATE migration_follow_up SET resolved_by = ?, resolved_at = ?, resolution_note = ? WHERE id IN (?) AND resolved_at IS NULL', [
    a.actor,
    new Date(),
    note,
    rows.map((r) => Number(r.id))
  ])
  await addHistory(rows.map((r) => ({ followUpId: Number(r.id), event: 'resolved' as const, whatToDo: String(r.what_to_do), actor: a.actor, note })))
  return rows.length
}

// Resolved by hand, with the user's reason. False when it was already resolved.
export async function resolveFollowUp(id: number, actor: string, note: string): Promise<boolean> {
  const [rows] = await query<Row[]>(
    'SELECT id, what_to_do FROM migration_follow_up WHERE id = ? AND resolved_at IS NULL',
    [id]
  )
  await execute(
    'UPDATE migration_follow_up SET resolved_by = ?, resolved_at = ?, resolution_note = ? WHERE id = ? AND resolved_at IS NULL',
    [actor, new Date(), note, id]
  )
  await addHistory(rows.map((r) => ({ followUpId: Number(r.id), event: 'resolved' as const, whatToDo: String(r.what_to_do), actor, note })))
  return rows.length > 0
}

// A step that now succeeded (or changed kind): closes the object's open
// follow-ups, except the one with keepReason (and any in keepReasons).
export async function resolveFollowUpsFor(f: {
  waveId: number
  module: WorkspaceModule
  category: string
  sourceObjectId: string
  actor: string
  keepReason?: string
  keepReasons?: string[]
}): Promise<void> {
  const keep = [f.keepReason ?? '', ...(f.keepReasons ?? [])]
  const [rows] = await query<Row[]>(
    `SELECT id, what_to_do FROM migration_follow_up
      WHERE wave_id = ? AND module = ? AND category = ? AND source_object_id = ? AND resolved_at IS NULL AND reason NOT IN (?)`,
    [f.waveId, f.module, f.category, f.sourceObjectId, keep]
  )
  if (rows.length === 0) return
  await query('UPDATE migration_follow_up SET resolved_by = ?, resolved_at = ? WHERE id IN (?) AND resolved_at IS NULL', [
    f.actor,
    new Date(),
    rows.map((r) => Number(r.id))
  ])
  await addHistory(rows.map((r) => ({ followUpId: Number(r.id), event: 'resolved' as const, whatToDo: String(r.what_to_do), actor: f.actor })))
}
