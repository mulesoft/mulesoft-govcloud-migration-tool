/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { query, type Param, type Row } from '../db'
import { iso, isoOrNull } from './sqlTime'
import type {
  LogEntryFilters,
  LogEntryPage,
  LogEntryRow,
  LogRunKind,
  LogRunSummary,
  LoginSession
} from '../../../shared/workspaceTypes'

// migration_log_run / migration_log_entry, read side (RUN_LOGS_PLAN.md §2.5).
// Written by logging/runLog.ts only. Text is stored already redacted.
// A login session's log is its own run (kind 'session') plus the runs whose session_id points at it.
//
// A long entry is stored as parts 1…n: one multi-row insert from one writer, so the
// parts have consecutive ids (part 1's id … id + n - 1). Pages are of part-1 rows.

function runFromDb(r: Row): LogRunSummary {
  return {
    id: Number(r.id),
    waveId: r.wave_id === null ? null : Number(r.wave_id),
    sessionId: r.session_id === null || r.session_id === undefined ? null : Number(r.session_id),
    module: String(r.module),
    kind: r.kind as LogRunKind,
    scopeLabel: (r.scope_label as string | null) ?? null,
    runId: r.run_id === null ? null : Number(r.run_id),
    planId: r.plan_id === null ? null : Number(r.plan_id),
    startedBy: String(r.started_by),
    startedAt: iso(r.started_at),
    finishedAt: isoOrNull(r.finished_at),
    status: r.status as LogRunSummary['status'],
    entryCount: Number(r.entry_count),
    errorCount: Number(r.error_count)
  }
}

// SQLite's LIKE has no default escape character, so every LIKE below names the backslash with ESCAPE.
const like = (s: string): string => `%${s.replace(/[\\%_]/g, (c) => `\\${c}`)}%`

export async function getLogRun(id: number): Promise<LogRunSummary | undefined> {
  const [rows] = await query<Row[]>('SELECT * FROM migration_log_run WHERE id = ?', [id])
  return rows[0] ? runFromDb(rows[0]) : undefined
}

// Login sessions, newest first, each with its runs; search matches any entry's text in the session or its runs.
export async function listLoginSessions(
  offset: number,
  limit: number,
  search?: string
): Promise<{ rows: LoginSession[]; total: number }> {
  const where = ["s.kind = 'session'"]
  const args: Param[] = []
  if (search) {
    where.push(`EXISTS (SELECT 1 FROM migration_log_run c JOIN migration_log_entry e ON e.log_run_id = c.id
      WHERE (c.id = s.id OR c.session_id = s.id) AND e.message LIKE ? ESCAPE '\\')`)
    args.push(like(search))
  }
  const [rows] = await query<Row[]>(
    `SELECT s.* FROM migration_log_run s WHERE ${where.join(' AND ')} ORDER BY s.started_at DESC, s.id DESC LIMIT ? OFFSET ?`,
    [...args, limit, offset]
  )
  const [count] = await query<Row[]>(`SELECT COUNT(*) AS n FROM migration_log_run s WHERE ${where.join(' AND ')}`, args)
  const sessions = rows.map(runFromDb)
  const stages = new Map<number, LogRunSummary[]>()
  if (sessions.length > 0) {
    const [children] = await query<Row[]>(
      'SELECT * FROM migration_log_run WHERE session_id IN (?) ORDER BY started_at, id',
      [sessions.map((x) => x.id)]
    )
    for (const c of children.map(runFromDb)) stages.set(c.sessionId!, [...(stages.get(c.sessionId!) ?? []), c])
  }
  return {
    rows: sessions.map((session) => {
      const own = stages.get(session.id) ?? []
      return {
        session,
        stages: own,
        entryCount: own.reduce((n, r) => n + r.entryCount, session.entryCount),
        errorCount: own.reduce((n, r) => n + r.errorCount, session.errorCount)
      }
    }),
    total: Number(count[0]?.n ?? 0)
  }
}

// The log runs a session's log is made of: the session, then its runs.
export async function sessionRunIds(sessionId: number): Promise<number[]> {
  const [rows] = await query<Row[]>('SELECT id FROM migration_log_run WHERE session_id = ? ORDER BY id', [sessionId])
  return [sessionId, ...rows.map((r) => Number(r.id))]
}

// Entries are never older than their run, so a log's reads start at its first run's
// start (an hour early, in case the clock stepped back) and walk idx_log_entry_time
// in time order from there instead of sorting the whole log (§7.1, schema v2).
const SINCE_SQL = `ts >= (SELECT strftime('%Y-%m-%dT%H:%M:%fZ', MIN(started_at), '-1 hour') FROM migration_log_run WHERE id IN (?))`

