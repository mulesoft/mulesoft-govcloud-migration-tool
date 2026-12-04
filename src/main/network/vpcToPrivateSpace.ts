/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import type { PrivateSpaceSpec } from '../../shared/networkTypes'

// Maps a CloudHub 1.0 VPC (the detail from anypoint/networkConfig.ts) to the Private
// Space that replaces it, following the VPC upgrade page
// (https://docs.mulesoft.com/cloudhub-2/ch2-migration-infrastructure-vpc-upgrade). Pure: reads nothing, writes nothing.

type Obj = Record<string, unknown>
const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {})
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
const text = (v: unknown): string | null => (typeof v === 'string' && v ? v : typeof v === 'number' ? String(v) : null)

// Internal DNS can't name MuleSoft or other public domains (Private Space network settings).
const MULESOFT_DOMAIN = /(^|\.)(mulesoft\.com|anypoint\.mulesoft\.com|cloudhub\.io|anypointdns\.net)\.?$/i

// Every VPC has these two routes; they are not configuration to carry over.
const DEFAULT_HOPS = new Set(['Local', 'Internet Gateway'])

// Commercial AWS regions have no GovCloud name; the operator picks the target region.
const GOV_REGION = /^us-gov-/

export function mapVpcToPrivateSpace(vpc: Obj, vpcId: string): PrivateSpaceSpec {
  const issues: PrivateSpaceSpec['issues'] = []
  const name = text(vpc.name) ?? vpcId
  const region = text(vpc.region)
  const cidrBlock = text(vpc.cidrBlock)

  if (!cidrBlock) issues.push({ level: 'error', text: 'The VPC has no CIDR block, so the network cannot be set' })
  if (!region) issues.push({ level: 'error', text: 'The VPC has no region' })
  else if (!GOV_REGION.test(region)) {
    issues.push({ level: 'warning', text: `Region ${region} is a commercial AWS region; choose the GovCloud Plus region for the space (it can't be changed later)` })
  }
  if (vpc.isDefault === true) {
    issues.push({ level: 'warning', text: 'This is the default VPC; the upgrade requires the default setting disabled, and a Private Space is not the default' })
  }
  if (cidrBlock) {
    issues.push({ level: 'warning', text: 'The VPC upgrade requires at least 25% free space and 100 free IPs per subnet; this cannot be checked from the API' })
  }

  // Shapes confirmed against a live org: internalDns {dnsServers, specialDomains}.
  const dns = obj(vpc.internalDns)
  const servers = arr(dns.dnsServers).map(String)
  const domains = arr(dns.specialDomains).map(String)
  for (const d of domains.filter((d) => MULESOFT_DOMAIN.test(d))) {
    issues.push({ level: 'error', text: `Internal DNS domain ${d} is a MuleSoft domain, which a Private Space does not allow` })
  }

  // vpcRoutes are {"Next Hop", "CIDR"}. "Local" and "Internet Gateway" exist on every VPC;
  // any other hop (VPN, Transit Gateway, peering) is a route to a corporate range.
  const reservedCidrs = [
    ...new Set(
      arr(vpc.vpcRoutes)
        .filter((r) => !DEFAULT_HOPS.has(text(obj(r)['Next Hop']) ?? ''))
        .map((r) => text(obj(r).CIDR))
        .filter((c): c is string => !!c)
    )
  ]

  // associatedEnvironments are environment ids; sharedWith are business group ids.
  const environments = arr(vpc.associatedEnvironments).map(text).filter((e): e is string => !!e)
  const shared = arr(vpc.sharedWith).length
  if (shared) {
    issues.push({ level: 'warning', text: `The VPC is shared with ${shared} business group(s); share the Private Space with them in the target` })
  }

  return {
    name,
    region,
    cidrBlock,
    reservedCidrs,
    internalDns: { servers, domains },
    firewallRules: arr(vpc.firewallRules).map((r) => ({
      cidrBlock: text(obj(r).cidrBlock) ?? '',
      protocol: text(obj(r).protocol) ?? 'tcp',
      fromPort: text(obj(r).fromPort) ?? '',
      toPort: text(obj(r).toPort) ?? ''
    })),
    environments,
    issues
  }
}
