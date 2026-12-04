/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { AsyncLocalStorage } from 'async_hooks'
import { userInfo } from 'os'
import { DbNotOpenError, execute, isBusy, type RunResult } from '../db/db'
import { redact } from './redact'

// Run logs (RUN_LOGS_PLAN.md §2.1–2.3): every entry logged while a Sync, Plan
// or Execute runs is stored under its log run in the local database; entries outside one go
// to the login session's log. Each run is linked to the login session it ran in,
// so a session holds everything done between logins. A session starts at launch
// and a new one starts when a side that already logged in logs in again.
// The run is carried with AsyncLocalStorage,
// so logInfo/logError callers don't pass it. Writing is batched and never fails
// the run: with no DB (or no tables yet) entries wait in memory and are retried.
// Doesn't import logger.ts (logger imports this), so problems go to console.warn.

export type LogRunKind = 'sync' | 'plan' | 'execute' | 'session'
export type LogRunStatus = 'running' | 'succeeded' | 'partial' | 'failed' | 'stopped' | 'aborted'

export interface LogRunMeta {
  kind: LogRunKind
  module: string
  waveId?: number | null
  scopeLabel?: string
  runId?: number
  planId?: number
  sourceOrgId?: string
  targetOrgId?: string
  startedBy: string
}

// One stored row (already redacted and split into parts by logger.ts).
export interface LogRow {
  ts: Date
  level: 'info' | 'error'
  orgLabel?: 'source' | 'target'
  method?: string
  path?: string
  httpStatus?: number
  durationMs?: number
  retries?: number
  part: number
  parts: number
  message: string
}

interface Step {
  seq?: number
  category?: string
  objectId?: string
}

type Side = 'source' | 'target'

interface Login {
  orgId: string
  orgName: string
  username: string
}

interface Handle {
  meta: LogRunMeta
  startedAt: Date
  id?: number
  queue: (LogRow & Step)[]
  finish?: { status: LogRunStatus; at: Date }
  // A Sync / Plan / Execute run's login session.
  parent?: Handle
  // Session only: who is logged in on each side; changed = header needs rewriting.
  logins?: Partial<Record<Side, Login>>
  changed?: boolean
}

const als = new AsyncLocalStorage<{ handle: Handle; step?: Step }>()
const pending = new Set<Handle>()
let session: Handle | undefined

const FLUSH_MS = 1000
const FLUSH_AT = 200
const BATCH = 500
const MAX_QUEUED = 50000
const RETRY_MS = 15000
// Errors that mean "DB not there yet": keep the entries and try again later.
// Not open (the file failed to open) or busy (another app holds the write lock).
// The tables always exist once it is open: the migration runs inside the open.
function retryable(err: unknown): boolean {
  return err instanceof DbNotOpenError || isBusy(err)
}

function errKey(err: unknown): string {
  return String((err as { errcode?: number; code?: string })?.errcode ?? (err as { code?: string })?.code ?? '')
}

let queued = 0
let retryAt = 0
let timer: NodeJS.Timeout | undefined
let flushing: Promise<void> | undefined
const warned = new Set<string>()

function warnOnce(key: string, message: string): void {
  if (warned.has(key)) return
  warned.add(key)
  console.warn(`run logs: ${message}`)
}

function cut(v: string | undefined, max: number): string | null {
  return v === undefined || v === '' ? null : v.slice(0, max)
}

function sessionHandle(): Handle {
  if (!session) {
    let who = 'app'
    try {
      who = userInfo().username || 'app'
    } catch {
      // no OS user (sandboxed) — keep 'app'
    }
    session = { meta: { kind: 'session', module: 'app', startedBy: who }, startedAt: new Date(), queue: [], logins: {} }
  }
  return session
}

// Opens the first session log (its start time is the launch time).
export function openSessionLog(): void {
  sessionHandle()
}

