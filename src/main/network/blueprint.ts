/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import type { NetworkObject } from '../anypoint/networkConfig'
import type {
  BlueprintAllowlistChange,
  BlueprintCidr,
  BlueprintComparisonRow,
  BlueprintConflict,
  BlueprintConnection,
  BlueprintDomainCutover,
  BlueprintEgressAddress,
  BlueprintIngressCertificate,
  BlueprintIngressRule,
  BlueprintVpc,
  NetworkBlueprint
} from '../../shared/networkBlueprint'

// Builds the configuration blueprint for the target from the discovered source topology.
// Pure: reads nothing, writes nothing. Everything not in the source data (a vanity domain's
// current TTL, an app's static IP, the DNS provider) is listed in `gaps`, never guessed.

export const DEFAULT_TARGET_REGION = 'us-gov-east-1'

// A Private Space network takes /16 to /24 (docs.mulesoft.com, Private Space creation). Verify
// against the current page before creating spaces.
const MIN_PREFIX = 16
const MAX_PREFIX = 24

// Pools tried in order; RFC 1918 only. 100.64.0.0/10 (CGNAT) and link-local are never used.
const POOLS = ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16']
const AVOID = ['100.64.0.0/10', '169.254.0.0/16']

// Recommended TTLs (seconds) for a vanity-domain cutover.
const TTL_BEFORE_CUTOVER = 300
const TTL_AT_CUTOVER = 60
const TTL_STEADY = 3600

type Obj = Record<string, unknown>
type Cidr = { start: number; end: number; prefix: number }

function parseCidr(text: string): Cidr | null {
  const m = text.trim().match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?:\/(\d{1,2}))?$/)
  if (!m) return null
  const octets = m.slice(1, 5).map(Number)
  const prefix = m[5] === undefined ? 32 : Number(m[5])
  if (octets.some((o) => o > 255) || prefix > 32) return null
  const ip = ((octets[0] << 24) | (octets[1] << 16) | (octets[2] << 8) | octets[3]) >>> 0
  const size = 2 ** (32 - prefix)
  const start = Math.floor(ip / size) * size
  return { start, end: start + size - 1, prefix }
}

function formatCidr(c: Cidr): string {
  const s = c.start
  return `${(s >>> 24) & 255}.${(s >>> 16) & 255}.${(s >>> 8) & 255}.${s & 255}/${c.prefix}`
}

const overlaps = (a: Cidr, b: Cidr): boolean => a.start <= b.end && b.start <= a.end

const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : typeof v === 'number' ? String(v) : null)
const list = (v: unknown): string[] => (typeof v === 'string' && v ? v.split(',').map((x) => x.trim()).filter(Boolean) : [])

// The first aligned block of `prefix` bits in the pools that touches none of `taken`. Each pool
// is scanned from a quarter of the way in (wrapping), since the lowest blocks, such as 10.0.0.0/16,
// are the ones on-premises networks use most.
function firstFree(prefix: number, taken: Cidr[]): Cidr | null {
  const blocked = [...taken, ...AVOID.map((a) => parseCidr(a) as Cidr)]
  const size = 2 ** (32 - prefix)
  for (const pool of POOLS) {
    const p = parseCidr(pool) as Cidr
    const count = Math.floor((p.end - p.start + 1) / size)
    const first = Math.floor(count / 4)
    for (let n = 0; n < count; n++) {
      const start = p.start + ((first + n) % count) * size
      const cand = { start, end: start + size - 1, prefix }
      if (!blocked.some((b) => overlaps(cand, b))) return cand
    }
  }
  return null
}

export interface BlueprintOptions {
  targetRegion?: string
  now?: Date
}

