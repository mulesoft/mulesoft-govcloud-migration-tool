/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { chmodSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import { DatabaseSync, type SQLInputValue, type StatementSync } from 'node:sqlite'

// The one SQLite handle for the main process (SQLITE_MIGRATION_PLAN.md §6.2).
// query()/execute() return a one-element tuple — `const [rows] = await query<Row[]>(…)`,
// `const [res] = await execute<RunResult>(…)`, the shape the repositories were written to.

export type Row = Record<string, unknown>

export interface RunResult {
  // First new row id of an INSERT, 0 when nothing was inserted. After an upsert
  // that updated an existing row it is meaningless (SQLite leaves it unchanged).
  insertId: number
  affectedRows: number
}

export type Param = SQLInputValue | Date | boolean | undefined | readonly Param[]

// Thrown by getDb() before openDb(); runLog treats it as "retry later".
export class DbNotOpenError extends Error {
  constructor() {
    super('Local database is not open')
    this.name = 'DbNotOpenError'
  }
}

// SQLite's limit on bound parameters in one statement.
const MAX_PARAMS = 32766
const CACHE_SIZE = 500
// Full-string ISO date-time, as Anypoint and JS produce it. Anything that matches
// is stored in the one format, Date.toISOString(), so text comparison and
// UNIQUE keys on time columns behave (§4.2). Other strings are left alone.
const ISO_DATETIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:?\d{2})$/

let db: DatabaseSync | undefined
let dbPath: string | undefined
let inTransaction = false
const cache = new Map<string, StatementSync>()

export interface OpenOptions {
  // Runs on the fresh handle before anything else can use it (migrations).
  onOpen?: (db: DatabaseSync) => void
}

// ':memory:' is allowed for tests. A file path gets a 0700 directory and a 0600
// file; SQLite gives the -wal/-shm files the same mode as the database file.
export function openDb(file: string, opts: OpenOptions = {}): DatabaseSync {
  if (db) throw new Error(`Local database already open (${dbPath})`)
  const memory = file === ':memory:'
  if (!memory) mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  const handle = new DatabaseSync(file, { enableForeignKeyConstraints: true, timeout: 5000, allowExtension: false })
  try {
    if (!memory) chmodSync(file, 0o600)
    handle.exec('PRAGMA journal_mode = WAL')
    handle.exec('PRAGMA synchronous = NORMAL')
    opts.onOpen?.(handle)
  } catch (err) {
    handle.close()
    throw err
  }
  db = handle
  dbPath = file
  return handle
}

export function getDb(): DatabaseSync {
  if (!db) throw new DbNotOpenError()
  return db
}

export function closeDb(): void {
  if (!db) return
  try {
    db.exec('PRAGMA optimize')
  } finally {
    cache.clear()
    db.close()
    db = undefined
    dbPath = undefined
  }
}

export function query<T = Row[]>(sql: string, params: readonly Param[] = []): Promise<[T]> {
  return Promise.resolve([runOutside(sql, params) as T])
}

export const execute = query as <T = RunResult>(sql: string, params?: readonly Param[]) => Promise<[T]>

export interface Tx {
  query<T = Row[]>(sql: string, params?: readonly Param[]): [T]
  execute<T = RunResult>(sql: string, params?: readonly Param[]): [T]
}

const tx: Tx = {
  query: <T>(sql: string, params: readonly Param[] = []) => [run(sql, params) as T],
  execute: <T>(sql: string, params: readonly Param[] = []) => [run(sql, params) as T]
}

// BEGIN IMMEDIATE … COMMIT around a synchronous body; ROLLBACK if it throws.
// The body must not await: on the single shared handle, anything that ran
// during an await would land inside this transaction (§7.1).
export function transaction<T>(fn: (tx: Tx) => T): T {
  const handle = getDb()
  if (inTransaction || handle.isTransaction) throw new Error('Nested transaction')
  handle.exec('BEGIN IMMEDIATE')
  inTransaction = true
  try {
    const result = fn(tx)
    if (result instanceof Promise) throw new Error('transaction() body must be synchronous')
    handle.exec('COMMIT')
    return result
  } catch (err) {
    if (handle.isTransaction) handle.exec('ROLLBACK')
    throw err
  } finally {
    inTransaction = false
  }
}

