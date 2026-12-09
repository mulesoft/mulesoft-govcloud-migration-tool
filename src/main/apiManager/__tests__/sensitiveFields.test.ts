/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { SENSITIVE_FIELDS } from '../policyTemplates/sensitiveFields'

// SENSITIVE_FIELDS is generated from the bundled policy catalog. These tests
// keep it in step with the schemas shipped next to it: a template whose schema
// tags a field `security:sensitive` must be listed, and nothing may be listed
// that the catalog does not have (the source never returns these values, so a
// missing entry means a secret silently not being flagged for re-entry).

const dir = join(__dirname, '..', 'policyTemplates')
const schemaDir = join(dir, 'schemas')
const schemaIds = readdirSync(schemaDir).filter((f) => f.endsWith('.json')).map((f) => f.replace(/\.json$/, ''))
const schemaText = (id: string): string => readFileSync(join(schemaDir, `${id}.json`), 'utf8')
const tagged = schemaIds.filter((id) => schemaText(id).includes('security:sensitive'))

describe('SENSITIVE_FIELDS', () => {
  it('has a schema in the bundled catalog for every policy it lists', () => {
    for (const id of Object.keys(SENSITIVE_FIELDS)) expect(schemaIds, id).toContain(id)
  })

  it('lists exactly the policies whose schema tags a field as security:sensitive', () => {
    expect(Object.keys(SENSITIVE_FIELDS).sort()).toEqual([...tagged].sort())
  })

  it('lists at least one field per policy, with no blanks or duplicates', () => {
    for (const [id, fields] of Object.entries(SENSITIVE_FIELDS)) {
      expect(fields.length, id).toBeGreaterThan(0)
      expect(fields.every((f) => f.trim() !== ''), id).toBe(true)
      expect(new Set(fields).size, `duplicates in ${id}`).toBe(fields.length)
    }
  })

  it('uses dotted paths, with [] marking array items', () => {
    for (const fields of Object.values(SENSITIVE_FIELDS)) {
      for (const f of fields) expect(f).toMatch(/^[A-Za-z][A-Za-z0-9]*(\[\])?(\.[A-Za-z][A-Za-z0-9]*(\[\])?)*$/)
    }
  })

  it('names fields that exist in the policy schema (the last path segment is a property)', () => {
    for (const [id, fields] of Object.entries(SENSITIVE_FIELDS)) {
      const text = schemaText(id)
      for (const field of fields) {
        const leaf = field.split('.').pop()!.replace(/\[\]$/, '')
        expect(text, `${id}: ${field}`).toContain(`"${leaf}"`)
      }
    }
  })

  it('includes the well-known credential fields', () => {
    expect(SENSITIVE_FIELDS['http-basic-authentication']).toEqual(['password'])
    expect(SENSITIVE_FIELDS['jwt-validation']).toEqual(['textKey'])
    expect(SENSITIVE_FIELDS['bedrock-guardrails-policy']).toEqual(
      expect.arrayContaining(['awsCredentials.accessKeyId', 'awsCredentials.secretAccessKey'])
    )
  })
})