export function buildNetworkBlueprint(objects: NetworkObject[], options: BlueprintOptions = {}): NetworkBlueprint {
  const targetRegion = options.targetRegion ?? DEFAULT_TARGET_REGION
  const gaps: string[] = []
  const vpcs = objects.filter((o) => o.category === 'network_isolation')
  const of = (vpcId: string, category: string): NetworkObject[] => objects.filter((o) => o.vpcId === vpcId && o.category === category)

  // Every range already in use: the source VPCs, what they route to, and what reaches them.
  const used: Cidr[] = []
  const use = (text: string | null): void => {
    const c = text ? parseCidr(text) : null
    if (c && c.prefix > 0) used.push(c)
  }
  for (const o of objects) {
    const s = o.summary as Obj
    if (o.category === 'network_addressing') use(str(s.cidrBlock))
    if (o.category === 'network_routing') use(str(s.cidrBlock))
    if (o.category === 'firewall_rules') use(str(s.cidrBlock))
    if (o.category === 'network_vpn') list(s.remoteNetworks).forEach(use)
    if (o.category === 'dns_configuration') list(s.servers).forEach(use)
  }
  for (const v of vpcs) use(str(v.privateSpace?.cidrBlock))

  const topology: BlueprintVpc[] = vpcs.map((v) => {
    const id = v.vpcId ?? v.id
    const dns = of(id, 'dns_configuration')[0]?.summary as Obj | undefined
    const assoc = of(id, 'network_environment_associations')
    return {
      vpcId: id,
      name: v.name,
      region: v.privateSpace?.region ?? null,
      cidrBlock: v.privateSpace?.cidrBlock ?? null,
      environments: assoc.filter((a) => (a.summary as Obj).type === 'environment').map((a) => String((a.summary as Obj).target)),
      sharedWith: assoc.filter((a) => (a.summary as Obj).type !== 'environment').map((a) => String((a.summary as Obj).target)),
      firewallRules: of(id, 'firewall_rules').length,
      dnsServers: list(dns?.servers),
      specialDomains: list(dns?.specialDomains),
      staticRoutes: of(id, 'network_routing').map((r) => ({ cidr: str((r.summary as Obj).cidrBlock) ?? '?', nextHop: str((r.summary as Obj).nextHop) ?? '?' })),
      vpns: of(id, 'network_vpn').map((c) => c.name),
      transitGateways: of(id, 'network_transit_gateway').map((c) => c.name),
      loadBalancers: of(id, 'load_balancer_ingress').filter((o) => !o.id.includes('/rule:')).map((o) => o.name),
      peeringOrDirectConnect: of(id, 'network_peering').map((c) => c.name)
    }
  })

  // 1. CIDR recommendations. The source keeps its range; the space gets a new one so the two
  // networks can both be routed during the migration. Same size where the space allows it.
  const cidrPlan: BlueprintCidr[] = vpcs.map((v) => {
    const id = v.vpcId ?? v.id
    const src = v.privateSpace?.cidrBlock ?? null
    const parsed = src ? parseCidr(src) : null
    const reasons: string[] = []
    if (!parsed) {
      reasons.push('The source VPC has no usable CIDR; choose the size from the expected number of replicas')
      return { vpcId: id, name: v.name, sourceCidr: src, recommendedCidr: null, prefix: null, reasons }
    }
    const prefix = Math.min(MAX_PREFIX, Math.max(MIN_PREFIX, parsed.prefix))
    if (prefix !== parsed.prefix) reasons.push(`Source is /${parsed.prefix}; a Private Space takes /${MIN_PREFIX} to /${MAX_PREFIX}, so /${prefix} is used`)
    const found = firstFree(prefix, used)
    if (!found) {
      reasons.push(`No free /${prefix} left in 10.0.0.0/8, 172.16.0.0/12 or 192.168.0.0/16`)
      return { vpcId: id, name: v.name, sourceCidr: src, recommendedCidr: null, prefix, reasons }
    }
    used.push(found)
    reasons.push(
      'Does not overlap any source VPC, route, VPN remote network, firewall source or DNS server range, nor 100.64.0.0/10 (CGNAT)',
      'Network can not be changed after the space is created: confirm with the network team that the range is free on-premises'
    )
    return { vpcId: id, name: v.name, sourceCidr: src, recommendedCidr: formatCidr(found), prefix, reasons }
  })
  const recommended = new Map(cidrPlan.map((c) => [c.vpcId, c.recommendedCidr]))

  // 2. VPN and Transit Gateway.
  const connectivity: BlueprintConnection[] = []
  for (const c of objects.filter((o) => o.category === 'network_vpn' || o.category === 'network_transit_gateway')) {
    const id = c.vpcId ?? ''
    const s = c.summary as Obj
    const space = recommended.get(id)
    const remote = list(s.remoteNetworks)
    const src: BlueprintConnection['source'] = {}
    for (const [k, v] of Object.entries(s)) src[k] = typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' || v === null ? v : null
    if (c.category === 'network_vpn') {
      connectivity.push({
        vpcId: id,
        kind: 'VPN',
        name: c.name,
        source: src,
        requirements: [
          `Create the IPsec VPN on the Private Space in ${targetRegion} (AWS GovCloud East), peer address ${str(s.remoteIpAddress) ?? '?'}`,
          `Local ASN ${str(s.localAsn) ?? '?'}; ${str(s.tunnels) ?? '2'} tunnels, as in the source`,
          `Remote networks to route: ${remote.join(', ') || '?'}${space ? `; none may overlap the space CIDR ${space}` : ''}`,
          'The target generates new pre-shared keys and new AWS tunnel endpoints: reconfigure the remote device with them, then confirm both tunnels are UP',
          'Open the remote firewall for the new tunnel endpoints (the source endpoints are listed under Static IPs)',
          'GovCloud is a separate AWS partition: the source VPN can not be moved or re-pointed, only recreated'
        ]
      })
    } else {
      connectivity.push({
        vpcId: id,
        kind: 'Transit Gateway',
        name: c.name,
        source: src,
        requirements: [
          `Create the Transit Gateway attachment for the Private Space in ${targetRegion}`,
          'The Transit Gateway must be in the customer AWS GovCloud account and shared (AWS RAM) with the Private Space; accept the attachment on the gateway',
          `Associate and propagate routes for ${space ?? 'the space CIDR'} and add return routes on the gateway route table`,
          'A commercial-partition Transit Gateway can not be attached to a GovCloud space: peer or recreate it in GovCloud first'
        ]
      })
    }
  }
  for (const v of topology.filter((t) => t.peeringOrDirectConnect.length)) {
    connectivity.push({
      vpcId: v.vpcId,
      kind: 'Transit Gateway',
      name: `Replacement for ${v.peeringOrDirectConnect.join(', ')}`,
      source: {},
      requirements: ['Peering and Direct Connect are not supported by a Private Space: attach the peer network to a Transit Gateway or a VPN instead']
    })
  }
  if (!objects.some((o) => o.category === 'network_transit_gateway')) {
    gaps.push('No Transit Gateway was readable in the source (the endpoint answered 404/403); confirm in the source whether any attachment exists')
  }

  // 3. Static IPs. A space's egress NAT addresses are assigned by AWS when it is ready, so each
  // source address maps to "assigned later" and the work is updating the parties that allowlist it.
  const egress: BlueprintEgressAddress[] = []
  for (const c of objects.filter((o) => o.category === 'network_vpn')) {
    for (const ip of list((c.summary as Obj).tunnelExternalIps)) {
      egress.push({
        vpcId: c.vpcId ?? '',
        role: `VPN tunnel endpoint (${c.name})`,
        sourceAddress: ip,
        targetAddress: 'assigned when the target VPN is created',
        action: 'Replace in the remote device and its firewall'
      })
    }
  }
  const lbs = objects.filter((o) => o.category === 'load_balancer_ingress' && !o.id.includes('/rule:'))
  const staticSets = objects.filter((o) => o.category === 'network_static_ips')
  const appSets = staticSets.filter((o) => (o.summary as Obj).kind === 'application')
  const lbSets = staticSets.filter((o) => (o.summary as Obj).kind === 'load balancer')
  for (const o of appSets) {
    for (const ip of list((o.summary as Obj).addresses)) {
      egress.push({ vpcId: o.vpcId ?? '', role: `Application static IP (${o.name})`, sourceAddress: ip, targetAddress: 'Private Space egress NAT address, assigned when the space is ready', action: 'Partners add the new address before cutover; remove this one afterwards' })
    }
  }
  for (const v of topology) {
    egress.push({
      vpcId: v.vpcId,
      role: 'Application egress (NAT)',
      sourceAddress: appSets.some((o) => o.vpcId === v.vpcId) ? 'listed above, per application' : 'no application with static IPs found',
      targetAddress: 'egress NAT addresses of the Private Space, assigned when it is ready',
      action: 'Read the new addresses from the space, then ask every partner that allowlists the old ones to add them before cutover'
    })
  }
  if (!appSets.length) gaps.push('No application static IPs were found in the VPC environments; if applications use static IPs, check network-raw/ for the response shape')
  if (lbs.length && !lbSets.length) gaps.push('No load balancer address could be read or resolved; list them from the DLB settings')

  // 4. Ingress TLS, replacing DLB certificate configuration.
  const ingressCertificates: BlueprintIngressCertificate[] = objects
    .filter((o) => o.category === 'tls_and_certificates')
    .map((o) => {
      const s = o.summary as Obj
      const lb = lbs.find((l) => o.id.startsWith(`${l.id}/`))
      const expires = str(s.expiresAt)
      const mtls = Boolean(s.mutualAuthentication) || Boolean(str(s.clientCertificateName)) || o.level === 2
      const days = expires ? Math.floor((Date.parse(expires) - (options.now ?? new Date()).getTime()) / 86_400_000) : null
      const slug = (t: string): string => t.toLowerCase().replace(/[^a-z0-9]+/g, '-')
      return {
        vpcId: o.vpcId ?? '',
        loadBalancer: lb?.name ?? '?',
        sourceCertificate: o.name,
        expiresAt: expires,
        mutualTls: mtls,
        suggestedTlsContext: `${slug(lb?.name ?? 'ingress')}-${slug(o.name)}`,
        mappings: str(s.mappings),
        requirements: [
          'Create a TLS context on the Private Space ingress and upload the certificate chain and private key (the source key can not be read back)',
          ...(mtls ? ['Mutual TLS: upload the client CA truststore and set the verification mode to match the source'] : []),
          ...(days !== null && days < 90 ? [days < 0 ? 'The source certificate has expired: issue a new one' : `Expires in ${days} days: issue a new certificate rather than moving this one`] : []),
          'Ingress endpoint domain must match the application publicUrl, or the ingress config is lost'
        ]
      }
    })
  const ingressRules: BlueprintIngressRule[] = objects
    .filter((o) => o.category === 'load_balancer_ingress' && o.id.includes('/rule:'))
    .map((o) => ({
      vpcId: o.vpcId ?? '',
      loadBalancer: lbs.find((l) => o.id.startsWith(`${l.id}/`))?.name ?? '?',
      rule: o.name,
      target: o.level === 3 ? 'review: may not map directly' : 'ingress path rule'
    }))

  // 5. Vanity-domain DNS cutover, one plan per domain served by a load balancer.
  const domains = new Map<string, { vpcId: string; lb: string }>()
  for (const l of lbs) {
    const d = str((l.summary as Obj).domain)
    if (d) domains.set(d, { vpcId: l.vpcId ?? '', lb: l.name })
  }
  for (const c of ingressCertificates) for (const d of list(c.mappings)) if (!domains.has(d)) domains.set(d, { vpcId: c.vpcId, lb: c.loadBalancer })
  const dnsCutover: BlueprintDomainCutover[] = [...domains].map(([domain, ref]) => ({
    domain,
    vpcId: ref.vpcId,
    loadBalancer: ref.lb,
    steps: [
      { when: 'Before anything', action: `Read the current TTL of ${domain}; every wait below is at least that long` },
      { when: 'Ingress ready', action: `Deploy the apps behind the Private Space ingress, then test with the new ingress hostname (curl --resolve ${domain}:443:<ingress ip>) before touching DNS` },
      { when: 'T minus (current TTL + 1 h)', action: `Lower the TTL of ${domain} to ${TTL_BEFORE_CUTOVER}s`, ttlSeconds: TTL_BEFORE_CUTOVER },
      { when: 'Cutover window', action: `Set the TTL to ${TTL_AT_CUTOVER}s, then repoint the CNAME from the DLB hostname to the Private Space ingress hostname`, ttlSeconds: TTL_AT_CUTOVER },
      { when: 'Cutover + 15 min', action: 'Check resolution from outside and inside the network (including internal DNS servers), the TLS certificate served, and 5xx rates' },
      { when: 'Rollback', action: `Repoint the CNAME back to the DLB; it takes effect within ${TTL_AT_CUTOVER}s. Keep the DLB and the source apps running until the steady TTL has elapsed` },
      { when: 'Cutover + 48 h, stable', action: `Raise the TTL to ${TTL_STEADY}s`, ttlSeconds: TTL_STEADY },
      { when: 'After sign-off', action: 'Decommission the DLB and the CloudHub 1.0 apps' }
    ]
  }))
  if (!dnsCutover.length) gaps.push('No vanity domain was found on a load balancer (none in the source, or the domain field is not in the response); list them from the DNS provider')
  gaps.push('The current TTL of each vanity domain and the DNS provider are not known to the tool')

  // 6. Conflicts among the ranges the migration touches. A recommended block never conflicts
  // by construction; these are the source ranges that already do, or that a space can't take.
  const conflicts: BlueprintConflict[] = []
  const named: Array<{ label: string; cidr: Cidr; text: string }> = []
  const push = (label: string, text: string | null): void => {
    const c = text ? parseCidr(text) : null
    if (c && c.prefix > 0) named.push({ label, cidr: c, text: text as string })
  }
  for (const v of topology) push(`VPC ${v.name}`, v.cidrBlock)
  for (const o of objects) {
    const s = o.summary as Obj
    if (o.category === 'network_vpn') for (const r of list(s.remoteNetworks)) push(`VPN ${o.name} remote network`, r)
    if (o.category === 'network_routing') push(`Route ${o.name}`, str(s.cidrBlock))
  }
  const cgnat = parseCidr('100.64.0.0/10') as Cidr
  for (let i = 0; i < named.length; i++) {
    const x = named[i]
    if (overlaps(x.cidr, cgnat)) conflicts.push({ severity: 'error', a: x.label, b: '100.64.0.0/10 (CGNAT)', text: `${x.text} overlaps the carrier-grade NAT range` })
    for (let j = i + 1; j < named.length; j++) {
      const y = named[j]
      if (x.label === y.label || !overlaps(x.cidr, y.cidr)) continue
      // A route to a range inside its own VPC is the VPC's local route, not a clash.
      if (x.label.startsWith('Route') !== y.label.startsWith('Route') && (x.label.startsWith('VPC') || y.label.startsWith('VPC')) && x.text === y.text) continue
      conflicts.push({ severity: 'error', a: x.label, b: y.label, text: `${x.text} overlaps ${y.text}` })
    }
  }
  for (const v of topology) {
    const c = v.cidrBlock ? parseCidr(v.cidrBlock) : null
    if (c && (c.prefix < MIN_PREFIX || c.prefix > MAX_PREFIX)) conflicts.push({ severity: 'warning', a: `VPC ${v.name}`, b: 'Private Space', text: `${v.cidrBlock} is /${c.prefix}; a Private Space takes /${MIN_PREFIX} to /${MAX_PREFIX}` })
    if (c && !POOLS.some((p) => overlaps(c, parseCidr(p) as Cidr))) conflicts.push({ severity: 'warning', a: `VPC ${v.name}`, b: 'RFC 1918', text: `${v.cidrBlock} is not a private (RFC 1918) range` })
  }

  // 7. Old (CloudHub 1.0 VPC) next to new (Private Space), per VPC.
  const comparison: BlueprintComparisonRow[] = []
  for (const v of topology) {
    const plan = cidrPlan.find((c) => c.vpcId === v.vpcId)
    const row = (attribute: string, oldV: string, newV: string): void => void comparison.push({ vpcId: v.vpcId, vpc: v.name, attribute, old: oldV || '—', new: newV || '—' })
    row('Platform', 'CloudHub 1.0 VPC', 'CloudHub 2.0 Private Space')
    row('Region', v.region ?? '?', targetRegion)
    row('CIDR', v.cidrBlock ?? '?', plan?.recommendedCidr ?? '(none available)')
    row('Internal DNS', v.dnsServers.join(', '), v.dnsServers.join(', ') && `${v.dnsServers.join(', ')} (must be reachable from the new CIDR)`)
    row('Firewall rules', `${v.firewallRules} inbound rule(s)`, `${v.firewallRules} added to the space's managed rules (defaults kept)`)
    row('Static routes', v.staticRoutes.map((r) => `${r.cidr} → ${r.nextHop}`).join('; '), v.staticRoutes.map((r) => r.cidr).join(', ') && `reserved CIDRs ${v.staticRoutes.map((r) => r.cidr).join(', ')}`)
    row('VPN', v.vpns.join(', '), v.vpns.length ? `${v.vpns.length} recreated, new keys and endpoints` : '')
    row('Transit Gateway', v.transitGateways.join(', '), v.transitGateways.length ? 'attachment recreated in GovCloud' : '')
    row('Ingress', v.loadBalancers.length ? `Dedicated Load Balancer ${v.loadBalancers.join(', ')}` : 'Shared load balancer', 'Private Space ingress with TLS contexts')
    row('Egress', 'VPC static IPs', 'Private Space egress NAT addresses')
  }

  // 8. Downstream allowlist changes: who must add the new addresses and drop the old ones.
  const allowlistChanges: BlueprintAllowlistChange[] = []
  for (const c of objects.filter((o) => o.category === 'network_vpn')) {
    const vpcId = c.vpcId ?? ''
    for (const ip of list((c.summary as Obj).tunnelExternalIps)) {
      allowlistChanges.push({ vpcId, party: `Remote VPN device (${str((c.summary as Obj).remoteIpAddress) ?? c.name})`, direction: 'inbound to the party', action: 'remove', address: ip, note: 'Source tunnel endpoint; remove after cutover' })
    }
    allowlistChanges.push({ vpcId, party: `Remote VPN device (${str((c.summary as Obj).remoteIpAddress) ?? c.name})`, direction: 'inbound to the party', action: 'add', address: '<new tunnel endpoints>', note: 'Known once the target VPN is created; two per connection' })
  }
  for (const p of cidrPlan.filter((x) => x.recommendedCidr)) {
    allowlistChanges.push({ vpcId: p.vpcId, party: 'On-premises and partner firewalls', direction: 'inbound to the party', action: 'add', address: p.recommendedCidr as string, note: `Private Space CIDR (replaces ${p.sourceCidr ?? 'the VPC range'}) wherever the VPC range is allowed` })
    if (p.sourceCidr) allowlistChanges.push({ vpcId: p.vpcId, party: 'On-premises and partner firewalls', direction: 'inbound to the party', action: 'remove', address: p.sourceCidr, note: 'Remove after the source apps are decommissioned' })
  }
  for (const v of topology) {
    const ips = [...new Set(appSets.filter((o) => o.vpcId === v.vpcId).flatMap((o) => list((o.summary as Obj).addresses)))]
    allowlistChanges.push({ vpcId: v.vpcId, party: "Partners that allowlist the apps' outbound IPs", direction: 'inbound to the party', action: 'add', address: '<Private Space egress NAT addresses>', note: 'Known when the space is ready; add before cutover' })
    for (const ip of ips) allowlistChanges.push({ vpcId: v.vpcId, party: "Partners that allowlist the apps' outbound IPs", direction: 'inbound to the party', action: 'remove', address: ip, note: 'CloudHub 1.0 static IP; remove after decommissioning' })
  }
  for (const l of lbs) {
    allowlistChanges.push({ vpcId: l.vpcId ?? '', party: 'Clients that allowlist the load balancer', direction: 'outbound from the party', action: 'add', address: '<Private Space ingress addresses>', note: `Replaces dedicated load balancer ${l.name}` })
    const set = lbSets.find((o) => o.id.startsWith(l.id))
    for (const ip of list((set?.summary as Obj | undefined)?.addresses)) allowlistChanges.push({ vpcId: l.vpcId ?? '', party: 'Clients that allowlist the load balancer', direction: 'outbound from the party', action: 'remove', address: ip, note: `Address of ${l.name}; remove after cutover` })
  }

  return { generatedAt: (options.now ?? new Date()).toISOString(), targetRegion, topology, cidrPlan, connectivity, conflicts, comparison, allowlistChanges, egress, ingressCertificates, ingressRules, dnsCutover, gaps }
}

