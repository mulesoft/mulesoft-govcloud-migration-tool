/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import type { DevDefaultConnection } from './devDefaults.example'

// import.meta.glob with a literal pattern resolves to {} when the file is
// absent — this is how the optional, gitignored devDefaults.local.ts stays
// build-safe for anyone who hasn't created it.
const localModules = import.meta.glob('./devDefaults.local.ts', { eager: true }) as Record<
  string,
  { DEV_DEFAULTS: Record<'source' | 'target', DevDefaultConnection> }
>
const local = Object.values(localModules)[0]

export const DEV_DEFAULTS: Record<'source' | 'target', DevDefaultConnection> | undefined =
  local?.DEV_DEFAULTS
