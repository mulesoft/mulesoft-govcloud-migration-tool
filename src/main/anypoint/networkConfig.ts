/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { authedGet, extractArray, httpStatusOf } from './httpClient'
import { logInfo } from '../logging/logger'
import { NETWORK_CATEGORIES, type NetworkLevel, type PrivateSpaceSpec } from '../../shared/networkTypes'
import { mapVpcToPrivateSpace } from '../network/vpcToPrivateSpace'
import { saveRaw } from '../network/rawDump'
import { findLbHosts, findPublicIps, resolvePublicIps } from '../network/addresses'

// Network Configurations fetch (NETWORK_MIGRATION_PLAN.md): reads one business group's
// CloudHub 1.0 network (VPCs, with their firewall rules, DNS, static routes, VPN,
// Transit Gateway attachments and dedicated load balancers) from the public Anypoint
// APIs, and turns it into one flat list of objects per category, each with its
// automation level. The source is CloudHub 1.0 and Hybrid only: it has no Private Spaces
// to read, and Hybrid has no Anypoint-managed network. Read-only.
//
// The CloudHub API reference isn't machine-readable from here, so the paths below come
// from the public API as documented and are NOT yet checked against a live org. Where a
// resource has more than one plausible path they are tried in order and the one that
// answered is logged. A path that 404s is reported in `warnings`, never silently empty.
// Nothing sensitive is kept: key-like fields are dropped, and a certificate is recorded
// by name and expiry only.

export interface NetworkObject {
  category: string
  // Stable within the business group: 'vpc:<id>', 'vpc:<id>/firewall:<n>', …
  id: string
  name: string
  level: NetworkLevel
  // Why the level isn't the category default, or what the operator must check.
  notes: string[]
  vpcId?: string
  // A VPC's Private Space (network_isolation only).
  privateSpace?: PrivateSpaceSpec
  // A dedicated load balancer's settings that Execute applies to the Private Space (load_balancer_ingress only).
  ingress?: { allowlist: string[] }
  // A VPN's settings that Execute sends when it creates the connection on the new space (network_vpn only).
  vpn?: { localAsn: string; remoteIpAddress: string; staticRoutes: string[] }
  summary: Record<string, string | number | boolean | null>
}

export interface NetworkConfigResult {
  objects: NetworkObject[]
  warnings: string[]
}

type Label = 'source' | 'target'
type Obj = Record<string, unknown>

const ENC = encodeURIComponent
const DEFAULT_LEVEL = new Map(NETWORK_CATEGORIES.map((c) => [c.key, c.level]))

const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {})
const arr = (v: unknown): Obj[] => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object').map(obj) : [])
const text = (v: unknown): string | null => (typeof v === 'string' && v ? v : typeof v === 'number' || typeof v === 'boolean' ? String(v) : null)

// Fields that hold key material, pre-shared keys or certificate bodies.
const SECRETISH = /(secret|password|passphrase|private.?key|pre.?shared|psk|token|certificate$|^key$|pem)/i

function safeSummary(o: Obj, keys: string[]): NetworkObject['summary'] {
  const out: NetworkObject['summary'] = {}
  for (const k of keys) {
    if (SECRETISH.test(k)) continue
    const v = o[k]
    out[k] = typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' ? v : v == null ? null : JSON.stringify(v).slice(0, 200)
  }
  return out
}

function make(category: string, id: string, name: string, extra: Partial<NetworkObject> & Pick<NetworkObject, 'summary'>): NetworkObject {
  return { category, id, name, level: DEFAULT_LEVEL.get(category) ?? 2, notes: [], ...extra }
}

