/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { describe, expect, it } from 'vitest'
import { mapVpcToPrivateSpace } from '../vpcToPrivateSpace'

const errors = (spec: ReturnType<typeof mapVpcToPrivateSpace>): string[] => spec.issues.filter((i) => i.level === 'error').map((i) => i.text)
const warnings = (spec: ReturnType<typeof mapVpcToPrivateSpace>): string[] => spec.issues.filter((i) => i.level === 'warning').map((i) => i.text)

const GOOD_VPC = {
  name: 'prod-vpc',
  region: 'us-gov-west-1',
  cidrBlock: '10.1.0.0/16'
}

describe('mapVpcToPrivateSpace', () => {
  it('keeps the name, region and CIDR block', () => {
    const spec = mapVpcToPrivateSpace(GOOD_VPC, 'vpc-1')
    expect(spec).toMatchObject({ name: 'prod-vpc', region: 'us-gov-west-1', cidrBlock: '10.1.0.0/16' })
    expect(errors(spec)).toEqual([])
  })

  it('always reminds the operator of the free-space requirement when there is a CIDR', () => {
    expect(warnings(mapVpcToPrivateSpace(GOOD_VPC, 'vpc-1')).some((w) => w.includes('25% free space'))).toBe(true)
  })

  it('falls back to the VPC id for the name and reports a missing CIDR and region as errors', () => {
    const spec = mapVpcToPrivateSpace({}, 'vpc-9')
    expect(spec.name).toBe('vpc-9')
    expect(spec.region).toBeNull()
    expect(spec.cidrBlock).toBeNull()
    expect(errors(spec)).toEqual(['The VPC has no CIDR block, so the network cannot be set', 'The VPC has no region'])
    // the free-space note only makes sense when there is a network to check
    expect(warnings(spec)).toEqual([])
  })

  it('warns that a commercial region is not a GovCloud region, but not for a gov region', () => {
    expect(warnings(mapVpcToPrivateSpace({ ...GOOD_VPC, region: 'us-east-1' }, 'v')).some((w) => w.includes('commercial AWS region'))).toBe(true)
    expect(warnings(mapVpcToPrivateSpace({ ...GOOD_VPC, region: 'us-gov-east-1' }, 'v')).some((w) => w.includes('commercial AWS region'))).toBe(false)
  })

  it('warns about the default VPC only when isDefault is exactly true', () => {
    expect(warnings(mapVpcToPrivateSpace({ ...GOOD_VPC, isDefault: true }, 'v')).some((w) => w.includes('default VPC'))).toBe(true)
    expect(warnings(mapVpcToPrivateSpace({ ...GOOD_VPC, isDefault: 'true' }, 'v')).some((w) => w.includes('default VPC'))).toBe(false)
  })

  it('copies internal DNS servers and domains as strings', () => {
    const spec = mapVpcToPrivateSpace({ ...GOOD_VPC, internalDns: { dnsServers: ['10.0.0.2', 8], specialDomains: ['corp.local'] } }, 'v')
    expect(spec.internalDns).toEqual({ servers: ['10.0.0.2', '8'], domains: ['corp.local'] })
    expect(errors(spec)).toEqual([])
  })

  it.each(['mulesoft.com', 'foo.mulesoft.com', 'a.b.anypoint.mulesoft.com', 'x.cloudhub.io', 'lb.anypointdns.net', 'foo.mulesoft.com.', 'FOO.MuleSoft.COM'])(
    'flags the MuleSoft domain %s as an error',
    (domain) => {
      const spec = mapVpcToPrivateSpace({ ...GOOD_VPC, internalDns: { specialDomains: [domain] } }, 'v')
      expect(errors(spec)).toEqual([`Internal DNS domain ${domain} is a MuleSoft domain, which a Private Space does not allow`])
    }
  )

  it.each(['corp.local', 'notmulesoft.com', 'mulesoft.com.evil.example'])('does not flag the non-MuleSoft domain %s', (domain) => {
    expect(errors(mapVpcToPrivateSpace({ ...GOOD_VPC, internalDns: { specialDomains: [domain] } }, 'v'))).toEqual([])
  })

  it('reserves the CIDRs of non-default routes, de-duplicated', () => {
    const spec = mapVpcToPrivateSpace(
      {
        ...GOOD_VPC,
        vpcRoutes: [
          { 'Next Hop': 'Local', CIDR: '10.1.0.0/16' },
          { 'Next Hop': 'Internet Gateway', CIDR: '0.0.0.0/0' },
          { 'Next Hop': 'vpn-1', CIDR: '192.168.0.0/16' },
          { 'Next Hop': 'tgw-2', CIDR: '192.168.0.0/16' },
          { 'Next Hop': 'pcx-3', CIDR: '172.20.0.0/14' },
          { 'Next Hop': 'vpn-4' },
          'garbage'
        ]
      },
      'v'
    )
    expect(spec.reservedCidrs).toEqual(['192.168.0.0/16', '172.20.0.0/14'])
  })

  it('lists associated environments as strings and warns when the VPC is shared', () => {
    const spec = mapVpcToPrivateSpace({ ...GOOD_VPC, associatedEnvironments: ['env-1', 22, '', null], sharedWith: ['bg-1', 'bg-2'] }, 'v')
    expect(spec.environments).toEqual(['env-1', '22'])
    expect(warnings(spec)).toContain('The VPC is shared with 2 business group(s); share the Private Space with them in the target')
  })

  it('maps firewall rules, defaulting the protocol to tcp and missing fields to empty', () => {
    const spec = mapVpcToPrivateSpace(
      { ...GOOD_VPC, firewallRules: [{ cidrBlock: '0.0.0.0/0', protocol: 'udp', fromPort: 53, toPort: 53 }, { cidrBlock: '10.0.0.0/8' }, {}] },
      'v'
    )
    expect(spec.firewallRules).toEqual([
      { cidrBlock: '0.0.0.0/0', protocol: 'udp', fromPort: '53', toPort: '53' },
      { cidrBlock: '10.0.0.0/8', protocol: 'tcp', fromPort: '', toPort: '' },
      { cidrBlock: '', protocol: 'tcp', fromPort: '', toPort: '' }
    ])
  })

  it('tolerates wrongly-typed fields instead of throwing', () => {
    const spec = mapVpcToPrivateSpace(
      { name: 5, region: {}, cidrBlock: [], internalDns: 'x', vpcRoutes: 'x', associatedEnvironments: 'x', sharedWith: 'x', firewallRules: 'x' },
      'vpc-z'
    )
    expect(spec.name).toBe('5')
    expect(spec.region).toBeNull()
    expect(spec.cidrBlock).toBeNull()
    expect(spec.reservedCidrs).toEqual([])
    expect(spec.firewallRules).toEqual([])
    expect(spec.environments).toEqual([])
  })
})
