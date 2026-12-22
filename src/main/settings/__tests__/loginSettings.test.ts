/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = vi.hoisted(() => ({ path: '' }))
vi.mock('electron', () => ({ app: { getPath: () => dir.path } }))
vi.mock('../../logging/logger', () => ({ logInfo: vi.fn(), logError: vi.fn() }))

import { getLoginSettings, saveLogin } from '../loginSettings'

beforeEach(() => {
  dir.path = mkdtempSync(join(tmpdir(), 'login-settings-'))
})

afterEach(() => {
  rmSync(dir.path, { recursive: true, force: true })
})

describe('login settings', () => {
  it('keeps the origin and client ID per side, and nothing else', () => {
    saveLogin('source', { baseUrl: 'https://anypoint.mulesoft.com/home?x=1', clientId: 'abc123' })
    saveLogin('target', {
      baseUrl: 'https://anypoint.mulesoft.com',
      clientId: 'def456',
      // Extra fields from a caller are not written.
      ...({ clientSecret: 'nope' } as object)
    })
    expect(getLoginSettings()).toEqual({
      source: { baseUrl: 'https://anypoint.mulesoft.com', clientId: 'abc123' },
      target: { baseUrl: 'https://anypoint.mulesoft.com', clientId: 'def456' }
    })
    expect(readFileSync(join(dir.path, 'login-settings.json'), 'utf8')).not.toContain('nope')
  })

  it('drops entries that would not pass a sign-in check', () => {
    writeFileSync(
      join(dir.path, 'login-settings.json'),
      JSON.stringify({
        source: { baseUrl: 'https://evil.example.com', clientId: 'abc' },
        target: { baseUrl: 'http://anypoint.mulesoft.com', clientId: 'abc' }
      })
    )
    expect(getLoginSettings()).toEqual({})
    saveLogin('source', { baseUrl: 'https://anypoint.mulesoft.com', clientId: 'bad id!' })
    expect(getLoginSettings()).toEqual({})
  })

  it('keeps a valid SSO portal link and drops one that is not https', () => {
    saveLogin('source', { baseUrl: 'https://eu1.anypoint.mulesoft.com', clientId: 'abc', ssoPortalUrl: 'https://example.okta.com/home/app_1/0oa1/aln1' })
    saveLogin('target', { baseUrl: 'https://anypoint.mulesoft.com', clientId: 'def', ssoPortalUrl: 'http://x.example.com' })
    expect(getLoginSettings()).toEqual({
      source: { baseUrl: 'https://eu1.anypoint.mulesoft.com', clientId: 'abc', ssoPortalUrl: 'https://example.okta.com/home/app_1/0oa1/aln1' },
      target: { baseUrl: 'https://anypoint.mulesoft.com', clientId: 'def' }
    })
  })

  it('keeps custom callback ports, and does not store the defaults', () => {
    saveLogin('source', { baseUrl: 'https://anypoint.mulesoft.com', clientId: 'abc', loopbackPorts: [54100, 53682] })
    saveLogin('target', { baseUrl: 'https://anypoint.mulesoft.com', clientId: 'def', loopbackPorts: [53682, 53683] })
    expect(getLoginSettings()).toEqual({
      source: { baseUrl: 'https://anypoint.mulesoft.com', clientId: 'abc', loopbackPorts: [54100, 53682] },
      target: { baseUrl: 'https://anypoint.mulesoft.com', clientId: 'def' }
    })
  })

  it('drops bad ports but keeps the rest of the entry', () => {
    writeFileSync(
      join(dir.path, 'login-settings.json'),
      JSON.stringify({ source: { baseUrl: 'https://anypoint.mulesoft.com', clientId: 'abc', loopbackPorts: [80, 'x'] } })
    )
    expect(getLoginSettings()).toEqual({
      source: { baseUrl: 'https://anypoint.mulesoft.com', clientId: 'abc' }
    })
  })

  it('reads a missing or broken file as empty', () => {
    expect(getLoginSettings()).toEqual({})
    writeFileSync(join(dir.path, 'login-settings.json'), '{not json')
    expect(getLoginSettings()).toEqual({})
  })
})