function entryWhere(logRunIds: number[], f: LogEntryFilters): { sql: string; args: Param[] } {
  const where = ['e.log_run_id IN (?)', 'e.part = 1', `e.${SINCE_SQL}`]
  const args: Param[] = [logRunIds, logRunIds]
  if (f.level) {
    where.push('e.level = ?')
    args.push(f.level)
  }
  if (f.planSeq !== undefined) {
    where.push('e.plan_seq = ?')
    args.push(f.planSeq)
  }
  if (f.object) {
    where.push("e.source_object_id LIKE ? ESCAPE '\\'")
    args.push(like(f.object))
  }
  if (f.httpStatus !== undefined) {
    where.push('e.http_status = ?')
    args.push(f.httpStatus)
  }
  if (f.search) {
    // The entry's own text or any of its continuation parts.
    where.push(
      `(e.message LIKE ? ESCAPE '\\' OR (e.parts > 1 AND EXISTS (SELECT 1 FROM migration_log_entry c
         WHERE c.log_run_id = e.log_run_id AND c.id BETWEEN e.id + 1 AND e.id + e.parts - 1 AND c.message LIKE ? ESCAPE '\\')))`
    )
    args.push(like(f.search), like(f.search))
  }
  return { sql: where.join(' AND '), args }
}

function entryFromDb(r: Row, message: string): LogEntryRow {
  return {
    id: Number(r.id),
    logRunId: Number(r.log_run_id),
    ts: iso(r.ts),
    level: r.level as LogEntryRow['level'],
    orgLabel: (r.org_label as LogEntryRow['orgLabel']) ?? null,
    method: (r.method as string | null) ?? null,
    path: (r.path as string | null) ?? null,
    httpStatus: r.http_status === null ? null : Number(r.http_status),
    durationMs: r.duration_ms === null ? null : Number(r.duration_ms),
    retries: r.retries === null ? null : Number(r.retries),
    planSeq: r.plan_seq === null ? null : Number(r.plan_seq),
    category: (r.category as string | null) ?? null,
    sourceObjectId: (r.source_object_id as string | null) ?? null,
    message
  }
}

// Joins each multi-part entry's continuation parts back onto it.
async function joinParts(heads: Row[]): Promise<LogEntryRow[]> {
  const multi = heads.filter((h) => Number(h.parts) > 1)
  const rest = new Map<number, string>()
  if (multi.length > 0) {
    const ranges = multi.map((h) => [Number(h.id) + 1, Number(h.id) + Number(h.parts) - 1])
    const [rows] = await query<Row[]>(
      `SELECT id, message FROM migration_log_entry WHERE part > 1 AND (${ranges.map(() => 'id BETWEEN ? AND ?').join(' OR ')}) ORDER BY id`,
      ranges.flat()
    )
    for (const h of multi) {
      const from = Number(h.id) + 1
      const to = Number(h.id) + Number(h.parts) - 1
      rest.set(Number(h.id), rows.filter((r) => Number(r.id) >= from && Number(r.id) <= to).map((r) => String(r.message)).join(''))
    }
  }
  return heads.map((h) => entryFromDb(h, String(h.message) + (rest.get(Number(h.id)) ?? '')))
}

// A page of the entries of these log runs, in time order.
export async function listLogEntries(logRunIds: number[], filters: LogEntryFilters, offset: number, limit: number): Promise<LogEntryPage> {
  const { sql, args } = entryWhere(logRunIds, filters)
  const [heads] = await query<Row[]>(
    `SELECT e.* FROM migration_log_entry e WHERE ${sql} ORDER BY e.ts, e.id LIMIT ? OFFSET ?`,
    [...args, limit, offset]
  )
  const [count] = await query<Row[]>(`SELECT COUNT(*) AS n FROM migration_log_entry e WHERE ${sql}`, args)
  return { rows: await joinParts(heads), total: Number(count[0]?.n ?? 0) }
}

// Every entry of these log runs, in time order, in pages of `page` (for export).
// Keyset on (ts, id): ts is ISO text in one format, so text order is time order.
export async function* allLogEntries(logRunIds: number[], page = 2000): AsyncGenerator<LogEntryRow[]> {
  let after: { ts: string; id: number } | undefined
  for (;;) {
    const [heads] = await query<Row[]>(
      `SELECT * FROM migration_log_entry WHERE log_run_id IN (?) AND part = 1 AND ${SINCE_SQL}
         ${after ? 'AND (ts > ? OR (ts = ? AND id > ?))' : ''} ORDER BY ts, id LIMIT ?`,
      after ? [logRunIds, logRunIds, after.ts, after.ts, after.id, page] : [logRunIds, logRunIds, page]
    )
    if (heads.length === 0) return
    yield await joinParts(heads)
    const last = heads[heads.length - 1]
    after = { ts: String(last.ts), id: Number(last.id) }
  }
}
