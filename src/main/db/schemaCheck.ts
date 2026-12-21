/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import type { DatabaseSync } from 'node:sqlite'
import { schemaVersion } from './migrate'
import { LATEST_VERSION } from './schema'

export const EXPECTED_TABLES = [
  'business_groups',
  'environments',
  'role_groups',
  'role_group_external_mappings',
  'role_group_role_assignments',
  'role_group_limits',
  'role_group_members',
  'org_limits',
  'cloudhub_org_config',
  'exchange_assets',
  'connected_apps',
  'connected_app_scopes',
  'users',
  'user_organizations',
  'user_roles',
  'user_identity_provider_profiles',
  'user_limits',
  'teams',
  'team_limits',
  'team_roles',
  'team_members',
  'sync_runs',
  'org_migration_mapping',
  'migration_phase_status',
  'migration_category_status',
  'object_migration_mapping',
  'target_business_groups',
  'target_environments',
  'target_teams',
  'target_users',
  'target_connected_apps',
  'target_role_groups',
  'trusted_domains',
  'target_trusted_domains',
  'runtime_app_artifacts',
  'catalog_objects',
  'catalog_refresh',
  'migration_wave',
  'migration_wave_scope',
  'migration_selection',
  'migration_plan',
  'migration_plan_item',
  'migration_run',
  'migration_run_item',
  'migration_follow_up',
  'migration_lock',
  'migration_log_run',
  'migration_log_entry',
  'migration_follow_up_history',
  'migration_plan_options',
  'identity_providers',
  'identity_provider_link',
  'user_target_pick',
  'network_setup_step',
  // a view
  'v_catalog'
] as const

export interface SchemaCheckResult {
  ok: boolean
  missingTables: string[]
  // Anything else that makes the database unsafe to use, in plain words.
  problems: string[]
}

// Columns and indexes need no check: they come with the schema version, and
// SQLite applies a version all-or-nothing (§5.3).
export function checkSchema(db: DatabaseSync): SchemaCheckResult {
  const rows = db.prepare("SELECT name FROM sqlite_schema WHERE type IN ('table', 'view')").all() as { name: string }[]
  const existing = new Set(rows.map((r) => r.name))
  const missingTables = EXPECTED_TABLES.filter((t) => !existing.has(t))
  const problems: string[] = []
  const version = schemaVersion(db)
  if (version !== LATEST_VERSION) problems.push(`schema version ${version}, expected ${LATEST_VERSION}`)
  if (pragma(db, 'foreign_keys') !== 1) problems.push('foreign keys are not enforced')
  const journal = String(pragma(db, 'journal_mode'))
  // An in-memory database (tests) can't use WAL.
  if (journal !== 'wal' && journal !== 'memory') problems.push(`journal mode is ${journal}, expected wal`)
  return { ok: missingTables.length === 0 && problems.length === 0, missingTables, problems }
}

// Full file check; slow on a large file, so on demand and after a failed open only.
export function quickCheck(db: DatabaseSync): string[] {
  const rows = db.prepare('PRAGMA quick_check').all() as { quick_check: string }[]
  return rows.map((r) => r.quick_check).filter((s) => s !== 'ok')
}

function pragma(db: DatabaseSync, name: 'foreign_keys' | 'journal_mode'): unknown {
  return Object.values(db.prepare(`PRAGMA ${name}`).get() ?? {})[0]
}
