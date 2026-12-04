/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

// Template for local dev login defaults. Copy this file to
// `devDefaults.local.ts` (already .gitignore'd — it will never be staged
// or committed) and fill in real credentials to skip retyping them on every
// test run. `devDefaults.local.ts` is loaded only in dev builds, and only
// when the "Fill dev defaults" button on the Connect screen is clicked.
export interface DevDefaultConnection {
  baseUrl: string
  clientId: string
  clientSecret: string
  username: string
  password: string
}

const source: DevDefaultConnection = {
  baseUrl: '',
  clientId: '',
  clientSecret: '',
  username: '',
  password: ''
}

const target: DevDefaultConnection = {
  baseUrl: '',
  clientId: '',
  clientSecret: '',
  username: '',
  password: ''
}

export const DEV_DEFAULTS: Record<'source' | 'target', DevDefaultConnection> = {
  source,
  target
}
