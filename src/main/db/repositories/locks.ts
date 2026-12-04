/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { execute, query, type Row } from '../db'

// migration_lock (MIGRATION_WORKSPACE_PLAN.md §6.3, SQLITE_MIGRATION_PLAN.md §8.4):
// one Execute at a time per source org + module + scope. There is one app
// instance per machine, so this only blocks a second Execute on a scope that is
// already running in this session. A lease: the holder renews it while it runs;
// a crash leftover is cleared when the database is opened (§8.3).
//
// Times are bound as ISO text (toISOString), so text comparison is time order.

// Takes the lock if it's free or expired, else leaves it alone. In DO UPDATE the
// unqualified columns are the existing row and excluded.* the new one; the WHERE
// skips the update (holder unchanged) while the existing lease is unexpired.
export async function acquireLock(args: {
  sourceOrgId: string
  module: string
  scopeKey: string
  holder: string
  leaseSeconds: number
}): Promise<boolean> {
  const now = new Date()
  await execute(
    `INSERT INTO migration_lock (source_org_id, module, scope_key, holder, acquired_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (source_org_id, module, scope_key) DO UPDATE SET
       holder = excluded.holder, acquired_at = excluded.acquired_at, expires_at = excluded.expires_at
     WHERE migration_lock.expires_at < excluded.acquired_at`,
    [args.sourceOrgId, args.module, args.scopeKey, args.holder, now, new Date(now.getTime() + args.leaseSeconds * 1000)]
  )
  const [rows] = await query<Row[]>(
    'SELECT holder FROM migration_lock WHERE source_org_id = ? AND module = ? AND scope_key = ?',
    [args.sourceOrgId, args.module, args.scopeKey]
  )
  return rows[0]?.holder === args.holder
}

export async function renewLock(args: {
  sourceOrgId: string
  module: string
  scopeKey: string
  holder: string
  leaseSeconds: number
}): Promise<void> {
  await execute(
    `UPDATE migration_lock SET expires_at = ?
      WHERE source_org_id = ? AND module = ? AND scope_key = ? AND holder = ?`,
    [new Date(Date.now() + args.leaseSeconds * 1000), args.sourceOrgId, args.module, args.scopeKey, args.holder]
  )
}

export async function releaseLock(args: { sourceOrgId: string; module: string; scopeKey: string; holder: string }): Promise<void> {
  await execute(
    'DELETE FROM migration_lock WHERE source_org_id = ? AND module = ? AND scope_key = ? AND holder = ?',
    [args.sourceOrgId, args.module, args.scopeKey, args.holder]
  )
}

// Whether someone holds an unexpired lock.
export async function isLocked(sourceOrgId: string, module: string, scopeKey: string): Promise<boolean> {
  const [rows] = await query<Row[]>(
    `SELECT 1 FROM migration_lock
      WHERE source_org_id = ? AND module = ? AND scope_key = ? AND expires_at >= ?`,
    [sourceOrgId, module, scopeKey, new Date()]
  )
  return rows.length > 0
}
