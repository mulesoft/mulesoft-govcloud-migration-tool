/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { describe, expect, it } from 'vitest'
import { checkSsoPortalUrl } from '../loginHosts'

describe('checkSsoPortalUrl', () => {
  it('accepts an https URL and returns it normalised', () => {
    expect(checkSsoPortalUrl('https://Example.COM/app/tile?x=1')).toBe('https://example.com/app/tile?x=1')
  })

  it('trims surrounding whitespace', () => {
    expect(checkSsoPortalUrl('  https://sso.example.com/  ')).toBe('https://sso.example.com/')
  })

  it.each([
    ['plain http', 'http://sso.example.com/'],
    ['embedded user info', ['https://user', ':', 'pass', '@sso.example.com/'].join('')],
    ['embedded username only', 'https://user@sso.example.com/'],
    ['javascript scheme', 'javascript:alert(1)'],
    ['file scheme', 'file:///etc/passwd'],
    ['not a URL', 'not a url'],
    ['empty string', ''],
    ['whitespace only', '   ']
  ])('rejects %s', (_label, raw) => {
    expect(checkSsoPortalUrl(raw)).toBeUndefined()
  })

  it('rejects a URL longer than 2048 characters', () => {
    const long = `https://sso.example.com/${'a'.repeat(2100)}`
    expect(checkSsoPortalUrl(long)).toBeUndefined()
  })

  it('accepts a URL right under the length limit', () => {
    const ok = `https://sso.example.com/${'a'.repeat(2000)}`
    expect(checkSsoPortalUrl(ok)).toBe(ok)
  })
})
