/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { describe, expect, it } from 'vitest'
import { defaultsArg, instanceOptionsArg, omniGatewayArg, omniRefs } from '../apiManagerPlanOptions'
import { defaultOmniBasePath, normaliseBasePath } from '../../../shared/apimTypes'

// API Manager Plan options (OMNI_GATEWAY_APIM_PLAN.md A1–A3): the gateway for API proxies.

describe('normaliseBasePath', () => {
  it('adds the slashes and folds repeated ones', () => {
    expect(normaliseBasePath('orders/v1')).toBe('/orders/v1/')
    expect(normaliseBasePath(' //orders//v1/// ')).toBe('/orders/v1/')
    expect(normaliseBasePath('/a.b_c~d-e/')).toBe('/a.b_c~d-e/')
  })

  it('refuses what is not a base path', () => {
    for (const v of ['', '/', 'a b', '/orders/{id}/', '/x?y', '/../etc/', '/a/./b/', `/${'a'.repeat(200)}/`]) expect(normaliseBasePath(v)).toBeNull()
  })
})

describe('defaultOmniBasePath', () => {
  it('takes the source proxy path', () => {
    expect(defaultOmniBasePath('http://0.0.0.0:8081/orders/v1', 'orders-api')).toBe('/orders/v1/')
  })

  it('falls back to the asset id, then /api/', () => {
    expect(defaultOmniBasePath('http://0.0.0.0:8081/', 'orders-api')).toBe('/orders-api/')
    expect(defaultOmniBasePath('not a url', 'orders-api')).toBe('/orders-api/')
    expect(defaultOmniBasePath(undefined, 'orders-api')).toBe('/orders-api/')
    expect(defaultOmniBasePath(undefined, 'bad id!')).toBe('/api/')
  })
})

describe('defaultsArg', () => {
  it('saves Omni and clears for Mule', () => {
    expect(defaultsArg({ gateway: 'omni' })).toEqual({ gateway: 'omni' })
    expect(defaultsArg({ gateway: 'mule' })).toBeNull()
  })

  it('refuses another gateway', () => {
    expect(() => defaultsArg({ gateway: 'flex' })).toThrow()
    expect(() => defaultsArg(null)).toThrow()
  })
})

describe('instanceOptionsArg', () => {
  it('keeps a gateway and a normalised base path', () => {
    expect(instanceOptionsArg({ gateway: 'omni', basePath: 'orders' })).toEqual({ gateway: 'omni', basePath: '/orders/' })
    expect(instanceOptionsArg({ basePath: '/x/' })).toEqual({ basePath: '/x/' })
  })

  it('is null when there is no choice', () => {
    expect(instanceOptionsArg(null)).toBeNull()
    expect(instanceOptionsArg({})).toBeNull()
    expect(instanceOptionsArg({ gateway: null, basePath: '  ' })).toBeNull()
  })

  it('refuses a bad gateway or base path', () => {
    expect(() => instanceOptionsArg({ gateway: 'flex' })).toThrow('gateway')
    expect(() => instanceOptionsArg({ basePath: '/a b/' })).toThrow('base path')
    expect(() => instanceOptionsArg('omni')).toThrow()
  })
})

describe('omniRefs', () => {
  const a = { orgId: 'bg', envId: 'env', id: '1' }
  const b = { orgId: 'bg', envId: 'env', id: '2' }

  it('is empty for a Mule wave with no choices', () => {
    expect(omniRefs({ gateway: 'mule', instances: {}, omniGateways: {} }, [a, b])).toEqual({})
  })

  it('takes the wave default, an instance choice overrides it', () => {
    expect(omniRefs({ gateway: 'omni', instances: { 'inst:bg/env/2': { gateway: 'mule' } }, omniGateways: {} }, [a, b])).toEqual({ 'bg/env/1': {} })
    expect(omniRefs({ gateway: 'mule', instances: { 'inst:bg/env/2': { gateway: 'omni', basePath: '/p/' } }, omniGateways: {} }, [a, b])).toEqual({
      'bg/env/2': { basePath: '/p/' }
    })
  })

  it('keeps a base path for an instance on the wave default', () => {
    expect(omniRefs({ gateway: 'omni', instances: { 'inst:bg/env/1': { basePath: '/p/' } }, omniGateways: {} }, [a])).toEqual({ 'bg/env/1': { basePath: '/p/' } })
  })
})

describe('omniGatewayArg', () => {
  const id = '11111111-2222-3333-4444-555555555555'

  it('takes a gateway id and its name, null for none', () => {
    expect(omniGatewayArg({ id, name: ' orders-gateway ' })).toEqual({ id, name: 'orders-gateway' })
    expect(omniGatewayArg({ id })).toEqual({ id, name: id })
    expect(omniGatewayArg({ id, name: 'x'.repeat(300) })?.name).toHaveLength(255)
    expect(omniGatewayArg(null)).toBeNull()
  })

  it('refuses what is not a gateway id', () => {
    expect(() => omniGatewayArg({ id: 'nope', name: 'x' })).toThrow()
    expect(() => omniGatewayArg({ name: 'x' })).toThrow()
    expect(() => omniGatewayArg('gw')).toThrow()
  })
})