// Tries each path in turn and returns the first that answers; a 404/403 moves on.
async function firstOk(
  label: Label,
  orgId: string,
  paths: string[],
  warnings: string[],
  what: string,
  raw?: string
): Promise<{ path: string; body: unknown } | undefined> {
  const headers = { 'X-ANYPNT-ORG-ID': orgId }
  const statuses: string[] = []
  for (const path of paths) {
    try {
      const body = await authedGet(label, path, undefined, headers)
      logInfo(`${what}: answered by ${path}`, label)
      if (raw) saveRaw(raw, { path, body })
      return { path, body }
    } catch (err) {
      // No status means the call never got a response (expired session, network): say why.
      const status = httpStatusOf(err)
      statuses.push(`${path} → ${status ? `HTTP ${status}` : (err as Error).message}`)
    }
  }
  warnings.push(`${what} could not be read (${statuses.join('; ')})`)
  if (raw) saveRaw(raw, { failed: statuses })
  return undefined
}

// envNames: environment id → name, from /vpcs/associated-environments (and the org structure).
// bgNames: business group id → name, from the org structure. Summaries show names; ids stay in the payload.
// extraEnvIds: environments the associated-environments endpoint lists for this VPC, merged
// with the VPC's own associatedEnvironments.
function vpcObjects(vpcId: string, d: Obj, envNames: Map<string, string>, bgNames: Map<string, string>, extraEnvIds: string[] = []): NetworkObject[] {
  const name = text(d.name) ?? vpcId
  const out: NetworkObject[] = []
  const withVpc = { vpcId }
  const privateSpace = mapVpcToPrivateSpace(d, vpcId)
  // associatedEnvironments are environment ids; sharedWith are business group ids.
  const envIds = [...new Set([...(Array.isArray(d.associatedEnvironments) ? d.associatedEnvironments.map(String) : []), ...extraEnvIds])]
  const sharedIds = Array.isArray(d.sharedWith) ? d.sharedWith.map(String) : []
  const ownerId = text(d.ownerId)

  out.push(
    make('network_isolation', `vpc:${vpcId}`, name, {
      ...withVpc,
      privateSpace,
      summary: {
        ...safeSummary(d, ['region', 'cidrBlock', 'isDefault', 'status']),
        owner: ownerId ? (bgNames.get(ownerId) ?? ownerId) : null,
        environments: envIds.map((id) => envNames.get(id) ?? id).join(', ') || null,
        sharedWith: sharedIds.map((id) => bgNames.get(id) ?? id).join(', ') || null,
        firewallRules: privateSpace.firewallRules.length,
        dnsServers: privateSpace.internalDns.servers.join(', ') || null,
        dnsDomains: privateSpace.internalDns.domains.join(', ') || null
      },
      notes: [
        'Recreated as a Private Space in the target (the VPC upgrade tool works inside one org only)',
        ...privateSpace.issues.map((i) => `${i.level === 'error' ? 'Blocked' : 'Check'}: ${i.text}`)
      ]
    })
  )

  const cidr = text(d.cidrBlock)
  if (cidr) {
    out.push(make('network_addressing', `vpc:${vpcId}/cidr`, cidr, { ...withVpc, summary: { cidrBlock: cidr, vpc: name } }))
  }

  arr(d.firewallRules).forEach((r, i) => {
    const label = `${text(r.protocol) ?? 'tcp'} ${text(r.fromPort) ?? '?'}–${text(r.toPort) ?? '?'} from ${text(r.cidrBlock) ?? '?'}`
    out.push(make('firewall_rules', `vpc:${vpcId}/firewall:${i}`, label, { ...withVpc, summary: safeSummary(r, ['cidrBlock', 'protocol', 'fromPort', 'toPort']) }))
  })

  const dns = obj(d.internalDns)
  const dnsServers = Array.isArray(dns.dnsServers) ? dns.dnsServers.map(String) : []
  const dnsDomains = Array.isArray(dns.specialDomains) ? dns.specialDomains.map(String) : []
  if (dnsServers.length || dnsDomains.length) {
    out.push(
      make('dns_configuration', `vpc:${vpcId}/dns`, `${name} DNS`, {
        ...withVpc,
        summary: { servers: dnsServers.join(', ') || null, specialDomains: dnsDomains.join(', ') || null },
        notes: ['Name resolution must be checked after the move']
      })
    )
  }

  // vpcRoutes are {"Next Hop", "CIDR"}. "Local" and "Internet Gateway" are on every VPC and
  // are not migrated; any other hop is a route through a connection (VPN, Transit Gateway,
  // peering) that has to exist in the target first.
  arr(d.vpcRoutes).forEach((r, i) => {
    const hop = text(r['Next Hop']) ?? '?'
    if (hop === 'Local' || hop === 'Internet Gateway') return
    out.push(
      make('network_routing', `vpc:${vpcId}/route:${i}`, `${text(r.CIDR) ?? '?'} → ${hop}`, {
        ...withVpc,
        level: 2,
        summary: { cidrBlock: text(r.CIDR), nextHop: hop },
        notes: ['Needs its VPN or Transit Gateway connection in the target first']
      })
    )
  })

  envIds.forEach((id) => {
    out.push(make('network_environment_associations', `vpc:${vpcId}/assoc:${id}`, `${name} ↔ ${envNames.get(id) ?? id}`, { ...withVpc, summary: { target: envNames.get(id) ?? id, environmentId: id, type: 'environment' } }))
  })
  sharedIds.forEach((id) => {
    const bg = bgNames.get(id) ?? id
    out.push(
      make('network_environment_associations', `vpc:${vpcId}/shared:${id}`, `${name} ↔ shared with business group ${bg}`, {
        ...withVpc,
        summary: { target: bg, businessGroupId: id, type: 'shared business group' },
        notes: ['Share the Private Space with this business group in the target']
      })
    )
  })

  // Peering and Direct Connect have no Private Space equivalent: Level 3, follow-up only.
  for (const [key, label] of [
    [/peer/i, 'VPC peering'],
    [/direct.?connect/i, 'Direct Connect']
  ] as const) {
    for (const k of Object.keys(d).filter((k) => key.test(k))) {
      const items = arr(d[k])
      items.forEach((p, i) => {
        out.push(
          make('network_peering', `vpc:${vpcId}/${k}:${i}`, `${label} ${text(p.name) ?? text(p.id) ?? i + 1}`, {
            ...withVpc,
            level: 3,
            summary: safeSummary(p, ['id', 'name', 'status', 'cidrBlock']),
            notes: [`${label} can't be moved; redesign with Transit Gateway or VPN`]
          })
        )
      })
    }
  }
  return out
}

