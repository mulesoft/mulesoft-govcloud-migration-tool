/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { describe, expect, it } from 'vitest'
import type { NetworkObject } from '../../anypoint/networkConfig'
import { networkLinks } from '../networkSync'

const o = (category: string, id: string, name: string, summary: NetworkObject['summary'] = {}, extra: Partial<NetworkObject> = {}): NetworkObject => ({
  category,
  id,
  name,
  level: 2,
  notes: [],
  summary,
  ...extra
})

const vpc = o('network_isolation', 'vpc:v1', 'vpc-a', {}, { vpcId: 'v1' })
const lb = o('load_balancer_ingress', 'dlb:l1', 'lb-a', {}, { vpcId: 'v1', ingress: { allowlist: ['10.0.0.0/8'] } })
const all: NetworkObject[] = [
  vpc,
  o('network_environment_associations', 'vpc:v1/assoc:e1', 'vpc-a ↔ Sandbox', { target: 'Sandbox', type: 'environment' }, { vpcId: 'v1' }),
  o('network_environment_associations', 'vpc:v1/shared:b2', 'vpc-a ↔ shared with business group Child', { target: 'Child', type: 'shared business group' }, { vpcId: 'v1' }),
  o('firewall_rules', 'vpc:v1/firewall:0', 'tcp 8081–8082 from 0.0.0.0/0', {}, { vpcId: 'v1' }),
  o('dns_configuration', 'vpc:v1/dns', 'vpc-a DNS', { servers: '10.0.0.2, 10.0.0.3', specialDomains: 'corp.example.com' }, { vpcId: 'v1' }),
  o('network_vpn', 'vpc:v1/vpn:x', 'vpn-a', { remoteNetworks: '192.168.100.0/24', tunnelStatus: 'DOWN, UP' }, { vpcId: 'v1' }),
  lb,
  o('tls_and_certificates', 'dlb:l1/tls:0', '*.example.com', { publicKeySANs: '*.example.com, api.example.com', verifyClientMode: 'on', default: true }, { vpcId: 'v1' }),
  o('load_balancer_ingress', 'dlb:l1/rule:0', '/orders/ → order-api', {}, { vpcId: 'v1' }),
  // Another VPC's objects are not linked.
  o('firewall_rules', 'vpc:v2/firewall:0', 'tcp 9000–9000 from 10.0.0.0/8', {}, { vpcId: 'v2' })
]

describe('networkLinks', () => {
  it('lists a VPC’s linked objects by name, without its mapping rules or another VPC’s objects', () => {
    expect(networkLinks(vpc, all)).toEqual([
      { label: 'Environments', items: ['Sandbox'] },
      { label: 'Shared with business groups', items: ['Child'] },
      { label: 'Firewall rules', items: ['tcp 8081–8082 from 0.0.0.0/0'] },
      { label: 'DNS servers', items: ['10.0.0.2', '10.0.0.3'] },
      { label: 'DNS domains', items: ['corp.example.com'] },
      { label: 'VPNs', items: ['vpn-a'] },
      { label: 'Load balancers', items: ['lb-a'] }
    ])
  })

  it('lists a load balancer’s certificates, mapping rules and allowlist', () => {
    expect(networkLinks(lb, all)).toEqual([
      { label: 'Certificates', items: ['*.example.com · SANs api.example.com · mutual TLS · default'] },
      { label: 'Mapping rules', items: ['/orders/ → order-api'] },
      { label: 'Allowlist', items: ['10.0.0.0/8'] }
    ])
  })

  it('lists a VPN’s remote networks and tunnels', () => {
    expect(networkLinks(all[5], all)).toEqual([
      { label: 'Remote networks', items: ['192.168.100.0/24'] },
      { label: 'Tunnels', items: ['Tunnel 1: DOWN', 'Tunnel 2: UP'] }
    ])
  })

  it('has none for a sub-object', () => {
    expect(networkLinks(all[3], all)).toEqual([])
  })
})
