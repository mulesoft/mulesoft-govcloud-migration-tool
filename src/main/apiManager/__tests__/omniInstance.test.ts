/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { describe, expect, it } from 'vitest'
import { instanceTechnology, linkedGateway, omniDeployment, omniGatewayOf, omniInstanceBody, omniLinkBody, omniUpstream } from '../omniInstance'

const spec = { groupId: 'g-1', assetId: 'orders-api', version: '1.0.0' }
const GW = { id: '11111111-2222-3333-4444-555555555555', name: 'orders-gateway' }

describe('omniUpstream', () => {
  it('takes the http(s) implementation URL', () => {
    expect(omniUpstream({ uri: 'https://orders.example.com/api' })).toBe('https://orders.example.com/api')
    expect(omniUpstream({ uri: ' http://10.0.0.5:8082/ ' })).toBe('http://10.0.0.5:8082/')
  })

  it('refuses none, a non-URL and other schemes', () => {
    expect(omniUpstream({})).toBeUndefined()
    expect(omniUpstream({ uri: '' })).toBeUndefined()
    expect(omniUpstream({ uri: 'not a url' })).toBeUndefined()
    expect(omniUpstream({ uri: 'ftp://files.example.com' })).toBeUndefined()
  })
})

describe('instanceTechnology', () => {
  it('reads the gateway, Mule 4 when missing', () => {
    expect(instanceTechnology({ technology: 'flexGateway' })).toBe('flexGateway')
    expect(instanceTechnology({})).toBe('mule4')
  })
})

describe('omniInstanceBody', () => {
  const detail = { approvalMethod: 'manual', endpointUri: 'https://consumer.example.com' }
  const endpoint = { uri: 'https://orders.example.com/api', type: 'raml', responseTimeout: 5000, deploymentType: 'CH', muleVersion4OrAbove: true }

  it('makes a config-only Omni Gateway instance with one upstream', () => {
    const body = omniInstanceBody({ detail, endpoint, spec, label: 'blue', basePath: '/orders/', upstream: 'https://orders.example.com/api' })
    expect(body).toEqual({
      technology: 'flexGateway',
      approvalMethod: 'manual',
      providerId: null,
      endpointUri: 'https://consumer.example.com',
      endpoint: {
        deploymentType: 'HY',
        type: 'raml',
        proxyUri: 'http://0.0.0.0:8081/orders/',
        muleVersion4OrAbove: null,
        isCloudHub: null,
        referencesUserDomain: null,
        responseTimeout: 5000,
        tlsContexts: { inbound: null }
      },
      spec,
      instanceLabel: 'blue',
      routing: [{ label: 'Route 1', upstreams: [{ weight: 100, uri: 'https://orders.example.com/api', label: 'upstream-1' }] }]
    })
    // No Mule-only endpoint fields, and no deployment.
    expect(body.endpoint).not.toHaveProperty('uri')
    expect(body.endpoint).not.toHaveProperty('validation')
    expect(body).not.toHaveProperty('deployment')
  })

  it('keeps a WSDL config, leaves out an empty label, defaults the rest', () => {
    const wsdlConfig = { wsdl: 'https://orders.example.com/?wsdl', service: 'S', port: 'P' }
    const body = omniInstanceBody({ detail: {}, endpoint: { wsdlConfig }, spec, basePath: '/orders-api/', upstream: 'http://u.example.com' })
    expect(body).not.toHaveProperty('instanceLabel')
    expect(body.approvalMethod).toBeNull()
    expect(body.endpointUri).toBeNull()
    expect(body.endpoint).toMatchObject({ type: 'http', responseTimeout: null, wsdlConfig, proxyUri: 'http://0.0.0.0:8081/orders-api/' })
  })
})

describe('omniInstanceBody with a gateway', () => {
  it('links the new instance to the gateway, not deployed', () => {
    const body = omniInstanceBody({ detail: {}, endpoint: {}, spec, basePath: '/o/', upstream: 'http://u.example.com', deployment: omniDeployment('env-1', GW) })
    expect(body.deployment).toEqual({
      environmentId: 'env-1',
      type: 'HY',
      expectedStatus: 'undeployed',
      overwrite: false,
      targetId: GW.id,
      targetName: 'orders-gateway',
      gatewayVersion: '1.0.0'
    })
  })
})

describe('omniGatewayOf', () => {
  it('reads a gateway-targets row', () => {
    expect(
      omniGatewayOf({ id: GW.id, name: 'orders-gateway', status: 'RUNNING', ready: true, version: '1.9.0', kind: 'managed', targetType: 'flex', deploymentTarget: 'CloudHub 2.0', apiLimits: 50 })
    ).toEqual({ ...GW, status: 'RUNNING', ready: true, version: '1.9.0', kind: 'managed', targetType: 'flex', deploymentTarget: 'CloudHub 2.0', apiLimits: 50 })
  })

  it('skips a row without an id, names it by id when unnamed', () => {
    expect(omniGatewayOf({ name: 'x' })).toBeUndefined()
    expect(omniGatewayOf({ id: GW.id })).toMatchObject({ id: GW.id, name: GW.id, ready: false })
  })
})

describe('linkedGateway', () => {
  it('reads the deployment target, none when not linked', () => {
    expect(linkedGateway({ deployment: { targetId: GW.id, targetName: GW.name, expectedStatus: 'undeployed' } })).toEqual(GW)
    expect(linkedGateway({ deployment: null })).toBeUndefined()
    expect(linkedGateway({})).toBeUndefined()
  })
})

describe('omniLinkBody', () => {
  const instance = {
    id: 447,
    technology: 'flexGateway',
    approvalMethod: null,
    endpointUri: null,
    assetId: 'orders-api',
    groupId: 'g-1',
    assetVersion: '1.0.0',
    instanceLabel: 'blue',
    endpoint: { type: 'rest', proxyUri: 'http://0.0.0.0:8081/orders/', responseTimeout: null, tlsContexts: { inbound: null } },
    routing: [{ label: 'Route 1', upstreams: [{ id: 'up-1', weight: 100, uri: 'https://orders.example.com/api' }] }],
    deployment: null
  }
  const upstreams = [{ id: 'up-1', label: 'upstream-1', uri: 'https://orders.example.com/api', tlsContext: null, extra: 'x' }]

  it('sends the instance back with upstream ids and the deployment', () => {
    const deployment = omniDeployment('env-1', GW)
    expect(omniLinkBody({ instance, upstreams, deployment })).toEqual({
      technology: 'flexGateway',
      approvalMethod: null,
      providerId: null,
      endpointUri: null,
      endpoint: {
        deploymentType: 'HY',
        muleVersion4OrAbove: null,
        type: 'rest',
        isCloudHub: null,
        proxyUri: 'http://0.0.0.0:8081/orders/',
        referencesUserDomain: null,
        responseTimeout: null,
        tlsContexts: { inbound: null }
      },
      spec,
      instanceLabel: 'blue',
      routing: [{ label: 'Route 1', upstreams: [{ id: 'up-1', weight: 100 }] }],
      upstreams: [{ id: 'up-1', label: 'upstream-1', uri: 'https://orders.example.com/api', tlsContext: null }],
      deployment
    })
  })

  it('keeps route rules and defaults a missing weight', () => {
    const rules = { methods: 'GET' }
    const body = omniLinkBody({ instance: { ...instance, routing: [{ rules, upstreams: [{ id: 'up-1' }] }] }, upstreams, deployment: {} })
    expect(body.routing).toEqual([{ rules, upstreams: [{ id: 'up-1', weight: 100 }] }])
  })
})