// Removes key-like fields at any depth (pre-shared keys, certificates, tokens).
function stripSecrets(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(stripSecrets)
  if (v && typeof v === 'object') {
    return Object.fromEntries(Object.entries(v as Obj).filter(([k]) => !SECRETISH.test(k)).map(([k, x]) => [k, stripSecrets(x)]))
  }
  return v
}

// The IPsec field names haven't been seen (the HAR carries sizes only), so every non-secret
// field is kept rather than a guessed list; nested values are cut to 300 characters.
function anySummary(o: Obj): NetworkObject['summary'] {
  const out: NetworkObject['summary'] = {}
  for (const [k, v] of Object.entries(o)) {
    if (SECRETISH.test(k)) continue
    out[k] = typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' ? v : v == null ? null : JSON.stringify(stripSecrets(v)).slice(0, 300)
  }
  return out
}

function connectionObjects(vpcId: string, kind: 'VPN' | 'Transit Gateway', items: Obj[]): NetworkObject[] {
  return items.map((c, i) => {
    // IPsec connections are {id, name, spec:{…}, state:{…}}: the useful fields are lifted out.
    const spec = obj(c.spec)
    const state = obj(c.state)
    const name = text(c.name) ?? text(spec.name) ?? text(c.id) ?? `${kind} ${i + 1}`
    const tunnels = arr(state.vpnTunnels)
    // Live data has localAsn under state; spec is kept as a fallback.
    const localAsn = text(state.localAsn) ?? text(spec.localAsn)
    const remoteNetworks = Array.isArray(spec.remoteNetworks) ? spec.remoteNetworks.map(String) : []
    const flat: NetworkObject['summary'] =
      kind === 'VPN' && (c.spec || c.state)
        ? {
            id: text(c.id),
            name,
            remoteIpAddress: text(spec.remoteIpAddress),
            localAsn,
            remoteAsn: text(spec.remoteAsn),
            // Remote networks listed = static routing; none = routes learned over BGP.
            routing: remoteNetworks.length ? 'Static' : 'BGP',
            remoteNetworks: remoteNetworks.join(', ') || null,
            connectionStatus: text(state.vpnConnectionStatus),
            tunnels: tunnels.length,
            tunnelsUp: `${tunnels.filter((t) => text(t.status)?.toUpperCase() === 'UP').length} of ${tunnels.length} up`,
            tunnelStatus: tunnels.map((t) => text(t.status) ?? '?').join(', ') || null,
            // The AWS-side public endpoints the remote device peers with; they change in the target.
            tunnelExternalIps: tunnels.map((t) => text(t.localExternalIpAddress)).filter(Boolean).join(', ') || null,
            staticRoutes: arr(state.staticRoutes).map((r) => text(r.remoteNetwork) ?? '?').join(', ') || null
          }
        : anySummary(c)
    // Routes the remote side owns: the spec's remote networks plus any static route the connection carries.
    const routes = [...new Set([...(Array.isArray(spec.remoteNetworks) ? spec.remoteNetworks : []).map((r) => (typeof r === 'string' ? r : '')), ...arr(state.staticRoutes).map((r) => text(r.remoteNetwork) ?? '')].filter(Boolean))]
    const vpn =
      kind === 'VPN' && text(spec.remoteIpAddress) && localAsn
        ? { localAsn, remoteIpAddress: text(spec.remoteIpAddress) as string, staticRoutes: routes }
        : undefined
    return make(kind === 'VPN' ? 'network_vpn' : 'network_transit_gateway', `vpc:${vpcId}/${kind === 'VPN' ? 'vpn' : 'tgw'}:${text(c.id) ?? i}`, name, {
      vpcId,
      level: 2,
      ...(vpn && { vpn }),
      summary: { kind, ...flat },
      notes: ['Recreated in the target, then the operator confirms the tunnel or attachment is up']
    })
  })
}

