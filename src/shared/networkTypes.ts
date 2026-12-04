/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

// Network Configurations categories and automation levels (NETWORK_MIGRATION_PLAN.md §2–3),
// in migration order: what a category depends on comes before it. Shared by the main
// process (discovery) and the renderer (Discover tree grouping).

// 1 = created automatically, 2 = created then validated by the operator,
// 3 = manual follow-up only (nothing is written to the target).
export type NetworkLevel = 1 | 2 | 3

// Where a category lives. The source is Hybrid (self-hosted, no Anypoint-managed network)
// and CloudHub 1.0; the target is Hybrid, CloudHub 2.0 and Runtime Fabric. Only CloudHub 1.0
// has network objects to read (VPCs, VPNs, Transit Gateways, load balancers); they are
// recreated as CloudHub 2.0 Private Space settings. Hybrid has no network configuration in
// Anypoint, and Runtime Fabric has no source counterpart, so neither has categories.
export type NetworkPlatform = 'ch1' | 'ch2' | 'rtf'

export const NETWORK_PLATFORM_LABELS: Record<NetworkPlatform, string> = {
  ch1: 'CloudHub 1.0',
  ch2: 'CloudHub 2.0',
  rtf: 'Runtime Fabric'
}

export interface NetworkCategoryDef {
  key: string
  label: string
  plural: string
  platform: NetworkPlatform
  // The level of a typical object; an individual object can be classified higher
  // (e.g. an incompatible CIDR is Level 3).
  level: NetworkLevel
}

// Source (CloudHub 1.0) categories, in the order of the Runtime Manager menu (VPCs, VPNs,
// Transit Gateways, Load Balancers); a VPC's own settings follow the VPC. The VPC step is
// the one that creates the CloudHub 2.0 Private Space in the target.
export const NETWORK_CATEGORIES: NetworkCategoryDef[] = [
  { key: 'network_isolation', label: 'VPC', plural: 'VPCs → Private Spaces', platform: 'ch1', level: 1 },
  { key: 'network_addressing', label: 'VPC CIDR block', plural: 'VPC CIDR blocks', platform: 'ch1', level: 1 },
  { key: 'network_environment_associations', label: 'VPC environment association', plural: 'VPC environment associations', platform: 'ch1', level: 1 },
  { key: 'firewall_rules', label: 'VPC firewall rule', plural: 'VPC firewall rules', platform: 'ch1', level: 1 },
  { key: 'dns_configuration', label: 'VPC DNS configuration', plural: 'VPC DNS configurations', platform: 'ch1', level: 1 },
  { key: 'network_routing', label: 'VPC static route', plural: 'VPC static routes', platform: 'ch1', level: 1 },
  { key: 'network_vpn', label: 'VPN', plural: 'VPNs', platform: 'ch1', level: 2 },
  { key: 'network_transit_gateway', label: 'Transit Gateway', plural: 'Transit Gateways', platform: 'ch1', level: 2 },
  { key: 'network_peering', label: 'Peering / Direct Connect', plural: 'Peering and Direct Connect', platform: 'ch1', level: 3 },
  { key: 'load_balancer_ingress', label: 'Load balancer', plural: 'Load balancers', platform: 'ch1', level: 2 },
  { key: 'tls_and_certificates', label: 'Load balancer TLS context', plural: 'Load balancer TLS contexts', platform: 'ch1', level: 2 },
  { key: 'network_static_ips', label: 'Static IP address set', plural: 'Static IPs and load balancer addresses', platform: 'ch1', level: 3 }
]

export const NETWORK_LEVEL_LABELS: Record<NetworkLevel, string> = {
  1: 'Automatic',
  2: 'Validate',
  3: 'Manual'
}

// The Private Space a CloudHub 1.0 VPC maps to (docs.mulesoft.com/cloudhub-2/ch2-migration-infrastructure-vpc-upgrade): the
// name and region are kept, the CIDR block is retained as is, firewall rules are copied, and
// the associated environments stay attached. A Private Space is created from its name alone;
// its network (region, CIDR, reserved corporate CIDRs, internal DNS) is set once afterwards
// and can't be changed, and the name can't be renamed. So everything here must be right
// before the space is created.
export interface PrivateSpaceSpec {
  name: string
  region: string | null
  cidrBlock: string | null
  // Corporate ranges the space must not overlap; from the VPC's static routes.
  reservedCidrs: string[]
  internalDns: { servers: string[]; domains: string[] }
  firewallRules: { cidrBlock: string; protocol: string; fromPort: string; toPort: string }[]
  environments: string[]
  // Why the space can't be created as is, or what to check first. An error blocks creation.
  issues: { level: 'error' | 'warning'; text: string }[]
}

// Network Configurations Plan options, saved in migration_plan_options: the target business
// group a Private Space is created in. Object key '' = the wave's default, else one VPC (its
// object id). With neither, the VPC's own business group's counterpart in the target is used.
// Which environments may deploy into every Private Space this wave creates (the Environments tab of a space:
// All Environments / All Sandbox / All Production). Required before a space is planned for creation; no default is assumed.
export type SpaceEnvironments = 'all' | 'sandbox' | 'production'
export const SPACE_ENVIRONMENT_LABELS: Record<SpaceEnvironments, string> = {
  all: 'All Environments',
  sandbox: 'All Sandbox Environments',
  production: 'All Production Environments'
}

export interface NetworkPlanOptions {
  defaultBgId?: string
  environments?: SpaceEnvironments
  spaces: Record<string, { targetBgId?: string }>
}

// The target business groups a space can be created in.
export interface NetworkPlanLookups {
  targetBgs: { id: string; name: string }[]
}
