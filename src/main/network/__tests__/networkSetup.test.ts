/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { describe, expect, it } from 'vitest'
import {
  compareAssociations,
  compareConnections,
  compareFirewall,
  comparePrivateSpace,
  compareReserved,
  compareTls,
  vpcSetupFacts,
  vpcSetupSource,
  type VpcSetupSource
} from '../networkSetup'
import type { NetworkObject } from '../../anypoint/networkConfig'
import { setupReportSteps } from '../../../shared/networkSetup'
import { cidrOverlaps, parseCidr, spaceCidrProblems } from '../../../shared/cidr'

// Set up's Private Space check (NETWORK_GUIDED_SETUP_PLAN.md §4) and the CIDR rules behind its field.

const space = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  name: 'vpc-a',
  status: 'Running',
  provisioning: { status: 'Success' },
  network: { region: 'us-gov-east-1', cidrBlock: '10.0.0.0/22' },
  ...over
})
const inputs = { name: 'vpc-a', cidr: '10.0.0.0/22' }

describe('comparePrivateSpace', () => {
  it('matches a ready space with the same name, region and CIDR block', () => {
    const r = comparePrivateSpace(space(), inputs)
    expect(r.outcome).toBe('match')
    expect(r.rows.every((x) => x.ok)).toBe(true)
  })

  it('is not ready while provisioning, as the HAR shows it', () => {
    const r = comparePrivateSpace(space({ status: 'Unavailable', provisioning: { status: 'InfrastructureProvisionInProgress' } }), inputs)
    expect(r.outcome).toBe('not_ready')
    expect(r.rows.find((x) => x.field === 'Status')).toMatchObject({ ok: false, actual: 'Unavailable (InfrastructureProvisionInProgress)' })
  })

  it('is not ready when the network is not set yet', () => {
    const r = comparePrivateSpace(space({ network: undefined }), inputs)
    expect(r.outcome).toBe('not_ready')
    expect(r.message).toContain("network isn't set yet")
  })

  it('lists what differs', () => {
    const r = comparePrivateSpace(space({ name: 'VPC-A', network: { region: 'us-gov-east-1', cidrBlock: '10.1.0.0/22' } }), inputs)
    expect(r.outcome).toBe('diff')
    expect(r.rows.filter((x) => !x.ok).map((x) => x.field)).toEqual(['Name', 'CIDR block'])
  })

  it('a failed space is a difference, not "not ready"', () => {
    expect(comparePrivateSpace(space({ provisioning: { status: 'InfrastructureProvisionFailed' } }), inputs).outcome).toBe('diff')
  })
})

describe('CIDR helpers', () => {
  it('parses and rejects', () => {
    expect(parseCidr('10.0.0.0/22')).toEqual({ start: 167772160, prefix: 22 })
    expect(parseCidr('10.0.0.256/22')).toBeUndefined()
    expect(parseCidr('10.0.0.0/33')).toBeUndefined()
    expect(parseCidr('10.0.0.0')).toBeUndefined()
  })

  it('overlaps', () => {
    expect(cidrOverlaps('100.66.0.0/16', '100.64.0.0/10')).toBe(true)
    expect(cidrOverlaps('10.0.0.0/22', '10.0.4.0/22')).toBe(false)
    expect(cidrOverlaps('172.16.0.0/12', '172.17.0.0/16')).toBe(true)
  })

  it('says what is wrong with a space block', () => {
    expect(spaceCidrProblems('10.0.0.0/22')).toEqual([])
    expect(spaceCidrProblems('nope')).toHaveLength(1)
    expect(spaceCidrProblems('10.0.1.0/22')[0]).toContain("isn't the start")
    expect(spaceCidrProblems('172.17.0.0/20')[0]).toContain('172.17.0.0/16')
  })
})