// The DLB's allowlisted CIDRs (`ipWhitelist`): an array of strings, or one string separated by commas/spaces.
// Entries of any other shape are ignored here and so never become firewall rules.
function allowlistOf(v: unknown): string[] {
  const raw = Array.isArray(v) ? v : typeof v === 'string' ? v.split(/[\s,]+/) : []
  return [...new Set(raw.filter((x): x is string => typeof x === 'string').map((x) => x.trim()).filter(Boolean))]
}

function loadBalancerObjects(items: Obj[], vpcOfList?: string): NetworkObject[] {
  const out: NetworkObject[] = []
  for (const lb of items) {
    const name = text(lb.name) ?? text(lb.id) ?? 'load balancer'
    const id = `dlb:${text(lb.id) ?? name}`
    const vpcId = text(lb.vpcId) ?? vpcOfList
    const endpoints = arr(lb.sslEndpoints)
    // Mapping rules sit on each certificate (sslEndpoints[].mappings) and, in older responses, on the
    // load balancer; the same rule on two certificates is listed once.
    const seen = new Set<string>()
    const rules = [...arr(lb.mappings), ...endpoints.flatMap((e) => arr(e.mappings))].filter((m) => {
      const key = JSON.stringify(m)
      return seen.has(key) ? false : (seen.add(key), true)
    })
    const allowlist = allowlistOf(lb.ipWhitelist)
    out.push(
      make('load_balancer_ingress', id, name, {
        vpcId,
        ingress: { allowlist },
        summary: {
          ...safeSummary(lb, ['state', 'ipWhitelist', 'trackingId', 'domain', 'httpMode', 'defaultCipherSuite', 'tlsv1', 'tlsv13', 'upstreamTlsv12', 'transportDownstreamProtocols', 'proxyReadTimeout', 'keepUrlEncoding', 'forwardClientCertificate']),
          certificates: endpoints.length,
          mappingRules: rules.length,
          allowlistEntries: allowlist.length
        },
        notes: ['Becomes an ingress endpoint; the cutover (DNS update, DLB failover) is manual']
      })
    )
    // Certificates are recorded by name (CN, SANs, label), never by content.
    endpoints.forEach((e, i) => {
      const cn = text(e.publicKeyCN) ?? text(e.certificateName) ?? text(e.certificate_name) ?? text(obj(e.certificate).name) ?? text(e.publicKeyLabel) ?? `certificate ${i + 1}`
      out.push(
        make('tls_and_certificates', `${id}/tls:${i}`, cn, {
          vpcId,
          level: 3,
          summary: {
            ...safeSummary(e, ['publicKeyCN', 'publicKeySANs', 'publicKeyLabel', 'certificateName', 'expiresAt', 'mappings', 'verifyClientMode', 'verificationMode', 'mutualAuthentication', 'clientCertCN', 'clientCertificateName']),
            loadBalancer: name,
            default: text(lb.defaultSslEndpoint) === String(i)
          },
          notes: ['Certificate content is not read; it must be manually added in the target organization']
        })
      )
    })
    // Proxy rules (mappings) that rewrite the path or target are often not expressible on CH2.
    rules.forEach((m, i) => {
      const rewrites = Boolean(text(m.upstream) && /\{|\*|rewrite/i.test(JSON.stringify(m)))
      out.push(
        make('load_balancer_ingress', `${id}/rule:${i}`, `${text(m.inputUri) ?? text(m.input) ?? 'rule'} → ${text(m.appName) ?? text(m.app) ?? '?'}`, {
          vpcId,
          level: rewrites ? 3 : 2,
          summary: { ...safeSummary(m, ['inputUri', 'appName', 'appUri', 'upstreamProtocol']), loadBalancer: name },
          notes: rewrites ? ["This proxy rule may not map directly to CloudHub 2.0 ingress"] : []
        })
      )
    })
  }
  return out
}

// Public addresses other parties allowlist: the static IPs of the applications in the VPC's
// environments, and the dedicated load balancer's addresses. The field names of these
// responses haven't been seen, so addresses are found by scanning (network/addresses.ts) and
// the raw responses are saved to network-raw/ to check. An app that has static IPs enabled
// but yielded no address is reported in `warnings`, never silently empty.
// forbidden: environments whose applications the account may not list (HTTP 401/403), reported once by the caller.
async function applicationAddresses(label: Label, orgId: string, envId: string, envName: string, vpcId: string, region: string | null, warnings: string[], forbidden: Set<string>): Promise<NetworkObject[]> {
  const headers = { 'X-ANYPNT-ORG-ID': orgId, 'X-ANYPNT-ENV-ID': envId }
  let apps: Obj[]
  try {
    apps = extractArray(await authedGet(label, '/cloudhub/api/applications', undefined, headers))
  } catch (err) {
    const status = httpStatusOf(err)
    if (status === 403 || status === 401) {
      forbidden.add(envName)
    } else {
      warnings.push(`Applications of environment ${envName} could not be read (${status ? `HTTP ${status}` : (err as Error).message}). Check the connection and sync again.`)
    }
    return []
  }
  const out: NetworkObject[] = []
  for (const item of apps.slice(0, 100)) {
    const domain = text(item.domain)
    if (!domain || (region && text(item.region) && text(item.region) !== region)) continue
    let detail: Obj = {}
    for (const path of [`/cloudhub/api/v2/applications/${ENC(domain)}`, `/cloudhub/api/applications/${ENC(domain)}`]) {
      try {
        detail = obj(await authedGet(label, path, undefined, headers))
        break
      } catch {
        /* try the next path */
      }
    }
    const merged = { ...item, ...detail }
    const ips = findPublicIps(merged)
    const enabled = merged.staticIPsEnabled === true || merged.staticIpsEnabled === true
    if (!enabled && !ips.length) continue
    saveRaw(`app-${vpcId}-${domain}`, { path: `/cloudhub/api/v2/applications/${domain}`, body: merged })
    if (!ips.length) warnings.push(`Application ${domain} has static IPs enabled but no address was found in its response (see network-raw/app-${vpcId}-${domain}.json)`)
    out.push(
      make('network_static_ips', `vpc:${vpcId}/app:${domain}`, `${domain} (${envName})`, {
        vpcId,
        summary: { kind: 'application', environment: envName, staticIpsEnabled: enabled, addresses: ips.join(', ') || null },
        notes: ['Partners that allowlist these addresses must add the Private Space egress addresses before cutover']
      })
    )
  }
  if (apps.length > 100) warnings.push(`Environment ${envName} has ${apps.length} applications; static IPs were read for the first 100`)
  return out
}

async function loadBalancerAddresses(vpcId: string, lbs: Obj[], warnings: string[]): Promise<NetworkObject[]> {
  const out: NetworkObject[] = []
  for (const lb of lbs) {
    const name = text(lb.name) ?? text(lb.id) ?? 'load balancer'
    const hosts = findLbHosts(lb)
    const resolved = (await Promise.all(hosts.map(resolvePublicIps))).flat()
    const ips = [...new Set([...findPublicIps(lb), ...resolved])].sort()
    if (!ips.length) {
      warnings.push(`Load balancer ${name} yielded no public address (hosts found: ${hosts.join(', ') || 'none'})`)
      continue
    }
    out.push(
      make('network_static_ips', `dlb:${text(lb.id) ?? name}/addresses`, `${name} (load balancer)`, {
        vpcId,
        summary: { kind: 'load balancer', hosts: hosts.join(', ') || null, addresses: ips.join(', ') },
        notes: ['Clients that allowlist these addresses must add the Private Space ingress addresses before cutover']
      })
    )
  }
  return out
}

// names: business group and environment id → name (the org structure), so summaries show names.
export async function fetchNetworkConfig(args: { label: Label; orgId: string; names?: { bgs: Map<string, string>; envs: Map<string, string> } }): Promise<NetworkConfigResult> {
  const { label, orgId } = args
  const warnings: string[] = []
  const objects: NetworkObject[] = []
  const ch1 = `/cloudhub/api/organizations/${ENC(orgId)}`
  const bgNames = args.names?.bgs ?? new Map<string, string>()
  const forbidden = new Set<string>()

  // Environment names for the associations (confirmed: an array of {environmentId, environmentName, vpcId, ...}).
  // Associations are kept by the org that owns the VPC (often the root org, not the business
  // group asked about), so they are read per owner org; the business group's own list is first.
  const assocRows: Obj[] = []
  const envNames = new Map<string, string>(args.names?.envs)
  const assocRead = new Set<string>()
  const readAssoc = async (owner: string): Promise<void> => {
    if (assocRead.has(owner)) return
    assocRead.add(owner)
    const raw = owner === orgId ? 'associated-environments' : `associated-environments-${owner}`
    const r = await firstOk(label, owner, [`/cloudhub/api/organizations/${ENC(owner)}/vpcs/associated-environments`], warnings, `VPC environment associations (${owner})`, raw)
    for (const a of extractArray(r?.body)) {
      assocRows.push(a)
      envNames.set(String(a.environmentId), String(a.environmentName ?? a.environmentId))
    }
  }
  await readAssoc(orgId)

  // Org-level legacy IPsec (confirmed in the Runtime Manager HAR; empty in the one org seen).
  const legacy = await firstOk(label, orgId, [`${ch1}/legacyipsec`], warnings, 'Legacy IPsec', 'legacyipsec')
  const legacyVpns = extractArray(legacy?.body).length

  const vpcList = await firstOk(label, orgId, [`${ch1}/vpcs`], warnings, 'VPC list')
  for (const v of extractArray(vpcList?.body)) {
    const vpcId = text(v.id) ?? text(v.vpcId)
    if (!vpcId) continue
    const detail = await firstOk(label, orgId, [`${ch1}/vpcs/${ENC(vpcId)}`], warnings, `VPC ${vpcId}`, `vpc-${vpcId}`)
    await readAssoc(text(obj(detail?.body).ownerId) ?? text(v.ownerId) ?? orgId)
    const assocEnvIds = assocRows.filter((a) => String(a.vpcId) === vpcId).map((a) => String(a.environmentId))
    const vpcRows = vpcObjects(vpcId, { ...v, ...obj(detail?.body) }, envNames, bgNames, assocEnvIds)
    objects.push(...vpcRows)

    // VPN lives under /ipsec (confirmed in the Runtime Manager HAR): the list, one detail per
    // connection, and the vendor configs. Raw responses are saved redacted.
    // The VPN belongs to the org that owns the VPC (its ownerId, often the root org, not the
    // business group it is shared with): asked under the business group the list is empty.
    const vpnOrg = text(obj(detail?.body).ownerId) ?? text(v.ownerId) ?? orgId
    const ipsec = `/cloudhub/api/organizations/${ENC(vpnOrg)}/vpcs/${ENC(vpcId)}/ipsec`
    const vpnList = await firstOk(label, vpnOrg, [ipsec], warnings, `VPNs of ${vpcId}`, `vpn-${vpcId}`)
    const vpns: Obj[] = []
    for (const item of extractArray(vpnList?.body)) {
      const id = text(item.id)
      const d = id ? await firstOk(label, vpnOrg, [`${ipsec}/${ENC(id)}`], warnings, `VPN ${id}`, `vpn-${vpcId}-${id}`) : undefined
      vpns.push({ ...item, ...obj(d?.body) })
    }
    await firstOk(label, vpnOrg, [`${ipsec}/configs`], warnings, `VPN configs of ${vpcId}`, `vpn-configs-${vpcId}`)
    objects.push(...connectionObjects(vpcId, 'VPN', vpns))

    // Upgrade prerequisites (docs.mulesoft.com/cloudhub-2/ch2-migration-infrastructure-vpc-upgrade):
    // no legacy VPNs, no VPC peering or Direct Connect. Either blocks creating the space.
    const space = vpcRows.find((o) => o.category === 'network_isolation')
    const blockers = [
      ...(legacyVpns ? [`${legacyVpns} legacy VPN(s) in the organization; the VPC upgrade requires none (recreate as current VPNs first)`] : []),
      ...(vpcRows.some((o) => o.category === 'network_peering') ? ['VPC peering or Direct Connect is configured; move it to Transit Gateway or VPN first'] : [])
    ]
    for (const text of blockers) {
      space?.privateSpace?.issues.push({ level: 'error', text })
      space?.notes.push(`Blocked: ${text}`)
    }
    // No Transit Gateway endpoint has been observed (none in the Runtime Manager HAR), so none is guessed.

    // Confirmed against a live org: load balancers are listed per VPC.
    let lbs = await firstOk(label, orgId, [`${ch1}/vpcs/${ENC(vpcId)}/loadbalancers`], warnings, `Load balancers of ${vpcId}`, `loadbalancers-${vpcId}`)
    // Like the VPN, they may be listed only under the owning org.
    if (!extractArray(lbs?.body).length && vpnOrg !== orgId) {
      lbs = (await firstOk(label, vpnOrg, [`/cloudhub/api/organizations/${ENC(vpnOrg)}/vpcs/${ENC(vpcId)}/loadbalancers`], warnings, `Load balancers of ${vpcId} (owner org)`, `loadbalancers-${vpcId}-owner`)) ?? lbs
    }
    objects.push(...loadBalancerObjects(extractArray(lbs?.body), vpcId))
    objects.push(...(await loadBalancerAddresses(vpcId, extractArray(lbs?.body), warnings)))
    const vpcRegion = text(obj(detail?.body).region) ?? text(v.region)
    for (const envId of assocEnvIds) {
      objects.push(...(await applicationAddresses(label, orgId, envId, envNames.get(envId) ?? envId, vpcId, vpcRegion, warnings, forbidden)))
    }
  }

  if (forbidden.size) {
    const envs = [...forbidden].join(', ')
    warnings.push(
      `Static IPs were not discovered for environment(s) ${envs}: the source account isn't allowed to list their applications. ` +
        `To fix: give the signed-in user or connected app the "Read Applications" permission (Runtime Manager) on those environments ` +
        `in Access Management, then sync again. Environments with no CloudHub 1.0 apps using static IPs can be ignored.`
    )
  }
  return { objects, warnings }
}