const cell = (v: unknown): string => String(v ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ')
const table = (head: string[], rows: unknown[][]): string =>
  rows.length ? [`| ${head.join(' | ')} |`, `| ${head.map(() => '---').join(' | ')} |`, ...rows.map((r) => `| ${r.map(cell).join(' | ')} |`)].join('\n') : '_None._'

export function renderBlueprintMarkdown(b: NetworkBlueprint): string {
  const out: string[] = ['# Network configuration blueprint', '', `Generated ${b.generatedAt} · target region ${b.targetRegion}`, '']
  out.push('## 1. Source topology', '')
  out.push(table(['VPC', 'Region', 'CIDR', 'Environments', 'Firewall rules', 'DNS servers', 'Routes', 'VPN', 'Transit Gateway', 'Load balancers'], b.topology.map((v) => [v.name, v.region, v.cidrBlock, v.environments.join(', '), v.firewallRules, v.dnsServers.join(', '), v.staticRoutes.map((r) => `${r.cidr} → ${r.nextHop}`).join('; '), v.vpns.join(', '), v.transitGateways.join(', '), v.loadBalancers.join(', ')])), '')
  out.push('## 2. Private Space CIDR blocks', '', table(['VPC', 'Source CIDR', 'Recommended', 'Why'], b.cidrPlan.map((c) => [c.name, c.sourceCidr, c.recommendedCidr ?? '—', c.reasons.join('. ')])), '')
  out.push('## 3. Transit Gateway and IPsec VPN', '')
  for (const c of b.connectivity) out.push(`### ${c.kind}: ${c.name}`, '', ...c.requirements.map((r) => `- ${r}`), '')
  if (!b.connectivity.length) out.push('_None._', '')
  out.push('## 4. Static IP mapping', '', table(['VPC', 'Role', 'Source', 'Target', 'Action'], b.egress.map((e) => [e.vpcId, e.role, e.sourceAddress, e.targetAddress, e.action])), '')
  out.push('## 5. Ingress TLS', '', table(['Load balancer', 'Source certificate', 'Expires', 'mTLS', 'Target TLS context', 'Domains'], b.ingressCertificates.map((c) => [c.loadBalancer, c.sourceCertificate, c.expiresAt, c.mutualTls ? 'yes' : 'no', c.suggestedTlsContext, c.mappings])), '')
  for (const c of b.ingressCertificates) out.push(`**${c.suggestedTlsContext}**`, ...c.requirements.map((r) => `- ${r}`), '')
  if (b.ingressRules.length) out.push('Proxy rules', '', table(['Load balancer', 'Rule', 'Target'], b.ingressRules.map((r) => [r.loadBalancer, r.rule, r.target])), '')
  out.push('## 6. Vanity domain DNS cutover', '')
  for (const d of b.dnsCutover) out.push(`### ${d.domain}`, '', table(['When', 'Action'], d.steps.map((s) => [s.when, s.action])), '')
  if (!b.dnsCutover.length) out.push('_None._', '')
  out.push('## 7. CIDR conflicts', '', table(['Severity', 'Between', 'Detail'], b.conflicts.map((c) => [c.severity, `${c.a} / ${c.b}`, c.text])), '')
  out.push('## 8. Old and new topology', '', table(['VPC', 'Attribute', 'Old (CloudHub 1.0)', 'New (Private Space)'], b.comparison.map((r) => [r.vpc, r.attribute, r.old, r.new])), '')
  out.push('## 9. Downstream allowlist changes', '', table(['Party', 'Action', 'Address', 'Note'], b.allowlistChanges.map((a) => [a.party, a.action, a.address, a.note])), '')
  out.push('## Not covered by the data', '', ...b.gaps.map((g) => `- ${g}`), '')
  return out.join('\n')
}
