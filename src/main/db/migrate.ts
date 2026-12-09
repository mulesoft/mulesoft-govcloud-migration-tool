/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { readdirSync, rmSync, statSync } from 'node:fs'
import path from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { LATEST_VERSION, MIGRATIONS } from './schema'

// Brings a database to LATEST_VERSION (SQLITE_MIGRATION_PLAN.md §5.2). Runs inside
// openDb() before any repository can query. Each version is one transaction, so
// a failed migration leaves the file on the version before it.

export class DbNewerThanAppError extends Error {
  constructor(readonly version: number) {
    super(`Local database is schema version ${version}; this app supports up to ${LATEST_VERSION}`)
    this.name = 'DbNewerThanAppError'
  }
}

const KEEP_BACKUPS = 2

export function schemaVersion(db: DatabaseSync): number {
  return Number((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version)
}

// file: the database path, for the pre-upgrade backup; omit for ':memory:'.
export function migrate(db: DatabaseSync, file?: string): number {
  const from = schemaVersion(db)
  if (from > LATEST_VERSION) throw new DbNewerThanAppError(from)
  if (from === LATEST_VERSION) return from
  if (from > 0 && file) backup(db, file, from)
  for (const m of MIGRATIONS) {
    if (m.version <= from) continue
    db.exec('BEGIN IMMEDIATE')
    try {
      // Only bundled schema SQL (schema/index.ts) ever reaches here.
      db.exec(m.sql)
      // user_version can't be bound; the value is our own integer constant.
      db.exec('PRAGMA user_version = ' + String(Math.trunc(m.version)))
      db.exec('COMMIT')
    } catch (err) {
      if (db.isTransaction) db.exec('ROLLBACK')
      throw err
    }
  }
  return LATEST_VERSION
}

// A consistent copy next to the database, e.g. migration.db.v1.bak; the newest
// KEEP_BACKUPS are kept.
function backup(db: DatabaseSync, file: string, version: number): void {
  const target = `${file}.v${version}.bak`
  rmSync(target, { force: true })
  db.prepare('VACUUM INTO ?').run(target)
  const dir = path.dirname(file)
  const prefix = `${path.basename(file)}.v`
  const old = readdirSync(dir)
    .filter((f) => f.startsWith(prefix) && f.endsWith('.bak'))
    .map((f) => path.join(dir, f))
    .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)
    .slice(KEEP_BACKUPS)
  for (const f of old) rmSync(f, { force: true })
}
