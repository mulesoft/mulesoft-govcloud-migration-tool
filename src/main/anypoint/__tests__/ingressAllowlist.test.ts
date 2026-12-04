/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { describe, expect, it } from 'vitest'
import { planIngressAllowlist } from '../privateSpaces'

const def = [
  { cidrBlock: '0.0.0.0/0', protocol: 'tcp', fromPort: 80, toPort: 80, type: 'inbound' },
  { cidrBlock: '0.0.0.0/0', protocol: 'tcp', fromPort: 443, toPort: 443, type: 'inbound' },
  { cidrBlock: '10.0.0.0/8', protocol: 'tcp', fromPort: 22, toPort: 22, type: 'inbound' }
]

describe('planIngressAllowlist', () => {
  it('replaces the open defaults when the allowlist is restrictive', () => {
    const r = planIngressAllowlist(def, ['203.0.113.0/24', '198.51.100.10'])
    expect(r.removed).toBe(2)
    expect(r.added).toEqual(['203.0.113.0/24', '198.51.100.10/32'])
    expect(r.rules.map((x) => x.cidrBlock)).toEqual(['10.0.0.0/8', '203.0.113.0/24', '198.51.100.10/32'])
  })
  it('keeps the defaults when the allowlist includes 0.0.0.0/0', () => {
    const r = planIngressAllowlist(def, ['0.0.0.0/0', '10.0.0.0/16'])
    expect(r.removed).toBe(0)
    expect(r.added).toEqual(['10.0.0.0/16'])
  })
  it('reports invalid entries and is idempotent', () => {
    const r = planIngressAllowlist(def, ['999.1.1.1', 'nope', '10.1.0.0/16'])
    expect(r.invalid).toEqual(['999.1.1.1', 'nope'])
    const again = planIngressAllowlist(r.rules, ['10.1.0.0/16'])
    expect(again.added).toEqual([])
    expect(again.removed).toBe(0)
  })
})
