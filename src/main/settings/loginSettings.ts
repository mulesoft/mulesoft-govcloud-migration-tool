/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { app } from 'electron'
import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ALLOWED_ANYPOINT_HOSTS } from '../anypoint/allowedHosts'
import { checkSsoPortalUrl } from '../../shared/loginHosts'
import { logError } from '../logging/logger'

// What the Connect screen fills in next time (BROWSER_LOGIN_PLAN.md §4.6):
// the control plane, client ID and SSO portal link per side, and how that
// side signed in.
// Never a secret, a token or a username. Main reads and writes it; the
// renderer only gets the checked values.

export type LoginMethod = 'browser' | 'password'

export interface SavedLogin {
  baseUrl: string
  clientId: string
  method: LoginMethod
  // Browser sign-in from an SSO portal (BROWSER_LOGIN_PLAN.md §4.10).
  ssoPortalUrl?: string
}

export type LoginSettings = Partial<Record<'source' | 'target', SavedLogin>>

const CLIENT_ID = /^[A-Za-z0-9_-]{1,128}$/

function settingsPath(): string {
  return join(app.getPath('userData'), 'login-settings.json')
}

// A saved entry, or undefined when anything in it doesn't pass the same checks as a sign-in.
function checked(value: unknown): SavedLogin | undefined {
  const v = value as Partial<SavedLogin> | null
  if (!v || typeof v.baseUrl !== 'string' || typeof v.clientId !== 'string') return undefined
  if (v.method !== 'browser' && v.method !== 'password') return undefined
  if (!CLIENT_ID.test(v.clientId)) return undefined
  let url: URL
  try {
    url = new URL(v.baseUrl)
  } catch {
    return undefined
  }
  if (url.protocol !== 'https:' || !ALLOWED_ANYPOINT_HOSTS.includes(url.hostname)) return undefined
  const portal = typeof v.ssoPortalUrl === 'string' ? checkSsoPortalUrl(v.ssoPortalUrl) : undefined
  return { baseUrl: url.origin, clientId: v.clientId, method: v.method, ...(portal ? { ssoPortalUrl: portal } : {}) }
}

export function getLoginSettings(): LoginSettings {
  let raw: Record<string, unknown>
  try {
    raw = JSON.parse(readFileSync(settingsPath(), 'utf8'))
  } catch {
    return {}
  }
  const out: LoginSettings = {}
  for (const label of ['source', 'target'] as const) {
    const saved = checked(raw?.[label])
    if (saved) out[label] = saved
  }
  return out
}

// After a successful sign-in. A failure to save only costs retyping next time.
export function saveLogin(label: 'source' | 'target', login: SavedLogin): void {
  const saved = checked(login)
  if (!saved) return
  const all = { ...getLoginSettings(), [label]: saved }
  const file = settingsPath()
  try {
    writeFileSync(`${file}.tmp`, JSON.stringify(all, null, 2), { mode: 0o600 })
    renameSync(`${file}.tmp`, file)
  } catch (err) {
    logError(`could not save the sign-in settings — ${(err as Error).message}`, label)
  }
}
