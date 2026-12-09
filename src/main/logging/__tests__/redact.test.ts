/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { describe, expect, it } from 'vitest'
import { cleanPath, redact, registerSecret } from '../redact'

describe('redact: JSON pairs', () => {
  it('masks a string value and leaves other keys alone', () => {
    expect(redact('{"password":"hunter2","user":"bob"}')).toBe('{"password":"***","user":"bob"}')
  })

  it('masks a numeric / bare value', () => {
    expect(redact('{"token": 12345, "n": 1}')).toBe('{"token": ***, "n": 1}')
  })

  it('masks inside an escaped JSON string', () => {
    expect(redact('body={\\"client_secret\\":\\"abc123\\"}')).toBe('body={\\"client_secret\\":\\"***\\"}')
  })

  it('matches keys case-insensitively', () => {
    expect(redact('{"Authorization":"abc"}')).toBe('{"Authorization":"***"}')
  })

  it('keeps values with escaped quotes together', () => {
    expect(redact('{"password":"a\\"b","x":1}')).toBe('{"password":"***","x":1}')
  })

  it('masks the leaf names of sensitive policy fields', () => {
    expect(redact('{"ldapServerUserPassword":"p@ss","name":"policy"}')).toBe('{"ldapServerUserPassword":"***","name":"policy"}')
  })

  it('only matches the exact key, not a longer key that contains it', () => {
    expect(redact('{"tokenType":"Bearer-ish","password":"x"}')).toBe('{"tokenType":"Bearer-ish","password":"***"}')
  })
})

describe('redact: key=value pairs', () => {
  it('masks a form / query-string value', () => {
    expect(redact('grant_type=password&client_secret=abc123&scope=read')).toBe('grant_type=password&client_secret=***&scope=read')
  })

  it('masks a value after a query-string separator', () => {
    expect(redact('GET /x?password=abc&page=2')).toBe('GET /x?password=***&page=2')
  })

  it('masks a value after whitespace or comma', () => {
    expect(redact('login failed, password=abc user=bob')).toBe('login failed, password=*** user=bob')
  })

  it('does not mask a key that is only the tail of another word', () => {
    expect(redact('mypassword=abc')).toBe('mypassword=abc')
  })
})

describe('redact: authorization headers', () => {
  it('masks a Bearer token', () => {
    expect(redact('Authorization: Bearer abcdefgh12345.xyz')).toBe('Authorization: Bearer ***')
  })

  it('masks Basic credentials (base64 with a digit, + / or =)', () => {
    // Built at runtime so no credential-shaped literal lives in source (secret scanning).
    const basic = Buffer.from('user:password1').toString('base64') // ends in '=' padding
    expect(redact(`Authorization: Basic ${basic}`)).toBe('Authorization: Basic ***')
  })

  it('leaves the word "Basic" in prose alone', () => {
    expect(redact('Basic authentication is enabled')).toBe('Basic authentication is enabled')
  })

  it('leaves a short Bearer word alone', () => {
    expect(redact('Bearer abc')).toBe('Bearer abc')
  })
})

describe('redact: URLs', () => {
  it('strips the query from a signed URL', () => {
    expect(redact('GET https://bucket.s3.amazonaws.com/key?X-Amz-Signature=deadbeef&X-Amz-Date=2026 done')).toBe(
      'GET https://bucket.s3.amazonaws.com/key?*** done'
    )
  })

  it('treats token / sig / Expires parameters as signing', () => {
    expect(redact('https://x.example.com/f?sig=abc')).toBe('https://x.example.com/f?***')
    expect(redact('https://x.example.com/f?a=1&Expires=99')).toBe('https://x.example.com/f?***')
  })

  it('keeps an ordinary URL with a harmless query', () => {
    expect(redact('GET https://anypoint.mulesoft.com/accounts/api/me?page=2')).toBe('GET https://anypoint.mulesoft.com/accounts/api/me?page=2')
  })

  it('leaves text without anything sensitive untouched', () => {
    const s = 'Created business group "Finance" (id 1234) in 120 ms'
    expect(redact(s)).toBe(s)
  })
})

describe('registerSecret', () => {
  it('masks every occurrence of a registered exact value', () => {
    registerSecret('zq-Unique-Secret-1')
    expect(redact('a zq-Unique-Secret-1 b zq-Unique-Secret-1')).toBe('a *** b ***')
  })

  it('ignores empty, undefined and very short values', () => {
    registerSecret('', undefined, null, 'abc')
    expect(redact('abc and empty')).toBe('abc and empty')
  })

  it('accepts several values at once', () => {
    registerSecret('multi-one-9x', 'multi-two-9x')
    expect(redact('multi-one-9x / multi-two-9x')).toBe('*** / ***')
  })
})

describe('cleanPath', () => {
  it('drops the query string', () => {
    expect(cleanPath('/accounts/api/me?access_token=abc')).toBe('/accounts/api/me')
  })

  it('redacts a secret that is part of the path itself', () => {
    registerSecret('path-secret-77')
    expect(cleanPath('/files/path-secret-77/download')).toBe('/files/***/download')
  })

  it('returns a clean path unchanged', () => {
    expect(cleanPath('/a/b/c')).toBe('/a/b/c')
  })
})
