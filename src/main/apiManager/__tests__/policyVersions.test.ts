/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { describe, expect, it } from 'vitest'
import { implementationFor, omniAssetId, publishedVersions, ruleTechnologies } from '../policyVersions'

describe('omniAssetId', () => {
  it('maps the Mule-only IP policies to their Omni twins, keeps the rest', () => {
    expect(omniAssetId('ip-whitelist')).toBe('ip-allowlist')
    expect(omniAssetId('ip-blacklist')).toBe('ip-blocklist')
    expect(omniAssetId('rate-limiting')).toBe('rate-limiting')
  })
})

describe('publishedVersions', () => {
  it('lists the published versions newest first, the latest included', () => {
    const detail = {
      allVersions: [
        { version: '1.4.2', status: 'published' },
        { version: '1.5.0', status: 'deprecated' },
        { version: '1.10.0', status: 'published' },
        { version: '1.4.2', status: 'published' },
        { version: '1.3.0' }
      ]
    }
    expect(publishedVersions(detail, '1.5.1')).toEqual(['1.10.0', '1.5.1', '1.4.2', '1.3.0'])
    expect(publishedVersions({}, '2.0.0')).toEqual(['2.0.0'])
  })
})

describe('implementationFor', () => {
  const mule = { assetId: 'rate-limiting-mule', version: '1.4.2', technology: 'mule4' }
  const flex = (min?: string): Record<string, unknown> => ({ assetId: 'rate-limiting-flex', version: '1.5.1', technology: 'flexGateway', minRuntimeVersion: min })

  it('finds the Mule 4 implementation, none when the version is Omni only', () => {
    expect(implementationFor([mule, flex('1.10.0')], 'mule4')).toEqual({ fits: true })
    expect(implementationFor([flex('1.10.0')], 'mule4')).toBeUndefined()
    expect(implementationFor([], 'flexGateway')).toBeUndefined()
  })

  it('gives the gateway version an Omni implementation needs', () => {
    expect(implementationFor([flex('1.10.0')], 'flexGateway')).toEqual({ minGatewayVersion: '1.10.0', fits: true })
    expect(implementationFor([flex()], 'flexGateway')).toEqual({ minGatewayVersion: '1.0.0', fits: true })
  })

  it('checks it against the picked gateway', () => {
    expect(implementationFor([flex('1.10.0')], 'flexGateway', '1.13.1')).toEqual({ minGatewayVersion: '1.10.0', fits: true })
    expect(implementationFor([flex('1.10.0')], 'flexGateway', '1.10.0')).toEqual({ minGatewayVersion: '1.10.0', fits: true })
    expect(implementationFor([flex('1.14.0')], 'flexGateway', '1.13.1')).toEqual({ minGatewayVersion: '1.14.0', fits: false })
    // Two implementations: the one the gateway runs.
    expect(implementationFor([flex('1.14.0'), flex('1.9.0')], 'flexGateway', '1.13.1')).toEqual({ minGatewayVersion: '1.9.0', fits: true })
  })
})

describe('ruleTechnologies', () => {
  it("takes the rule's gateways when it names them", () => {
    expect(ruleTechnologies({ technologies: ['flexGateway'] }, false)).toEqual(['flexGateway'])
    expect(ruleTechnologies({ technologies: ['mule4', 'mule4', ''] }, true)).toEqual(['mule4'])
  })

  it('else Mule Gateway, plus Omni Gateway when the wave moves APIs of the environment there', () => {
    expect(ruleTechnologies({}, false)).toEqual(['mule4'])
    expect(ruleTechnologies({ technologies: [] }, true)).toEqual(['mule4', 'flexGateway'])
  })
})
