/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { migrate } from '../migrate'
import { checkSchema, EXPECTED_TABLES, quickCheck } from '../schemaCheck'

// The schema as the app had it before SQLite (SQLITE_MIGRATION_PLAN.md §4): every
// table, index and foreign key, plus the rules SQLite adds.

let db: DatabaseSync

beforeEach(() => {
  db = new DatabaseSync(':memory:', { enableForeignKeyConstraints: true })
  migrate(db)
})
afterEach(() => db.close())

const names = (type: string): string[] =>
  (
    db.prepare("SELECT name FROM sqlite_schema WHERE type = ? AND name NOT LIKE 'sqlite_%' ORDER BY name").all(type) as {
      name: string
    }[]
  ).map((r) => r.name)

describe('schema', () => {
  it('has exactly the expected tables and the view', () => {
    expect([...names('table'), ...names('view')].sort()).toEqual([...EXPECTED_TABLES].sort())
  })

  it('has every earlier index and unique key (76), plus the v2 log-order, v4 follow-up Discover and v8 user pick indexes', () => {
    expect(names('index')).toHaveLength(79)
    expect(names('index')).toContain('idx_log_entry_time')
    expect(names('index')).toContain('uq_user_target_pick_target')
    expect(names('index')).toContain('idx_migration_follow_up_discover')
  })

  it('has every earlier foreign key (39), plus the v9 network Set up one', () => {
    let fks = 0
    for (const t of names('table')) {
      const ids = new Set((db.prepare('SELECT id FROM pragma_foreign_key_list(?)').all(t) as { id: number }[]).map((r) => r.id))
      fks += ids.size
    }
    expect(fks).toBe(40)
  })

  it('makes every table STRICT', () => {
    const loose = (db.prepare("SELECT name FROM pragma_table_list WHERE type = 'table' AND strict = 0 AND name NOT LIKE 'sqlite_%'").all() as {
      name: string
    }[]).map((r) => r.name)
    expect(loose).toEqual([])
  })

  it('passes checkSchema and quick_check', () => {
    expect(checkSchema(db)).toEqual({ ok: true, missingTables: [], problems: [] })
    expect(quickCheck(db)).toEqual([])
  })

  it('reports a missing table', () => {
    db.exec('DROP TABLE migration_plan_options')
    const res = checkSchema(db)
    expect(res.ok).toBe(false)
    expect(res.missingTables).toEqual(['migration_plan_options'])
  })

  it('stores no secrets: no column is named for one', () => {
    // Timestamps and flags about a secret are fine; the secret itself never is.
    const allowed = new Set([
      'client_secret_updated_at',
      'password_updated_at',
      'last_token_issued_at',
      'generate_iss_claim_without_token',
      'anypoint_security_tokenization_enabled'
    ])
    const found: string[] = []
    for (const t of names('table')) {
      for (const c of db.prepare('SELECT name FROM pragma_table_info(?)').all(t) as { name: string }[]) {
        if (/secret|password|token|private_key|credential/i.test(c.name) && !allowed.has(c.name)) found.push(`${t}.${c.name}`)
      }
    }
    expect(found).toEqual([])
  })

  it('rejects invalid JSON in a JSON column', () => {
    db.prepare("INSERT INTO business_groups (id, name) VALUES ('bg1', 'Root')").run()
    expect(() => db.prepare("UPDATE business_groups SET parent_organization_ids = '[oops' WHERE id = 'bg1'").run()).toThrow(
      /CHECK constraint failed/
    )
  })

  it('enforces foreign keys', () => {
    expect(() => db.prepare("INSERT INTO environments (id, organization_id, name) VALUES ('e1', 'nope', 'Dev')").run()).toThrow(
      /FOREIGN KEY constraint failed/
    )
  })
})

describe('v_catalog', () => {
  it('keeps grant_types an array inside summary_json', () => {
    db.prepare("INSERT INTO business_groups (id, name) VALUES ('root', 'Root')").run()
    db.prepare(
      "INSERT INTO connected_apps (client_id, client_name, org_id, grant_types) VALUES ('c1', 'App', 'root', '[\"client_credentials\",\"password\"]')"
    ).run()
    const row = db.prepare("SELECT org_id, summary_json FROM v_catalog WHERE category = 'connected_apps'").get() as {
      org_id: string
      summary_json: string
    }
    expect(row.org_id).toBe('root')
    expect(JSON.parse(row.summary_json)).toEqual({ grant_types: ['client_credentials', 'password'] })
  })

  it('takes org_id and parent from parent_organization_ids', () => {
    db.prepare("INSERT INTO business_groups (id, name) VALUES ('root', 'Root')").run()
    db.prepare("INSERT INTO business_groups (id, name, parent_organization_ids) VALUES ('child', 'Child', '[\"root\",\"mid\"]')").run()
    const row = db.prepare("SELECT org_id, parent_object_id, natural_key FROM v_catalog WHERE object_id = 'child'").get()
    expect(row).toEqual({ org_id: 'root', parent_object_id: 'mid', natural_key: 'child' })
  })
})
