/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { OMNI_POLICY_MAP } from '../policyTemplates/gatewayPolicies'

// A mapped Omni Gateway policy must take the source policy's config as it is:
// the same fields, the same required ones and the same secret fields.

type Json = Record<string, unknown>
const dir = join(__dirname, '..', 'policyTemplates')
const index = JSON.parse(readFileSync(join(dir, 'index.json'), 'utf8')) as { policies: { assetId: string }[] }
const catalogIds = new Set(index.policies.map((p) => p.assetId))
const schema = (file: string): Json => (JSON.parse(readFileSync(join(dir, file), 'utf8')) as { configuration: Json }).configuration
const props = (s: Json): Record<string, Json> => (s.properties ?? {}) as Record<string, Json>

// Property names at the top level and in if/then/else branches.
function keys(s: Json): Set<string> {
  const out = new Set(Object.keys(props(s)))
  for (const b of (s.allOf ?? []) as Json[]) {
    for (const part of [b, b.then, b.else] as (Json | undefined)[]) for (const k of Object.keys(props(part ?? {}))) out.add(k)
  }
  return out
}

function sensitive(s: Json, prefix = ''): string[] {
  const out: string[] = []
  for (const branch of [s, ...((s.allOf ?? []) as Json[]).flatMap((b) => [b, b.then, b.else])] as (Json | undefined)[]) {
    for (const [k, p] of Object.entries(props(branch ?? {}))) {
      const tags = ((p['@context'] as Json | undefined)?.['@characteristics'] ?? []) as string[]
      if (tags.includes('security:sensitive')) out.push(prefix + k)
      if (p.properties) out.push(...sensitive(p, `${prefix}${k}.`))
      const items = p.items as Json | undefined
      if (items?.properties) out.push(...sensitive(items, `${prefix}${k}[].`))
    }
  }
  return [...new Set(out)].sort()
}

describe('OMNI_POLICY_MAP', () => {
  it('maps catalog policies to catalog policies with the same config fields', () => {
    for (const [from, to] of Object.entries(OMNI_POLICY_MAP)) {
      expect(catalogIds.has(from), from).toBe(true)
      expect(catalogIds.has(to), to).toBe(true)
      const a = schema(`schemas/${from}.json`)
      const b = schema(`schemas/${to}.json`)
      expect([...keys(a)].sort(), from).toEqual([...keys(b)].sort())
      expect(a.required, from).toEqual(b.required)
      expect(sensitive(b), to).toEqual(sensitive(a))
    }
  })
})
