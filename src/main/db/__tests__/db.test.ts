/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  bind,
  closeDb,
  DbNotOpenError,
  execute,
  expand,
  getDb,
  isUniqueViolation,
  openDb,
  query,
  transaction,
  type Row,
  type RunResult
} from '../db'
import { migrate } from '../migrate'
import { jsonParam, parseJson } from '../repositories/jsonParam'

// The adapter (SQLITE_MIGRATION_PLAN.md §6.2): the repositories' call shapes on node:sqlite.

beforeEach(() => {
  openDb(':memory:', { onOpen: (db) => migrate(db) })
})
afterEach(() => closeDb())

const NOW = '2026-10-23T10:00:00.000Z'

async function wave(name: string): Promise<RunResult> {
  const [res] = await execute<RunResult>(
    'INSERT INTO migration_wave (source_org_id, target_org_id, name, owner, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
    ['src', 'tgt', name, 'me', new Date(NOW), new Date(NOW)]
  )
  return res
}

describe('open / close', () => {
  it('throws DbNotOpenError once closed', () => {
    closeDb()
    expect(() => getDb()).toThrow(DbNotOpenError)
    openDb(':memory:', { onOpen: (db) => migrate(db) })
  })

  it('refuses a second open', () => {
    expect(() => openDb(':memory:')).toThrow(/already open/)
  })
})

describe('expand', () => {
  it('expands IN (?) for 0, 1 and n values', () => {
    expect(expand('x IN (?)', [[]])).toEqual({ text: 'x IN (NULL)', values: [] })
    expect(expand('x IN (?)', [['a']])).toEqual({ text: 'x IN (?)', values: ['a'] })
    expect(expand('x IN (?) AND y = ?', [['a', 'b', 'c'], 1])).toEqual({ text: 'x IN (?, ?, ?) AND y = ?', values: ['a', 'b', 'c', 1] })
  })

  it('expands VALUES ? from rows', () => {
    expect(expand('INSERT INTO t (a, b) VALUES ?', [[[1, 'x'], [2, null]]])).toEqual({
      text: 'INSERT INTO t (a, b) VALUES (?, ?), (?, ?)',
      values: [1, 'x', 2, null]
    })
  })

  it("leaves ? inside quotes and comments alone", () => {
    const sql = "SELECT '?' AS a, \"?\" AS b, ? AS c -- why?\n, ? AS d"
    expect(expand(sql, [1, 2])).toEqual({ text: sql, values: [1, 2] })
  })

  it('checks the parameter count', () => {
    expect(() => expand('a = ? AND b = ?', [1])).toThrow(/Missing parameter 2/)
    expect(() => expand('a = ?', [1, 2])).toThrow(/2 parameters for 1 placeholders/)
  })

  it("throws past SQLite's parameter limit", () => {
    const rows = Array.from({ length: 2200 }, (_, i) => Array.from({ length: 15 }, () => i))
    expect(() => expand('INSERT INTO t VALUES ?', [rows])).toThrow(/smaller batches/)
  })
})

describe('bind', () => {
  it('turns Date, boolean and undefined into SQLite values', () => {
    expect(bind(new Date(NOW))).toBe(NOW)
    expect(bind(true)).toBe(1)
    expect(bind(false)).toBe(0)
    expect(bind(undefined)).toBeNull()
    expect(() => bind(new Date('nope'))).toThrow(/Invalid Date/)
  })

  it('normalises ISO date-time strings to toISOString()', () => {
    expect(bind('2026-10-23T12:00:00+02:00')).toBe(NOW)
    expect(bind('2026-10-23T10:00Z')).toBe(NOW)
    expect(bind('2026-10-23')).toBe('2026-10-23')
    expect(bind('2026-13-45T99:99:99Z')).toBe('2026-13-45T99:99:99Z')
    expect(bind('Wave 2026-10-23T10:00:00Z')).toBe('Wave 2026-10-23T10:00:00Z')
  })

  it('rejects a plain object or nested array', () => {
    expect(() => bind({ a: 1 } as never)).toThrow(/Unsupported parameter type/)
  })
})

