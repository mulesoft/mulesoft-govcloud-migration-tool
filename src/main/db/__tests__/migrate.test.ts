/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { mkdtempSync, readdirSync, rmSync, utimesSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The upgrade path (SQLITE_MIGRATION_PLAN.md §5.2), with a pretend next
// version on top of the real ones. Its SQL (v2.sql) is swapped per test.
const v2 = vi.hoisted(() => ({ sql: 'CREATE TABLE extra_v2 (id INTEGER PRIMARY KEY) STRICT;' }))

vi.mock('../schema', async (importOriginal) => {
  const real = await importOriginal<typeof import('../schema')>()
  const migrations = [
    ...real.MIGRATIONS,
    {
      version: real.LATEST_VERSION + 1,
      get sql() {
        return v2.sql
      }
    }
  ]
  return { MIGRATIONS: migrations, LATEST_VERSION: real.LATEST_VERSION + 1 }
})

const { DbNewerThanAppError, migrate, schemaVersion } = await import('../migrate')
// The real latest version (an older app's database) and the pretend next one.
const OLD = (await vi.importActual<typeof import('../schema')>('../schema')).LATEST_VERSION
const NEW = OLD + 1

let dir: string
let file: string

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'gmt-migrate-'))
  file = path.join(dir, 'migration.db')
  v2.sql = 'CREATE TABLE extra_v2 (id INTEGER PRIMARY KEY) STRICT;'
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

// A database left on version OLD by an older app.
function oldDatabase(): DatabaseSync {
  const db = new DatabaseSync(file)
  const keep = v2.sql
  v2.sql = 'SELECT RAISE(ABORT, "stop at the old version")'
  try {
    migrate(db)
  } catch {
    // OLD committed; NEW rolled back.
  }
  v2.sql = keep
  return db
}

const tables = (db: DatabaseSync): number =>
  Number((db.prepare("SELECT COUNT(*) AS n FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").get() as { n: number }).n)

describe('migrate', () => {
  it('builds a fresh database to the latest version', () => {
    const db = new DatabaseSync(':memory:')
    expect(migrate(db)).toBe(NEW)
    expect(schemaVersion(db)).toBe(NEW)
    expect(tables(db)).toBe(51)
    db.close()
  })

  it('does nothing on a second run', () => {
    const db = new DatabaseSync(':memory:')
    migrate(db)
    v2.sql = 'SELECT RAISE(ABORT, "must not run")'
    expect(migrate(db)).toBe(NEW)
    db.close()
  })

  it('upgrades to the next version and keeps the data', () => {
    const db = oldDatabase()
    expect(schemaVersion(db)).toBe(OLD)
    db.prepare("INSERT INTO business_groups (id, name) VALUES ('root', 'Root')").run()
    migrate(db, file)
    expect(schemaVersion(db)).toBe(NEW)
    expect(db.prepare('SELECT name FROM business_groups').all()).toEqual([{ name: 'Root' }])
    db.close()
  })

  it('backs up before an upgrade, and the backup opens on the old version', () => {
    const db = oldDatabase()
    db.prepare("INSERT INTO business_groups (id, name) VALUES ('root', 'Root')").run()
    migrate(db, file)
    db.close()
    const bak = new DatabaseSync(`${file}.v${OLD}.bak`, { readOnly: true })
    expect(schemaVersion(bak)).toBe(OLD)
    expect(bak.prepare('SELECT id FROM business_groups').all()).toEqual([{ id: 'root' }])
    bak.close()
  })

  it('keeps only the newest two backups', () => {
    const old = new Date(Date.now() - 60_000)
    for (const v of [7, 8, 9]) {
      const f = `${file}.v${v}.bak`
      new DatabaseSync(f).close()
      utimesSync(f, old, old)
    }
    const db = oldDatabase()
    migrate(db, file)
    db.close()
    const baks = readdirSync(dir).filter((f) => f.endsWith('.bak'))
    expect(baks).toHaveLength(2)
    expect(baks).toContain(`migration.db.v${OLD}.bak`)
  })

  it('leaves the database on the old version when a migration fails', () => {
    const db = oldDatabase()
    v2.sql = 'CREATE TABLE extra_v2 (id INTEGER) STRICT; INSERT INTO nope VALUES (1);'
    expect(() => migrate(db, file)).toThrow(/no such table: nope/)
    expect(schemaVersion(db)).toBe(OLD)
    expect(db.prepare("SELECT name FROM sqlite_schema WHERE name = 'extra_v2'").get()).toBeUndefined()
    db.close()
  })

  it('refuses a database from a newer app', () => {
    const db = new DatabaseSync(':memory:')
    db.exec(`PRAGMA user_version = ${NEW + 1}`)
    expect(() => migrate(db)).toThrow(DbNewerThanAppError)
    db.close()
  })
})
