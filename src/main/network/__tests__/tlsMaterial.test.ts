/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { describe, expect, it } from 'vitest'
import { getTlsMaterial, setTlsMaterial, type TlsMaterial } from '../tlsMaterial'

const material = (tag: string): TlsMaterial => ({ certPem: `cert-${tag}`, keyPem: `key-${tag}`, certFileName: `${tag}.crt`, keyFileName: `${tag}.key` })

describe('tlsMaterial store', () => {
  it('returns undefined for material that was never set', () => {
    expect(getTlsMaterial(900, 'never')).toBeUndefined()
  })

  it('returns what was stored for that wave and object', () => {
    const m = material('a')
    setTlsMaterial(901, 'lb-1', m)
    expect(getTlsMaterial(901, 'lb-1')).toBe(m)
  })

  it('keeps different waves and different objects apart', () => {
    setTlsMaterial(902, 'lb-1', material('w2'))
    setTlsMaterial(903, 'lb-1', material('w3'))
    setTlsMaterial(902, 'lb-2', material('o2'))
    expect(getTlsMaterial(902, 'lb-1')?.certPem).toBe('cert-w2')
    expect(getTlsMaterial(903, 'lb-1')?.certPem).toBe('cert-w3')
    expect(getTlsMaterial(902, 'lb-2')?.certPem).toBe('cert-o2')
  })

  it('does not confuse wave 1 + object "23" with wave 12 + object "3"', () => {
    setTlsMaterial(1, '23', material('x'))
    expect(getTlsMaterial(12, '3')).toBeUndefined()
  })

  it('replaces earlier material for the same wave and object', () => {
    setTlsMaterial(904, 'lb-1', material('old'))
    setTlsMaterial(904, 'lb-1', material('new'))
    expect(getTlsMaterial(904, 'lb-1')?.certPem).toBe('cert-new')
  })
})