function applyLogin(h: Handle, side: Side, login: Login): void {
  h.logins = { ...h.logins, [side]: login }
  if (side === 'source') h.meta.sourceOrgId = login.orgId
  else h.meta.targetOrgId = login.orgId
  h.meta.startedBy = h.logins.source?.username ?? h.logins.target?.username ?? h.meta.startedBy
  h.meta.scopeLabel = (['source', 'target'] as const)
    .flatMap((l) => (h.logins?.[l] ? [`${l}: ${h.logins[l].orgName}`] : []))
    .join(' · ')
  h.changed = true
  pending.add(h)
  schedule()
}

// Called as a login starts: a side logging in again ends the session and starts a
// new one, which keeps the other side's login if that side is still signed in.
export function loginStarted(side: Side, otherSignedIn: boolean): void {
  const current = sessionHandle()
  if (!current.logins?.[side]) return
  const other: Side = side === 'source' ? 'target' : 'source'
  finishHandle(current, 'succeeded')
  session = undefined
  const kept = current.logins[other]
  if (kept && otherSignedIn) applyLogin(sessionHandle(), other, kept)
}

export function loginSucceeded(side: Side, login: Login): void {
  applyLogin(sessionHandle(), side, login)
}

function schedule(): void {
  if (!timer) {
    timer = setInterval(() => void flush(), FLUSH_MS)
    timer.unref()
  }
}

// Queues rows for the current log run (or the session log).
export function storeRows(rows: LogRow[]): void {
  const ctx = als.getStore()
  const handle = ctx?.handle ?? sessionHandle()
  if (handle.finish) return
  if (queued + rows.length > MAX_QUEUED) {
    warnOnce('full', `more than ${MAX_QUEUED} entries waiting for the database — later entries are not stored`)
    return
  }
  const step = ctx?.step ?? {}
  for (const r of rows) handle.queue.push({ ...r, ...step })
  queued += rows.length
  pending.add(handle)
  schedule()
  if (handle.queue.length >= FLUSH_AT) void flush()
}

function finishHandle(handle: Handle, status: LogRunStatus): void {
  handle.finish = { status, at: new Date() }
  pending.add(handle)
  schedule()
  void flush()
}

// Runs fn as one log run. Its status: statusOf(result), else 'succeeded'; 'failed' if fn throws
// (the error is stored as the run's last entry).
export async function withLogRun<T>(
  meta: LogRunMeta,
  fn: () => Promise<T>,
  statusOf?: (result: T) => LogRunStatus | Promise<LogRunStatus>
): Promise<T> {
  const handle: Handle = { meta, startedAt: new Date(), queue: [], parent: sessionHandle() }
  pending.add(handle)
  let result: T
  try {
    result = await als.run({ handle }, fn)
  } catch (err) {
    const message = redact(`${meta.kind} failed: ${(err as Error)?.message ?? String(err)}`).slice(0, 8000)
    handle.queue.push({ ts: new Date(), level: 'error', part: 1, parts: 1, message })
    queued++
    finishHandle(handle, 'failed')
    throw err
  }
  let status: LogRunStatus = 'succeeded'
  try {
    if (statusOf) status = await statusOf(result)
  } catch {
    // status lookup failed — the run itself didn't
  }
  finishHandle(handle, status)
  return result
}

// Entries logged inside fn carry this plan step.
export function withLogStep<T>(step: Step, fn: () => Promise<T>): Promise<T> {
  const ctx = als.getStore()
  return ctx ? als.run({ handle: ctx.handle, step }, fn) : fn()
}

// The Execute run id of the current log run, if it is one.
export function currentLogRunId(): number | undefined {
  return als.getStore()?.handle.meta.runId
}

async function insertHeader(h: Handle): Promise<number> {
  const m = h.meta
  const [res] = await execute<RunResult>(
    `INSERT INTO migration_log_run
       (wave_id, session_id, module, kind, scope_label, run_id, plan_id, source_org_id, target_org_id, started_by, started_at, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'running')`,
    [
      m.waveId ?? null,
      h.parent?.id ?? null,
      m.module.slice(0, 32),
      m.kind,
      cut(m.scopeLabel, 255),
      m.runId ?? null,
      m.planId ?? null,
      cut(m.sourceOrgId, 64),
      cut(m.targetOrgId, 64),
      m.startedBy.slice(0, 255),
      h.startedAt
    ]
  )
  return res.insertId
}

