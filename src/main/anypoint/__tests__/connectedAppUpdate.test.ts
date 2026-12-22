/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { describe, expect, it } from 'vitest'
import { connectedAppUpdate } from '../connectedAppUpdate'

const JWT = 'urn:ietf:params:oauth:grant-type:jwt-bearer'
const target = {
  client_id: 'abc123',
  client_name: 'test-cicd',
  grant_types: [JWT],
  redirect_uris: ['https://google.com'],
  scopes: ['full'],
  public_keys: ['-----BEGIN PUBLIC KEY-----x'],
  client_uri: 'https://google.com',
  audience: 'internal',
  enabled: true
}

describe('connectedAppUpdate', () => {
  it('adds the missing scopes and keeps the rest of the app as the target has it', () => {
    const source = { ...target, client_id: 'src', scopes: ['full', 'manage:exchange', 'view:design_center'] }
    const u = connectedAppUpdate('test-cicd', source, target, ['full', 'manage:exchange'])
    expect(u.scopesAdded).toEqual(['manage:exchange'])
    expect(u.changes).toEqual([])
    expect(u.body).toEqual({
      client_name: 'test-cicd',
      grant_types: [JWT],
      redirect_uris: ['https://google.com'],
      scopes: ['full', 'manage:exchange'],
      public_keys: ['-----BEGIN PUBLIC KEY-----x'],
      audience: 'internal',
      client_id: 'abc123',
      enabled: true,
      client_uri: 'https://google.com'
    })
  })

  it('never sends a secret, nor Design Center scopes', () => {
    const u = connectedAppUpdate('a', { scopes: ['full', 'edit:design_center'] }, { ...target, client_secret: 'x', scopes: [] }, ['full'])
    expect(u.body).not.toHaveProperty('client_secret')
    expect(u.body?.scopes).toEqual(['full'])
  })

  it('follows the source grant types, redirect URIs, audience and enabled', () => {
    const source = { grant_types: ['authorization_code', 'refresh_token'], redirect_uris: ['https://a', 'https://b'], audience: 'everyone', enabled: false }
    const u = connectedAppUpdate('a', source, target, ['full'])
    expect(u.scopesAdded).toEqual([])
    expect(u.changes).toEqual([
      `grant types: ${JWT} → authorization_code, refresh_token`,
      'redirect URIs: https://google.com → https://a, https://b',
      'audience: internal → everyone',
      'enabled: true → false'
    ])
    expect(u.body).toMatchObject({ grant_types: ['authorization_code', 'refresh_token'], audience: 'everyone', enabled: false })
  })

  it('never removes a scope the target has', () => {
    const u = connectedAppUpdate('a', {}, { ...target, scopes: ['full', 'read:exchange'] }, ['manage:exchange'])
    expect(u.body?.scopes).toEqual(['full', 'read:exchange', 'manage:exchange'])
    expect(u.scopesKept).toEqual(['full', 'read:exchange'])
  })

  it('sends nothing when the target already matches (order of lists ignored)', () => {
    const source = { ...target, grant_types: [JWT], redirect_uris: ['https://google.com'] }
    const u = connectedAppUpdate('test-cicd', source, { ...target, scopes: ['manage:exchange', 'full'] }, ['full', 'manage:exchange'])
    expect(u.body).toBeUndefined()
    expect(u.changes).toEqual([])
  })

  it("fills the target's empty public keys from the source", () => {
    const u = connectedAppUpdate('a', { public_keys: ['k'] }, { ...target, public_keys: [] }, ['manage:exchange'])
    expect(u.body?.public_keys).toEqual(['k'])
  })
})
