/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { describe, expect, it } from 'vitest'
import { buildEntitlementsForCreate, isEntitlementsPermissionError } from '../businessGroupEntitlements'

describe('buildEntitlementsForCreate', () => {
  it('sends true flags and non-zero numbers, nested like the create body', () => {
    const source = {
      entitlements: {
        createSubOrgs: true,
        createEnvironments: true,
        vCoresProduction: { assigned: 2.5, reassigned: 1 },
        vCoresSandbox: { assigned: 1 },
        staticIps: { assigned: 3 },
        vpcs: { assigned: 2 },
        loadBalancer: { assigned: 1 },
        vpns: { assigned: 1 },
        networkConnections: { assigned: 4 }
      }
    }
    expect(buildEntitlementsForCreate(source)).toEqual({
      createSubOrgs: true,
      createEnvironments: true,
      vCoresProduction: { assigned: 2.5 },
      vCoresSandbox: { assigned: 1 },
      staticIps: { assigned: 3 },
      vpcs: { assigned: 2 },
      loadBalancer: { assigned: 1 },
      vpns: { assigned: 1 },
      networkConnections: { assigned: 4 }
    })
  })

  it('leaves out false flags and zero amounts', () => {
    const out = buildEntitlementsForCreate({
      entitlements: { createSubOrgs: false, createEnvironments: true, vCoresProduction: { assigned: 0 }, vCoresSandbox: { assigned: 2 } }
    })
    expect(out).toEqual({ createEnvironments: true, vCoresSandbox: { assigned: 2 } })
  })

  it('never sends globalDeployment, nor keys outside the allow-list', () => {
    const out = buildEntitlementsForCreate({
      entitlements: { globalDeployment: true, hybrid: { enabled: true }, createSubOrgs: true, vCoresProduction: { assigned: 1, reassigned: 5 } }
    })
    expect(out).toEqual({ createSubOrgs: true, vCoresProduction: { assigned: 1 } })
  })

  it('ignores strings, null and negative-looking junk that is not true or a number', () => {
    expect(buildEntitlementsForCreate({ entitlements: { createSubOrgs: 'true', createEnvironments: null, vpcs: { assigned: '2' } } })).toBeUndefined()
  })

  it('returns undefined when nothing qualifies, so the create omits entitlements', () => {
    expect(buildEntitlementsForCreate({ entitlements: {} })).toBeUndefined()
    expect(buildEntitlementsForCreate({})).toBeUndefined()
    expect(buildEntitlementsForCreate({ entitlements: null })).toBeUndefined()
    expect(buildEntitlementsForCreate({ entitlements: 'x' })).toBeUndefined()
  })

  it('does not change the source object', () => {
    const source = { entitlements: { vCoresProduction: { assigned: 2, reassigned: 1 }, createSubOrgs: true } }
    const copy = JSON.parse(JSON.stringify(source))
    buildEntitlementsForCreate(source)
    expect(source).toEqual(copy)
  })
})

describe('isEntitlementsPermissionError', () => {
  it.each([
    'Only an admin can set entitlements',
    'ENTITLEMENT change not allowed: requires master organization admin',
    'You must be a member of the master organization to change entitlements'
  ])('recognises: %s', (message) => expect(isEntitlementsPermissionError(message)).toBe(true))

  it.each([
    ['mentions entitlements only', 'Invalid entitlements payload'],
    ['mentions admin only', 'User is not an admin'],
    ['unrelated', 'Organization name already exists'],
    ['empty', '']
  ])('does not match when the message %s', (_label, message) => expect(isEntitlementsPermissionError(message)).toBe(false))
})