async function insertRows(logRunId: number, rows: (LogRow & Step)[]): Promise<void> {
  const values = rows.map((r) => [
    logRunId,
    r.ts,
    r.level,
    r.orgLabel ?? null,
    cut(r.method, 8),
    cut(r.path, 1024),
    r.httpStatus ?? null,
    r.durationMs ?? null,
    r.retries === undefined ? null : Math.min(r.retries, 127),
    r.seq ?? null,
    cut(r.category, 48),
    cut(r.objectId, 255),
    r.part,
    r.parts,
    r.message
  ])
  await execute(
    `INSERT INTO migration_log_entry
       (log_run_id, ts, level, org_label, method, path, http_status, duration_ms, retries,
        plan_seq, category, source_object_id, part, parts, message)
     VALUES ?`,
    [values]
  )
  const entries = rows.filter((r) => r.part === 1)
  await execute(
    'UPDATE migration_log_run SET entry_count = entry_count + ?, error_count = error_count + ? WHERE id = ?',
    [entries.length, entries.filter((r) => r.level === 'error').length, logRunId]
  )
}

async function ensureHeader(h: Handle): Promise<number> {
  if (h.id !== undefined) return h.id
  // A run's session row goes first, so the run can point at it.
  if (h.parent) await ensureHeader(h.parent)
  h.changed = false
  try {
    h.id = await insertHeader(h)
  } catch (err) {
    if (h.logins) h.changed = true
    throw err
  }
  return h.id
}

async function flushHandle(h: Handle): Promise<void> {
  if (h.id === undefined) {
    if (h.queue.length === 0 && !h.finish && !h.changed) return
    await ensureHeader(h)
  } else if (h.changed) {
    h.changed = false
    const m = h.meta
    try {
      await execute(
        'UPDATE migration_log_run SET source_org_id = ?, target_org_id = ?, started_by = ?, scope_label = ? WHERE id = ?',
        [cut(m.sourceOrgId, 64), cut(m.targetOrgId, 64), m.startedBy.slice(0, 255), cut(m.scopeLabel, 255), h.id]
      )
    } catch (err) {
      h.changed = true
      throw err
    }
  }
  if (h.id === undefined) return
  while (h.queue.length > 0) {
    const batch = h.queue.slice(0, BATCH)
    try {
      await insertRows(h.id, batch)
    } catch (err) {
      if (retryable(err)) throw err
      warnOnce(`drop:${errKey(err)}`, `${batch.length} entries not stored: ${(err as Error).message}`)
    }
    h.queue.splice(0, batch.length)
    queued -= batch.length
  }
  if (h.finish) {
    await execute('UPDATE migration_log_run SET status = ?, finished_at = ? WHERE id = ?', [
      h.finish.status,
      h.finish.at,
      h.id
    ])
    pending.delete(h)
  }
}

async function flushAll(): Promise<void> {
  if (Date.now() < retryAt) return
  for (const h of [...pending]) {
    try {
      await flushHandle(h)
    } catch (err) {
      warnOnce(`wait:${errKey(err)}`, `waiting for the database (${(err as Error).message})`)
      retryAt = Date.now() + RETRY_MS
      return
    }
  }
}

function flush(): Promise<void> {
  if (!flushing) flushing = flushAll().finally(() => (flushing = undefined))
  return flushing
}

// At quit: closes the session log and writes what's queued (at most timeoutMs).
export async function closeRunLogs(timeoutMs = 3000): Promise<void> {
  if (session && !session.finish) finishHandle(session, 'succeeded')
  retryAt = 0
  const deadline = Date.now() + timeoutMs
  const drain = async (): Promise<void> => {
    while (Date.now() < deadline && Date.now() >= retryAt && [...pending].some((h) => h.queue.length > 0 || h.finish)) {
      await flush()
    }
  }
  await Promise.race([drain(), new Promise((r) => setTimeout(r, timeoutMs))])
}
