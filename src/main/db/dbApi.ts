/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { closeDb, getDb, openDb, transaction, type RunResult } from './db'
import { migrate } from './migrate'
import { checkSchema, quickCheck } from './schemaCheck'
import { discoverKey } from './repositories/followUpKey'
import { renameLegacyFollowUpReasons } from './legacyFollowUpReasons'
import type { WorkspaceModule } from '../../shared/workspaceTypes'
import { logError, logInfo } from '../logging/logger'

export interface DbStatus {
  // false: the file couldn't be opened, so nothing is saved this session
  ok: boolean
}

// Opens the local database file and brings it to the latest schema
// (SQLITE_MIGRATION_PLAN.md §8.1). Called once at startup; a failure is logged
// and the app runs without persistence (the Connect screen says so).
export function openLocalDb(file: string): void {
  try {
    openDb(file, { onOpen: (db) => migrate(db, file) })
    logInfo(`Local database opened — ${file}`)
  } catch (err) {
    logError(`Local database — failed to open ${file}: ${describe(err)}`)
    return
  }
  try {
    logSchemaProblems()
    sweep()
    fillFollowUpKeys()
    const renamed = renameLegacyFollowUpReasons()
    if (renamed) logInfo(`Local database — ${renamed} API Manager follow-up kind(s) renamed from codes to names`)
  } catch (err) {
    logError(`Local database — startup check failed: ${describe(err)}`)
  }
}

// The migration just ran, so a problem here is a bug in a migration, not
// something the user can fix (SQLITE_MIGRATION_PLAN.md §8.2.1).
function logSchemaProblems(): void {
  const { ok, missingTables, problems } = checkSchema(getDb())
  if (ok) return
  logError(
    `Local database — schema check failed: ${missingTables.length} missing table(s)` +
      `${missingTables.length ? ` (${missingTables.join(', ')})` : ''}` +
      `${problems.length ? `; ${problems.join('; ')}` : ''}`
  )
}

// Crash leftovers (§8.3). One app instance, so at open nothing can still be
// running: every lock is dead, and running runs and log runs were interrupted
// (resume reads their items).
// Execute runs left 'running' stay so: workspaceService.abortInterruptedRuns
// aborts them once the database is open and writes their follow-ups (F52).
function sweep(): void {
  const now = new Date()
  const [locks, logRuns] = transaction((tx) => [
    tx.execute<RunResult>('DELETE FROM migration_lock')[0],
    tx.execute<RunResult>(
      "UPDATE migration_log_run SET status = 'aborted', finished_at = COALESCE(finished_at, ?) WHERE status = 'running'",
      [now]
    )[0]
  ])
  if (locks.affectedRows || logRuns.affectedRows) {
    logInfo(`Local database — cleared ${locks.affectedRows} lock(s) and ${logRuns.affectedRows} interrupted log run(s) from the last session`)
  }
}

// Follow-ups raised before schema v4 get the Discover row they show on (F12). Runs once per row.
function fillFollowUpKeys(): void {
  transaction((tx) => {
    const [rows] = tx.query<Record<string, unknown>[]>(
      'SELECT id, module, category, source_object_id FROM migration_follow_up WHERE discover_link IS NULL'
    )
    for (const r of rows) {
      const k = discoverKey(r.module as WorkspaceModule, String(r.category), String(r.source_object_id))
      tx.execute('UPDATE migration_follow_up SET discover_category = ?, discover_object_id = ?, discover_link = ? WHERE id = ?', [
        k.category,
        k.objectId,
        k.link,
        Number(r.id)
      ])
    }
  })
}

export function closeLocalDb(): void {
  try {
    closeDb()
  } catch (err) {
    logError(`Local database — failed to close: ${(err as Error).message}`)
  }
}

// The open failure itself was logged by openLocalDb().
export function getDbStatus(): DbStatus {
  try {
    getDb()
    return { ok: true }
  } catch {
    return { ok: false }
  }
}

// The reason for the log, with a corrupt file named as such (§8.2). Never
// deletes or moves the file.
function describe(err: unknown): string {
  const message = (err as Error)?.message ?? String(err)
  try {
    const bad = quickCheck(getDb())
    if (bad.length > 0) return `${message} (file is corrupt: ${bad.slice(0, 3).join('; ')})`
  } catch {
    // Not open: the message already says why.
  }
  return message
}
