/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

// Network configuration blueprint: what the target (CloudHub 2.0 Private Spaces in AWS GovCloud)
// needs, derived from the source CloudHub 1.0 topology. Produced by main/network/blueprint.ts
// (pure) and exported as JSON and Markdown.

export interface BlueprintVpc {
  vpcId: string
  name: string
  region: string | null
  cidrBlock: string | null
  environments: string[]
  sharedWith: string[]
  firewallRules: number
  dnsServers: string[]
  specialDomains: string[]
  staticRoutes: { cidr: string; nextHop: string }[]
  vpns: string[]
  transitGateways: string[]
  loadBalancers: string[]
  peeringOrDirectConnect: string[]
}

export interface BlueprintCidr {
  vpcId: string
  name: string
  sourceCidr: string | null
  recommendedCidr: string | null
  prefix: number | null
  reasons: string[]
}

export interface BlueprintConnection {
  vpcId: string
  kind: 'VPN' | 'Transit Gateway'
  name: string
  source: Record<string, string | number | boolean | null>
  requirements: string[]
}

export interface BlueprintEgressAddress {
  vpcId: string
  role: string
  sourceAddress: string
  targetAddress: string
  action: string
}

export interface BlueprintIngressCertificate {
  vpcId: string
  loadBalancer: string
  sourceCertificate: string
  expiresAt: string | null
  mutualTls: boolean
  suggestedTlsContext: string
  mappings: string | null
  requirements: string[]
}

export interface BlueprintIngressRule {
  vpcId: string
  loadBalancer: string
  rule: string
  target: 'ingress path rule' | 'review: may not map directly'
}

export interface BlueprintCutoverStep {
  when: string
  action: string
  ttlSeconds?: number
}

export interface BlueprintDomainCutover {
  domain: string
  vpcId: string
  loadBalancer: string
  steps: BlueprintCutoverStep[]
}

export interface BlueprintConflict {
  severity: 'error' | 'warning'
  a: string
  b: string
  text: string
}

// One row of the old (CloudHub 1.0 VPC) versus new (Private Space) comparison.
export interface BlueprintComparisonRow {
  vpcId: string
  vpc: string
  attribute: string
  old: string
  new: string
}

// A change downstream parties must make to their allowlists or firewalls.
export interface BlueprintAllowlistChange {
  vpcId: string
  party: string
  direction: 'inbound to the party' | 'outbound from the party'
  action: 'add' | 'remove'
  address: string
  note: string
}

export interface NetworkBlueprint {
  generatedAt: string
  targetRegion: string
  topology: BlueprintVpc[]
  cidrPlan: BlueprintCidr[]
  connectivity: BlueprintConnection[]
  conflicts: BlueprintConflict[]
  comparison: BlueprintComparisonRow[]
  allowlistChanges: BlueprintAllowlistChange[]
  egress: BlueprintEgressAddress[]
  ingressCertificates: BlueprintIngressCertificate[]
  ingressRules: BlueprintIngressRule[]
  dnsCutover: BlueprintDomainCutover[]
  // What the source data couldn't provide; the operator must collect these.
  gaps: string[]
}
