/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import v1 from './001_initial.sql?raw'
import v2 from './002_log_entry_time.sql?raw'
import v3 from './003_exchange_drop_api_groups.sql?raw'
import v4 from './004_follow_up_discover_key.sql?raw'
import v5 from './005_user_access.sql?raw'
import v6 from './006_run_item_details.sql?raw'
import v7 from './007_identity_providers.sql?raw'
import v8 from './008_user_match.sql?raw'
import v9 from './009_network_setup.sql?raw'

// Bundled into out/main by electron-vite, so a packaged app needs no schema
// file on disk. Ordered and append-only: a released entry is never edited;
// a change ships as the next version (SQLITE_MIGRATION_PLAN.md §5.2).
export const MIGRATIONS: readonly { version: number; sql: string }[] = [
  { version: 1, sql: v1 },
  { version: 2, sql: v2 },
  { version: 3, sql: v3 },
  { version: 4, sql: v4 },
  { version: 5, sql: v5 },
  { version: 6, sql: v6 },
  { version: 7, sql: v7 },
  { version: 8, sql: v8 },
  { version: 9, sql: v9 }
]

export const LATEST_VERSION = MIGRATIONS[MIGRATIONS.length - 1].version
