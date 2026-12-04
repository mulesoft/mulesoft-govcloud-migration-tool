/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'

// Guards the runtime the app ships with: test:db must run under Electron's Node,
// not a system Node with a different SQLite.
describe('runtime', () => {
  it('runs under Electron', () => {
    expect(process.versions.electron).toBeDefined()
  })

  it('has a SQLite with the features the schema relies on', () => {
    const db = new DatabaseSync(':memory:')
    const { v } = db.prepare('SELECT sqlite_version() AS v').get() as { v: string }
    const [major, minor] = v.split('.').map(Number)
    // ->> / json_each need 3.38; STRICT tables need 3.37.
    expect(major * 1000 + minor).toBeGreaterThanOrEqual(3038)
    expect(db.prepare('PRAGMA foreign_keys').get()).toEqual({ foreign_keys: 1 })
    db.close()
  })
})