describe('query / execute', () => {
  it('binds a Date as the first parameter positionally', async () => {
    const [rows] = await query<Row[]>('SELECT ? AS d, ? AS n', [new Date(NOW), 5])
    expect(rows).toEqual([{ d: NOW, n: 5 }])
  })

  it('returns plain row objects', async () => {
    const [rows] = await query<Row[]>('SELECT 1 AS a')
    expect(Object.getPrototypeOf(rows[0])).toBe(Object.prototype)
  })

  it('returns insertId and affectedRows', async () => {
    expect(await wave('Wave 1')).toEqual({ insertId: 1, affectedRows: 1 })
    expect(await wave('Wave 2')).toEqual({ insertId: 2, affectedRows: 1 })
    const [res] = await execute<RunResult>("UPDATE migration_wave SET status = 'closed'")
    expect(res).toEqual({ insertId: 0, affectedRows: 2 })
  })

  it('gives the first id of a multi-row insert', async () => {
    await wave('Wave 1')
    const [res] = await execute<RunResult>(
      'INSERT INTO migration_wave (source_org_id, target_org_id, name, owner, created_at, updated_at) VALUES ?',
      [[['s', 't', 'A', 'me', NOW, NOW], ['s', 't', 'B', 'me', NOW, NOW]]]
    )
    expect(res).toEqual({ insertId: 2, affectedRows: 2 })
  })

  it('matches nothing for an empty IN list', async () => {
    await wave('Wave 1')
    const [rows] = await query<Row[]>('SELECT id FROM migration_wave WHERE name IN (?)', [[]])
    expect(rows).toEqual([])
  })

  it('treats names case-insensitively (NOCASE)', async () => {
    await wave('Wave 1')
    const err = await wave('wave 1').catch((e: unknown) => e)
    expect(isUniqueViolation(err)).toBe(true)
    const [rows] = await query<Row[]>('SELECT id FROM migration_wave WHERE name = ?', ['WAVE 1'])
    expect(rows).toHaveLength(1)
  })

  it('round-trips JSON through jsonParam / parseJson', async () => {
    await execute("INSERT INTO business_groups (id, name, parent_organization_ids) VALUES ('bg', 'BG', ?)", [jsonParam(['a', 'b'])])
    const [rows] = await query<Row[]>("SELECT parent_organization_ids AS p FROM business_groups WHERE id = 'bg'")
    expect(parseJson(rows[0].p)).toEqual(['a', 'b'])
    expect(parseJson(null)).toBeNull()
  })
})

describe('transaction', () => {
  it('commits', async () => {
    const id = transaction((tx) => {
      const [res] = tx.execute<RunResult>(
        "INSERT INTO migration_wave (source_org_id, target_org_id, name, owner, created_at, updated_at) VALUES ('s', 't', 'T', 'me', ?, ?)",
        [NOW, NOW]
      )
      return res.insertId
    })
    const [rows] = await query<Row[]>('SELECT id FROM migration_wave')
    expect(rows).toEqual([{ id }])
  })

  it('rolls back when the body throws', async () => {
    expect(() =>
      transaction((tx) => {
        tx.execute("INSERT INTO business_groups (id, name) VALUES ('bg', 'BG')")
        throw new Error('boom')
      })
    ).toThrow('boom')
    const [rows] = await query<Row[]>('SELECT id FROM business_groups')
    expect(rows).toEqual([])
    expect(getDb().isTransaction).toBe(false)
  })

  it('refuses nesting and outside queries while open', () => {
    expect(() => transaction(() => transaction(() => 1))).toThrow(/Nested transaction/)
    expect(() => transaction(() => void query('SELECT 1'))).toThrow(/use its tx/)
    expect(getDb().isTransaction).toBe(false)
  })

  it('rejects an async body and rolls it back', async () => {
    expect(() =>
      transaction(async (tx) => {
        tx.execute("INSERT INTO business_groups (id, name) VALUES ('bg', 'BG')")
      })
    ).toThrow(/must be synchronous/)
    const [rows] = await query<Row[]>('SELECT id FROM business_groups')
    expect(rows).toEqual([])
  })
})

describe('upsert patterns repositories rely on', () => {
  it('ON CONFLICT ... DO UPDATE works against a named unique index', async () => {
    const sql = `INSERT INTO object_migration_mapping (source_org_id, target_org_id, phase, category, source_object_id, reconcile_status)
                 VALUES (?, ?, ?, ?, ?, ?)
                 ON CONFLICT (source_org_id, target_org_id, category, source_object_id)
                 DO UPDATE SET reconcile_status = excluded.reconcile_status`
    await execute(sql, ['s', 't', 'access_management', 'users', 'u1', 'pending'])
    await execute(sql, ['s', 't', 'access_management', 'users', 'u1', 'exists'])
    const [rows] = await query<Row[]>('SELECT reconcile_status FROM object_migration_mapping')
    expect(rows).toEqual([{ reconcile_status: 'exists' }])
  })

  it('a lock taken with ON CONFLICT ... WHERE expires_at < now only goes to one holder', async () => {
    const take = (holder: string, now: string, expires: string): Promise<[RunResult]> =>
      execute<RunResult>(
        `INSERT INTO migration_lock (source_org_id, module, scope_key, holder, acquired_at, expires_at)
         VALUES ('s', 'exchange', 'k', ?, ?, ?)
         ON CONFLICT (source_org_id, module, scope_key) DO UPDATE
           SET holder = excluded.holder, acquired_at = excluded.acquired_at, expires_at = excluded.expires_at
           WHERE migration_lock.expires_at < excluded.acquired_at`,
        [holder, now, expires]
      )
    expect((await take('a', NOW, '2026-10-23T10:05:00.000Z'))[0].affectedRows).toBe(1)
    expect((await take('b', '2026-10-23T10:01:00.000Z', '2026-10-23T10:06:00.000Z'))[0].affectedRows).toBe(0)
    expect((await take('b', '2026-10-23T10:06:00.000Z', '2026-10-23T10:11:00.000Z'))[0].affectedRows).toBe(1)
    const [rows] = await query<Row[]>('SELECT holder FROM migration_lock')
    expect(rows).toEqual([{ holder: 'b' }])
  })
})
