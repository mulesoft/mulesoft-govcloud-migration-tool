/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { describe, expect, it } from 'vitest'
import { PHASES } from '../../../shared/phases'
import { BUSINESS_GROUP_FIELD_PATHS, CONFIRMATION_FIELDS } from '../reconcileFields'

// These tables are hand-maintained and drive the reconcile diff, so the tests
// are drift guards: a typo or a stale entry fails here rather than silently
// comparing nothing.

const validCategories = new Set(PHASES.flatMap((p) => p.categories))

describe('CONFIRMATION_FIELDS', () => {
  it('is keyed only by real phase categories', () => {
    for (const key of Object.keys(CONFIRMATION_FIELDS)) expect(validCategories, key).toContain(key)
  })

  it('has a non-empty field list for every category it names', () => {
    for (const [key, fields] of Object.entries(CONFIRMATION_FIELDS)) expect(fields?.length, key).toBeGreaterThan(0)
  })

  it('has no duplicate field within a category', () => {
    for (const [key, fields] of Object.entries(CONFIRMATION_FIELDS)) {
      const dupes = (fields ?? []).filter((f, i, all) => all.indexOf(f) !== i)
      expect(dupes, `duplicates in ${key}`).toEqual([])
    }
  })

  it('uses plain camelCase identifiers, not API paths or column names', () => {
    for (const [key, fields] of Object.entries(CONFIRMATION_FIELDS)) {
      for (const field of fields ?? []) expect(field, `${key}.${field}`).toMatch(/^[a-z][A-Za-z0-9]*$/)
    }
  })

  it('does not compare cross-reference ids, which never match between source and target', () => {
    const all = Object.values(CONFIRMATION_FIELDS).flat()
    for (const banned of ['orgId', 'environmentId', 'organizationId', 'id']) expect(all).not.toContain(banned)
  })

  it('covers the business group header, environments and users', () => {
    expect(CONFIRMATION_FIELDS.business_groups).toEqual(expect.arrayContaining(['orgType', 'mfaRequired', 'vCoresProductionAssigned', 'vpcsAssigned']))
    expect(CONFIRMATION_FIELDS.environments).toEqual(['type', 'isProduction'])
    expect(CONFIRMATION_FIELDS.users).toContain('enabled')
  })
})

describe('BUSINESS_GROUP_FIELD_PATHS', () => {
  const entries = Object.entries(BUSINESS_GROUP_FIELD_PATHS)

  it('maps every field to a dotted path with no empty segments', () => {
    for (const [field, path] of entries) expect(path, field).toMatch(/^[A-Za-z0-9]+(\.[A-Za-z0-9]+)+$/)
  })

  it('reads from the known sections of the Anypoint organization object', () => {
    const roots = new Set(['entitlements', 'properties', 'subscription', 'auditRetention'])
    for (const [field, path] of entries) expect(roots, `${field} -> ${path}`).toContain(path.split('.')[0])
  })

  it('points each field at a different place', () => {
    const paths = entries.map(([, p]) => p)
    expect(paths.filter((p, i) => paths.indexOf(p) !== i)).toEqual([])
  })

  it('uses camelCase keys', () => {
    for (const [field] of entries) expect(field).toMatch(/^[a-z][A-Za-z0-9]*$/)
  })

  it('maps every compared *Assigned / *Reassigned capacity field (they are nested, so a flat read would find nothing)', () => {
    const compared = CONFIRMATION_FIELDS.business_groups ?? []
    const unmapped = compared.filter((f) => /(Assigned|Reassigned)$/.test(f) && !(f in BUSINESS_GROUP_FIELD_PATHS))
    expect(unmapped).toEqual([])
  })

  it('names the leaf after the field: vCores<Kind>Assigned lives at entitlements.vCores<Kind>.assigned', () => {
    expect(BUSINESS_GROUP_FIELD_PATHS.vCoresProductionAssigned).toBe('entitlements.vCoresProduction.assigned')
    expect(BUSINESS_GROUP_FIELD_PATHS.vpcsReassigned).toBe('entitlements.vpcs.reassigned')
    expect(BUSINESS_GROUP_FIELD_PATHS.auditRetentionPeriodDays).toBe('auditRetention.data.0.retentionPeriod')
  })

  it('keeps each Assigned field and its Reassigned twin in the same section', () => {
    for (const [field, path] of entries) {
      if (!field.endsWith('Assigned') || field.endsWith('Reassigned')) continue
      const twin = BUSINESS_GROUP_FIELD_PATHS[field.replace(/Assigned$/, 'Reassigned')]
      if (twin) expect(twin.split('.').slice(0, -1), field).toEqual(path.split('.').slice(0, -1))
    }
  })

  it('does not map plain top-level fields, which fall back to a flat read', () => {
    for (const flat of ['orgType', 'mfaRequired', 'sessionTimeout']) expect(BUSINESS_GROUP_FIELD_PATHS).not.toHaveProperty(flat)
  })
})
