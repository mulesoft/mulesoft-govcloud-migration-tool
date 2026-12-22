/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { fetchNetworkConfig, type NetworkObject } from '../anypoint/networkConfig'
import { requireSession } from '../anypoint/httpClient'
import { structure } from '../catalog/structure'
import { replaceCatalogUnit, type CatalogObjectRow } from '../db/repositories/catalog'
import { logInfo } from '../logging/logger'
import { NETWORK_CATEGORIES, NETWORK_LEVEL_LABELS } from '../../shared/networkTypes'

// Network Configurations sync unit (NETWORK_MIGRATION_PLAN.md phase 1): one source
// business group's network objects, read with anypoint/networkConfig.ts into
// catalog_objects (module 'network_configurations'; unit key = the business group).
// Discover only: the target isn't read or compared yet, so every object shows as
// not migrated. Read-only against the source.

export const NETWORK_MODULE = 'network_configurations' as const

// A top object's linked objects, by name, for the Discover drawer (NETWORK_GUIDED_SETUP_PLAN.md §2).
export interface NetworkLink {
  label: string
  items: string[]
}

const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : typeof v === 'number' || typeof v === 'boolean' ? String(v) : null)
const split = (v: unknown): string[] => (str(v) ?? '').split(/,\s*/).filter(Boolean)

// What the drawer lists under a VPC, a load balancer or a VPN; other objects have none.
export function networkLinks(o: NetworkObject, all: NetworkObject[]): NetworkLink[] {
  const named = (label: string, list: NetworkObject[], item: (x: NetworkObject) => string = (x) => x.name): NetworkLink => ({ label, items: list.map(item) })
  if (o.category === 'network_isolation') {
    const of = (category: string): NetworkObject[] => all.filter((x) => x.vpcId === o.vpcId && x.category === category)
    const assoc = of('network_environment_associations')
    const dns = of('dns_configuration')[0]?.summary
    return [
      named('Environments', assoc.filter((a) => a.summary.type === 'environment'), (a) => str(a.summary.target) ?? a.name),
      named('Shared with business groups', assoc.filter((a) => a.summary.type !== 'environment'), (a) => str(a.summary.target) ?? a.name),
      named('Firewall rules', of('firewall_rules')),
      { label: 'DNS servers', items: split(dns?.servers) },
      { label: 'DNS domains', items: split(dns?.specialDomains) },
      named('Static routes', of('network_routing')),
      named('VPNs', of('network_vpn')),
      named('Transit Gateways', of('network_transit_gateway')),
      named('Load balancers', of('load_balancer_ingress').filter((x) => !x.id.includes('/rule:'))),
      named('Static IPs', of('network_static_ips')),
      named('Peering and Direct Connect', of('network_peering'))
    ].filter((l) => l.items.length)
  }
  if (o.category === 'load_balancer_ingress' && !o.id.includes('/rule:')) {
    const under = (part: string): NetworkObject[] => all.filter((x) => x.id.startsWith(`${o.id}/${part}`))
    const cert = (c: NetworkObject): string => {
      const s = c.summary
      const sans = split(s.publicKeySANs).filter((x) => x !== c.name)
      return [c.name, sans.length ? `SANs ${sans.join(', ')}` : '', s.verifyClientMode === 'on' ? 'mutual TLS' : '', s.default === true ? 'default' : ''].filter(Boolean).join(' · ')
    }
    return [
      named('Certificates', under('tls:'), cert),
      named('Mapping rules', under('rule:')),
      { label: 'Allowlist', items: o.ingress?.allowlist ?? [] },
      { label: 'Addresses', items: split(under('addresses')[0]?.summary.addresses) }
    ].filter((l) => l.items.length)
  }
  if (o.category === 'network_vpn') {
    return [
      { label: 'Remote networks', items: split(o.summary.remoteNetworks) },
      { label: 'Tunnels', items: split(o.summary.tunnelStatus).map((s, i) => `Tunnel ${i + 1}: ${s}`) }
    ].filter((l) => l.items.length)
  }
  return []
}

function catalogRow(orgId: string, bgId: string, o: NetworkObject, all: NetworkObject[], vpcNames: Map<string, string>, at: Date): CatalogObjectRow {
  const links = networkLinks(o, all)
  // A VPC row counts what hangs off it, for its table columns.
  const count = (label: string): number => links.find((l) => l.label === label)?.items.length ?? 0
  const counts = o.category === 'network_isolation' ? { vpns: count('VPNs'), transitGateways: count('Transit Gateways'), loadBalancers: count('Load balancers') } : {}
  return {
    orgRole: 'source',
    orgId,
    module: NETWORK_MODULE,
    category: o.category,
    objectId: `${bgId}/${o.id}`,
    bgId,
    envId: null,
    name: o.name,
    naturalKey: o.name.toLowerCase(),
    summary: {
      ...o.summary,
      ...counts,
      level: o.level,
      level_label: NETWORK_LEVEL_LABELS[o.level],
      notes: o.notes.join(' · ') || null,
      // The name for display; the id for the Discover VPC filter.
      vpc: o.vpcId ? (vpcNames.get(o.vpcId) ?? o.vpcId) : null,
      vpcId: o.vpcId ?? null,
      ...(links.length && { links })
    },
    payload: o,
    fetchedAt: at
  }
}

export async function syncNetworkBusinessGroup(bgId: string): Promise<{ objects: number; warnings: string[] }> {
  const orgId = requireSession('source').orgId
  const at = new Date()
  const org = await structure('source')
  const names = { bgs: new Map(org.businessGroups.map((b) => [b.id, b.name])), envs: new Map(org.environments.map((e) => [e.id, e.name])) }
  const { objects, warnings } = await fetchNetworkConfig({ label: 'source', orgId: bgId, names })
  const vpcNames = new Map(objects.filter((o) => o.category === 'network_isolation' && o.vpcId).map((o) => [o.vpcId as string, o.name]))
  const rows = objects.map((o) => catalogRow(orgId, bgId, o, objects, vpcNames, at))
  await replaceCatalogUnit(
    { orgRole: 'source', orgId, module: NETWORK_MODULE, categories: NETWORK_CATEGORIES.map((c) => c.key), bgId, unitKey: bgId },
    rows,
    at,
    warnings.length ? warnings.join(' · ') : undefined
  )
  const byLevel = [1, 2, 3].map((l) => `${objects.filter((o) => o.level === l).length} ${NETWORK_LEVEL_LABELS[l as 1 | 2 | 3].toLowerCase()}`).join(', ')
  logInfo(`Network Configurations sync ${bgId}: ${objects.length} object(s) (${byLevel}); ${warnings.length} warning(s)`, 'source')
  return { objects: objects.length, warnings }
}