// SQLITE_CONSTRAINT_UNIQUE (2067) or SQLITE_CONSTRAINT_PRIMARYKEY (1555).
export function isUniqueViolation(err: unknown): boolean {
  const code = (err as { errcode?: number } | null)?.errcode
  return code === 2067 || code === 1555
}

// SQLITE_BUSY (5) and its extended codes: another connection holds the write lock.
export function isBusy(err: unknown): boolean {
  const code = (err as { errcode?: number } | null)?.errcode
  return typeof code === 'number' && (code & 0xff) === 5
}

function runOutside(sql: string, params: readonly Param[]): Row[] | RunResult {
  if (inTransaction) throw new Error('query()/execute() called while a transaction() is open; use its tx')
  return run(sql, params)
}

function run(sql: string, params: readonly Param[]): Row[] | RunResult {
  const { text, values } = expand(sql, params)
  const stmt = prepare(text)
  if (stmt.columns().length > 0) return stmt.all(...values).map((r) => ({ ...r }))
  const res = stmt.run(...values)
  const changes = Number(res.changes)
  const last = Number(res.lastInsertRowid)
  return { insertId: changes > 0 && /^\s*insert\b/i.test(text) ? last - changes + 1 : 0, affectedRows: changes }
}

function prepare(text: string): StatementSync {
  let stmt = cache.get(text)
  if (stmt) {
    // Re-insert so the Map's order is least-recently-used first.
    cache.delete(text)
  } else {
    stmt = getDb().prepare(text)
    if (cache.size >= CACHE_SIZE) cache.delete(cache.keys().next().value as string)
  }
  cache.set(text, stmt)
  return stmt
}

// The two array forms the repositories' SQL uses, expanded here so the SQL text stays as written:
//   `IN (?)` with [a, b]        → `IN (?, ?)`; an empty array → `NULL` (matches nothing)
//   `VALUES ?` with [[a, b], …] → `VALUES (?, ?), …`
// Every value is normalised and passed positionally, never as a named-parameter
// object (node:sqlite would read a leading Date as one and shift the rest).
export function expand(sql: string, params: readonly Param[]): { text: string; values: SQLInputValue[] } {
  const values: SQLInputValue[] = []
  let text = ''
  let next = 0
  let quote: string | undefined
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i]
    if (quote) {
      text += ch
      if (ch === quote) quote = undefined
      continue
    }
    if (ch === "'" || ch === '"') {
      quote = ch
      text += ch
      continue
    }
    if (ch === '-' && sql[i + 1] === '-') {
      const end = sql.indexOf('\n', i)
      const stop = end === -1 ? sql.length : end
      text += sql.slice(i, stop)
      i = stop - 1
      continue
    }
    if (ch !== '?') {
      text += ch
      continue
    }
    if (next >= params.length) throw new Error(`Missing parameter ${next + 1} for: ${sql}`)
    const p = params[next++]
    if (!Array.isArray(p)) {
      text += '?'
      values.push(bind(p))
    } else if (p.length === 0) {
      text += 'NULL'
    } else if (p.every(Array.isArray)) {
      text += (p as readonly Param[][])
        .map((row) => {
          row.forEach((v) => values.push(bind(v)))
          return `(${row.map(() => '?').join(', ')})`
        })
        .join(', ')
    } else {
      text += p.map(() => '?').join(', ')
      p.forEach((v) => values.push(bind(v)))
    }
  }
  if (next !== params.length) throw new Error(`${params.length} parameters for ${next} placeholders: ${sql}`)
  if (values.length > MAX_PARAMS) throw new Error(`${values.length} parameters exceed SQLite's limit of ${MAX_PARAMS}; insert in smaller batches`)
  return { text, values }
}

export function bind(v: Param): SQLInputValue {
  if (v === undefined || v === null) return null
  if (v instanceof Date) {
    if (Number.isNaN(v.getTime())) throw new Error('Invalid Date parameter')
    return v.toISOString()
  }
  if (typeof v === 'boolean') return v ? 1 : 0
  if (typeof v === 'string') {
    if (!ISO_DATETIME_RE.test(v)) return v
    const d = new Date(v)
    return Number.isNaN(d.getTime()) ? v : d.toISOString()
  }
  if (typeof v === 'number' || typeof v === 'bigint') return v
  if (ArrayBuffer.isView(v)) return v
  // Objects and arrays must be serialised by jsonParam() first.
  throw new Error(`Unsupported parameter type: ${Object.prototype.toString.call(v)}`)
}