const obj = (category: string, name: string, summary: NetworkObject['summary'] = {}, vpcId = 'v1'): NetworkObject => ({
  category,
  id: `${category}:${name}`,
  name,
  level: 2,
  notes: [],
  vpcId,
  summary
})
const vpc = obj('network_isolation', 'vpc-a', { cidrBlock: '10.0.0.0/22' })
const all = [
  vpc,
  obj('network_environment_associations', 'a1', { type: 'environment', environmentId: 'e-prod', target: 'Prod' }),
  obj('network_environment_associations', 'a2', { type: 'environment', environmentId: 'e-dev', target: 'Dev' }),
  obj('network_environment_associations', 'a3', { type: 'shared business group', businessGroupId: 'bg-shared', target: 'Shared' }),
  obj('tls_and_certificates', 'api.example.com', { publicKeySANs: 'api.example.com, www.example.com', loadBalancer: 'lb-a' }),
  obj('network_vpn', 'vpn-a'),
  obj('network_transit_gateway', 'tgw-a'),
  obj('network_vpn', 'vpn-other-vpc', {}, 'v2')
]
const names = {
  envs: new Map([
    ['e-prod', { name: 'Prod', bgId: 'bg1', production: true }],
    ['e-dev', { name: 'Dev', bgId: 'bg1', production: false }]
  ]),
  bgNames: new Map([
    ['bg1', 'Engineering'],
    ['bg-shared', 'Shared']
  ]),
  targetBg: new Map([['bg1', 't-bg1']]),
  targetEnv: new Map([['bg1:e-dev', 't-dev']])
}
const src: VpcSetupSource = vpcSetupSource(vpc, all, names)
const tNames = { bgNames: new Map([['t-bg1', 'Engineering']]), envNames: new Map([['t-dev', 'Dev']]) }

describe('vpcSetupSource', () => {
  it("collects the VPC's own environments, shared business groups, certificates and connections", () => {
    expect(src.environments).toEqual([
      { name: 'Prod', bgName: 'Engineering', production: true, targetBgId: 't-bg1', targetEnvId: undefined },
      { name: 'Dev', bgName: 'Engineering', production: false, targetBgId: 't-bg1', targetEnvId: 't-dev' }
    ])
    expect(src.sharedBgs).toEqual([{ name: 'Shared', targetBgId: undefined }])
    expect(src.certificates).toEqual([{ cn: 'api.example.com', sans: ['www.example.com'], loadBalancer: 'lb-a' }])
    expect(src.vpns).toEqual(['vpn-a'])
    expect(src.transitGateways).toEqual(['tgw-a'])
  })

  it('lists them by name, leaving out empty headings', () => {
    const f = vpcSetupFacts(src)
    expect(f.environments[0].items).toEqual(['Prod (production, business group Engineering)', 'Dev (sandbox, business group Engineering)'])
    expect(f.tls[0].items[0]).toBe('api.example.com · SANs www.example.com · load balancer lb-a')
    expect(vpcSetupFacts({ ...src, transitGateways: [] }).connections.map((x) => x.label)).toEqual(['VPNs'])
    const json = vpcSetupSource(vpc, [obj('tls_and_certificates', '*.seed.example.com', { publicKeySANs: '["*.seed.example.com"]' })], names)
    expect(json.certificates[0].sans).toEqual([])
  })
})

describe('compareAssociations', () => {
  it('matches by environment type, environment id or "all"', () => {
    const r = compareAssociations({ ...src, sharedBgs: [] }, [
      { organizationId: 't-bg1', environmentId: 'production' },
      { organizationId: 'all', environmentId: 't-dev' }
    ], tNames)
    expect(r.outcome).toBe('match')
  })

  it("says a business group that isn't in the target, and what the space has", () => {
    const r = compareAssociations(src, [{ organizationId: 't-bg1', environmentId: 'sandbox' }], tNames)
    expect(r.outcome).toBe('diff')
    expect(r.rows.filter((x) => !x.ok).map((x) => x.actual)).toEqual(['not associated', "business group Shared isn't in the target"])
    expect(r.message).toContain('Engineering: sandbox environments')
  })

  it('nothing to add is a match', () => {
    expect(compareAssociations({ ...src, environments: [], sharedBgs: [] }, [], tNames).outcome).toBe('match')
  })
})

describe('compareTls', () => {
  it("matches a custom context's CN or SAN, case-insensitively, and shows its expiry", () => {
    const r = compareTls(src, [{ name: 'api', type: 'custom', keyStore: { cn: '*.example.com', san: ['API.example.com'], expirationDate: '2027-06-01T00:00:00Z' } }])
    expect(r.outcome).toBe('match')
    expect(r.rows[0].actual).toBe('api, expires 2027-06-01')
  })

  it("the default context doesn't count", () => {
    const r = compareTls(src, [{ name: 'default', type: 'default', keyStore: { cn: 'api.example.com' } }])
    expect(r.outcome).toBe('diff')
    expect(r.message).toContain('no TLS contexts of its own')
  })
})

