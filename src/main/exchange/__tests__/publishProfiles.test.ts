/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { describe, expect, it } from 'vitest'
import { publishProfile } from '../publishProfiles'

const RAML = { classifier: 'fat-raml', packaging: 'zip', externalLink: 'https://example.invalid/f.zip', mainFile: 'api.raml' }
const apiVersion = (detail: Record<string, unknown>): string | undefined =>
  publishProfile('rest-api', { name: 'Orders API', files: [RAML], ...detail }, new Map()).fields['properties.apiVersion']

describe('publishProfile apiVersion', () => {
  it('uses the api-version attribute', () => {
    expect(apiVersion({ version: '1.0.2', versionGroup: 'v9', attributes: [{ key: 'api-version', value: 'v1' }] })).toBe('v1')
  })

  it('falls back to the version group when the attribute is missing', () => {
    expect(apiVersion({ version: '1.0.2', versionGroup: 'v1' })).toBe('v1')
  })

  it('falls back to v{major} when neither is there', () => {
    expect(apiVersion({ version: '2.3.0' })).toBe('v2')
  })

  it('sends none for a RAML fragment', () => {
    const fields = publishProfile('raml-fragment', { version: '1.0.0', files: [{ ...RAML, classifier: 'raml-fragment' }] }, new Map()).fields
    expect(fields['properties.apiVersion']).toBeUndefined()
  })
})
