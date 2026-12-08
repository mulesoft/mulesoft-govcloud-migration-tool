/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { describe, expect, it } from 'vitest'
import { BROWSER_LOGIN_HOSTS, CONTROL_PLANE_HOSTS, DEFAULT_CONTROL_PLANE } from '../../../shared/loginHosts'
import { ALLOWED_ANYPOINT_HOSTS, BROWSER_LOGIN_HOSTS as REEXPORTED } from '../allowedHosts'

describe('login hosts', () => {
  it('uses the US commercial control plane by default, and it offers browser sign-in', () => {
    expect(DEFAULT_CONTROL_PLANE).toBe('https://anypoint.mulesoft.com')
    expect(BROWSER_LOGIN_HOSTS).toContain(new URL(DEFAULT_CONTROL_PLANE).hostname)
  })

  it('only offers browser sign-in on hosts that main will send credentials to', () => {
    for (const host of BROWSER_LOGIN_HOSTS) expect(ALLOWED_ANYPOINT_HOSTS, host).toContain(host)
  })

  it('suggests GovCloud Plus in the drop-down, and only hosts main will send credentials to', () => {
    expect(CONTROL_PLANE_HOSTS).toContain('gprod1.platform.mulesoft.com')
    for (const host of CONTROL_PLANE_HOSTS) expect(ALLOWED_ANYPOINT_HOSTS, host).toContain(host)
  })

  it('re-exports the same browser-login list from main', () => {
    expect(REEXPORTED).toBe(BROWSER_LOGIN_HOSTS)
  })

  it('lists bare lowercase hostnames only (no scheme, path or port)', () => {
    for (const host of ALLOWED_ANYPOINT_HOSTS) expect(host).toMatch(/^[a-z0-9]+(\.[a-z0-9-]+)+$/)
  })
})