describe('compareConnections', () => {
  it('matches VPNs and Transit Gateways by name', () => {
    expect(compareConnections(src, [{ name: 'VPN-A', vpns: [] }], [{ name: 'tgw-a' }]).outcome).toBe('match')
  })

  it("is not ready when the VPNs are there but the Transit Gateways can't be read yet", () => {
    const r = compareConnections(src, [{ name: 'vpn-a' }], undefined)
    expect(r.outcome).toBe('not_ready')
    expect(r.rows[1].actual).toBe("can't be read yet")
  })

  it('a missing VPN is a difference', () => {
    expect(compareConnections(src, [], undefined).outcome).toBe('diff')
  })
})

describe('VPC steps 5–7 (5 is a placeholder)', () => {
  const withSpec: VpcSetupSource = vpcSetupSource(
    {
      ...vpc,
      privateSpace: {
        name: 'vpc-a',
        region: 'us-gov-west-1',
        cidrBlock: '10.0.0.0/22',
        reservedCidrs: ['192.168.100.0/24'],
        internalDns: { servers: ['10.1.0.2'], domains: ['corp.seed.local'] },
        firewallRules: [
          { cidrBlock: '0.0.0.0/0', protocol: 'tcp', fromPort: '8081', toPort: '8082' },
          { cidrBlock: '10.1.0.0/18', protocol: 'udp', fromPort: '53', toPort: '53' }
        ],
        environments: [],
        issues: []
      }
    },
    all,
    names
  )

  it('takes DNS, firewall rules and reserved ranges from the Private Space spec, and flags UDP and 0.0.0.0/0', () => {
    expect(withSpec.dns).toEqual({ servers: ['10.1.0.2'], domains: ['corp.seed.local'] })
    expect(vpcSetupFacts(withSpec).firewall[0].items).toEqual(['tcp 8081–8082 from 0.0.0.0/0 (open to anywhere)', 'udp 53 from 10.1.0.0/18 (UDP: no Private Space equivalent)'])
    expect(src.reservedCidrs).toEqual([])
  })

  it('firewall: an inbound rule with the same block, protocol and ports; UDP is always a difference', () => {
    const r = compareFirewall(withSpec, { managedFirewallRules: [], firewallRules: [{ type: 'inbound', cidrBlock: '0.0.0.0/0', protocol: 'tcp', fromPort: 8081, toPort: 8082 }] })
    expect(r.rows.map((x) => x.ok)).toEqual([true, false])
    expect(r.outcome).toBe('diff')
    expect(compareFirewall(withSpec, { firewallRules: [{ type: 'outbound', cidrBlock: '0.0.0.0/0', protocol: 'tcp', fromPort: 8081, toPort: 8082 }] }).rows[0].ok).toBe(false)
  })

  it('reserved ranges: each routed range reserved', () => {
    expect(compareReserved(withSpec, { network: { reservedCidrs: ['192.168.100.0/24'] } }).outcome).toBe('match')
    expect(compareReserved(withSpec, { network: {} }).message).toContain('none reserved')
    expect(compareReserved(src, {}).outcome).toBe('match')
  })
})

describe('setupReportSteps', () => {
  it('lists every step in order, unsaved ones open, and keeps a placeholder open with no check', () => {
    const steps = setupReportSteps('network_isolation', [
      { step: 'tls', inputs: {}, status: 'moved_on', comment: 'certs pending', result: { outcome: 'diff', message: 'Some certificates have no TLS context.', rows: [] }, updatedBy: 'me' },
      { step: 'private-space', inputs: {}, status: 'done', result: { outcome: 'match', message: 'It matches.', rows: [] }, checkedAt: '2026-12-21T10:00:00.000Z' },
      { step: 'dns', inputs: {}, status: 'done', result: { outcome: 'match', message: 'old', rows: [] } }
    ])
    expect(steps.map((s) => [s.step, s.status])).toEqual([
      ['private-space', 'done'],
      ['environments', 'open'],
      ['tls', 'moved_on'],
      ['connections', 'open'],
      ['dns', 'open'],
      ['firewall', 'open'],
      ['reserved', 'open']
    ])
    expect(steps[2]).toMatchObject({ comment: 'certs pending', outcome: 'diff', updatedBy: 'me' })
    expect(steps[4]).toMatchObject({ placeholder: true })
    expect(steps[4].message).toBeUndefined()
    expect(setupReportSteps('network_vpn', [])).toEqual([])
  })
})
