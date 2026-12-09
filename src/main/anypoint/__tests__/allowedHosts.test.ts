/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { describe, expect, it } from 'vitest'
import { CONTROL_PLANE_HOSTS, DEFAULT_CONTROL_PLANE } from '../../../shared/loginHosts'
import { ALLOWED_ANYPOINT_HOSTS } from '../allowedHosts'

describe('login hosts', () => {
  it('pre-fills GovCloud Plus as the control plane, and suggests it in the drop-down', () => {
    expect(DEFAULT_CONTROL_PLANE).toBe('https://gprod1.platform.mulesoft.com')
    expect(CONTROL_PLANE_HOSTS).toContain(new URL(DEFAULT_CONTROL_PLANE).hostname)
  })

  it('suggests GovCloud Plus in the drop-down, and only hosts main will send credentials to', () => {
    expect(CONTROL_PLANE_HOSTS).toContain('gprod1.platform.mulesoft.com')
    for (const host of CONTROL_PLANE_HOSTS) expect(ALLOWED_ANYPOINT_HOSTS, host).toContain(host)
  })

  it('lists bare lowercase hostnames only (no scheme, path or port)', () => {
    for (const host of ALLOWED_ANYPOINT_HOSTS) expect(host).toMatch(/^[a-z0-9]+(\.[a-z0-9-]+)+$/)
  })
})
