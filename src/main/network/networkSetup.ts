/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { authedGet, extractArray, httpStatusOf } from '../anypoint/httpClient'
import type { NetworkObject } from '../anypoint/networkConfig'
import { parseCidr } from '../../shared/cidr'
import { TARGET_SPACE_REGION, type NetworkCheckResult, type NetworkDiffRow, type SetupFact } from '../../shared/networkSetup'

// Set up's Checks (NETWORK_GUIDED_SETUP_PLAN.md §4): each reads only its own object in the target, through httpClient,
// and compares it with the values typed in. GET only: the tool writes nothing to the target network.
//
// Private Space fields (browser HAR): GET .../privatespaces/{id} has name, status, provisioning.status and
// network {region, cidrBlock} once the network is set. While provisioning, status is "Unavailable" and
// provisioning.status "InfrastructureProvisionInProgress"; the values of a ready space aren't confirmed yet, so
// anything that isn't in progress or failed counts as ready.

const ENC = encodeURIComponent
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
const str = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '')

const spacesBase = (targetBgId: string): string => `/runtimefabric/api/organizations/${ENC(targetBgId)}/privatespaces`

// Every page: a space on a later page must not read as missing.
async function listSpaces(base: string): Promise<Record<string, unknown>[]> {
  const out: Record<string, unknown>[] = []
  for (let page = 0; page < 50; page++) {
    const body = await authedGet('target', `${base}?size=100&page=${page}`)
    out.push(...extractArray(body))
    if (obj(body).last !== false) break
  }
  return out
}

// "10.0.0.0/22" and " 10.0.0.0/22" are the same block; anything unparsable compares as typed.
const sameCidr = (a: string, b: string): boolean => {
  const x = parseCidr(a)
  const y = parseCidr(b)
  return x && y ? x.start === y.start && x.prefix === y.prefix : a.trim() === b.trim()
}

export function comparePrivateSpace(space: Record<string, unknown>, inputs: { name: string; cidr: string }): NetworkCheckResult {
  const network = obj(space.network)
  const cidr = str(network.cidrBlock)
  const name = str(space.name)
  if (!cidr) {
    return { outcome: 'not_ready', message: `The space ${name} exists, but its network isn't set yet: set its region and CIDR block, then check again.`, rows: [] }
  }
  const region = str(network.region) || str(space.region)
  const status = str(space.status)
  const provisioning = str(obj(space.provisioning).status)
  const failed = /fail|error/i.test(`${status} ${provisioning}`)
  const inProgress = !failed && (/progress|pending|creating/i.test(provisioning) || /unavailable/i.test(status))
  const rows: NetworkDiffRow[] = [
    { field: 'Name', expected: inputs.name, actual: name, ok: name === inputs.name },
    { field: 'Region', expected: TARGET_SPACE_REGION, actual: region || '(not set)', ok: region === TARGET_SPACE_REGION },
    { field: 'CIDR block', expected: inputs.cidr, actual: cidr, ok: sameCidr(cidr, inputs.cidr) },
    { field: 'Status', expected: 'Ready', actual: [status, provisioning && `(${provisioning})`].filter(Boolean).join(' ') || '(none)', ok: !failed && !inProgress }
  ]
  if (rows.slice(0, 3).some((r) => !r.ok) || failed) return { outcome: 'diff', message: "The space doesn't match. See the differences.", rows }
  if (inProgress) return { outcome: 'not_ready', message: 'It matches, but the space is still being set up. Check again in a few minutes.', rows }
  return { outcome: 'match', message: 'It matches.', rows }
}

type Space = Record<string, unknown>
type SpaceHit = { base: string; space: Space } | { missing: NetworkCheckResult }

// The space by name in the target business group: exact first, else ignoring case (the Name row then differs).
async function findSpace(target: { id: string; name: string }, name: string): Promise<SpaceHit> {
  const base = spacesBase(target.id)
  const spaces = await listSpaces(base)
  const hit = spaces.find((s) => str(s.name) === name) ?? spaces.find((s) => str(s.name).toLowerCase() === name.toLowerCase())
  if (hit) return { base: `${base}/${ENC(str(hit.id))}`, space: hit }
  const names = spaces.map((s) => str(s.name)).filter(Boolean)
  return {
    missing: {
      outcome: 'missing',
      message: `No private space named ${name} in business group ${target.name}. ${names.length ? `It has: ${names.join(', ')}.` : 'It has no private spaces yet.'}`,
      rows: []
    }
  }
}

export async function checkPrivateSpace(target: { id: string; name: string }, inputs: { name: string; cidr: string }): Promise<NetworkCheckResult> {
  const hit = await findSpace(target, inputs.name)
  if ('missing' in hit) return hit.missing
  return comparePrivateSpace(obj(await authedGet('target', hit.base)), inputs)
}

// ---------------------------------------------------------------------------
// VPC steps 2–4 (NETWORK_GUIDED_SETUP_PLAN.md §4): environments and business groups, domain and TLS, connections.
// ---------------------------------------------------------------------------

// What a VPC's steps compare, from its synced network objects (same business group) and the org structure.
export interface VpcSetupSource {
  // targetBgId: the source environment's business group's counterpart; absent when there's none yet.
  environments: { name: string; bgName: string; production: boolean; targetBgId?: string; targetEnvId?: string }[]
  sharedBgs: { name: string; targetBgId?: string }[]
  certificates: { cn: string; sans: string[]; loadBalancer: string }[]
  vpns: string[]
  transitGateways: string[]
  dns: { servers: string[]; domains: string[] }
  firewallRules: { cidrBlock: string; protocol: string; fromPort: string; toPort: string }[]
  // Ranges the VPC routes through a VPN or Transit Gateway.
  reservedCidrs: string[]
}

export interface SetupNames {
  envs: Map<string, { name: string; bgId: string; production: boolean }>
  bgNames: Map<string, string>
  // source business group id → target business group id
  targetBg: Map<string, string>
  // `${sourceBgId}:${sourceEnvId}` → target environment id
  targetEnv: Map<string, string>
}

// A list kept as an array, a JSON array string (as the catalog keeps SANs) or comma-separated text.
const list = (v: unknown): string[] => {
  if (typeof v === 'string' && v.trim().startsWith('[')) {
    try {
      return list(JSON.parse(v))
    } catch {
      // not JSON: fall through to comma-separated
    }
  }
  return (Array.isArray(v) ? v.map(str) : str(v).split(/,\s*/)).map((x) => x.trim()).filter(Boolean)
}

export function vpcSetupSource(vpc: NetworkObject, all: NetworkObject[], names: SetupNames): VpcSetupSource {
  const of = (category: string): NetworkObject[] => all.filter((o) => o.vpcId === vpc.vpcId && o.category === category)
  const assoc = of('network_environment_associations')
  // Rows synced before the Private Space spec was kept have none: their steps 5–7 compare nothing.
  const ps = vpc.privateSpace
  return {
    environments: assoc
      .filter((a) => a.summary.type === 'environment')
      .map((a) => {
        const id = str(a.summary.environmentId)
        const env = names.envs.get(id)
        return {
          name: env?.name ?? str(a.summary.target),
          bgName: env ? (names.bgNames.get(env.bgId) ?? env.bgId) : '?',
          production: env?.production ?? false,
          targetBgId: env && names.targetBg.get(env.bgId),
          targetEnvId: env && names.targetEnv.get(`${env.bgId}:${id}`)
        }
      }),
    sharedBgs: assoc
      .filter((a) => a.summary.type !== 'environment')
      .map((a) => ({ name: str(a.summary.target), targetBgId: names.targetBg.get(str(a.summary.businessGroupId)) })),
    certificates: of('tls_and_certificates').map((c) => ({
      cn: c.name,
      sans: list(c.summary.publicKeySANs).filter((x) => x !== c.name),
      loadBalancer: str(c.summary.loadBalancer)
    })),
    vpns: of('network_vpn').map((o) => o.name),
    transitGateways: of('network_transit_gateway').map((o) => o.name),
    dns: { servers: ps?.internalDns.servers ?? [], domains: ps?.internalDns.domains ?? [] },
    firewallRules: ps?.firewallRules ?? [],
    reservedCidrs: ps?.reservedCidrs ?? []
  }
}

const ruleText = (r: VpcSetupSource['firewallRules'][number]): string =>
  `${r.protocol || 'tcp'} ${r.fromPort === r.toPort ? r.fromPort : `${r.fromPort}–${r.toPort}`} from ${r.cidrBlock}`
const isUdp = (r: VpcSetupSource['firewallRules'][number]): boolean => /udp/i.test(r.protocol)

const envKind = (production: boolean): string => (production ? 'production' : 'sandbox')

// What Set up shows under "In the source" for steps 2–4.
export function vpcSetupFacts(src: VpcSetupSource): Record<string, SetupFact[]> {
  const facts = (xs: SetupFact[]): SetupFact[] => xs.filter((f) => f.items.length)
  return {
    environments: facts([
      { label: 'Environments', items: src.environments.map((e) => `${e.name} (${envKind(e.production)}, business group ${e.bgName})`) },
      { label: 'Shared with business groups', items: src.sharedBgs.map((b) => b.name) }
    ]),
    tls: facts([
      {
        label: 'Certificates',
        items: src.certificates.map((c) => [c.cn, c.sans.length ? `SANs ${c.sans.join(', ')}` : '', c.loadBalancer && `load balancer ${c.loadBalancer}`].filter(Boolean).join(' · '))
      }
    ]),
    connections: facts([
      { label: 'VPNs', items: src.vpns },
      { label: 'Transit Gateways', items: src.transitGateways }
    ]),
    dns: facts([
      { label: 'DNS servers', items: src.dns.servers },
      { label: 'Domains', items: src.dns.domains }
    ]),
    firewall: facts([
      {
        label: 'Inbound rules',
        items: src.firewallRules.map((r) => `${ruleText(r)}${isUdp(r) ? ' (UDP: no Private Space equivalent)' : r.cidrBlock === '0.0.0.0/0' ? ' (open to anywhere)' : ''}`)
      }
    ]),
    reserved: facts([{ label: 'Routed through a VPN or Transit Gateway', items: src.reservedCidrs }])
  }
}

export interface SpaceAssociation {
  organizationId: string
  environmentId: string
}

// Associations (browser HAR): [{id, environmentId, organizationId}]. environmentId is 'all', 'sandbox', 'production'
// or an environment id; organizationId is 'all' (the space's business group and its children) or a business group
// id. 'all' is taken to cover any business group: whether a shared one is a child isn't checked.
export function compareAssociations(
  src: VpcSetupSource,
  assocs: SpaceAssociation[],
  target: { bgNames: Map<string, string>; envNames: Map<string, string> }
): NetworkCheckResult {
  const describe = (a: SpaceAssociation): string => {
    const org = a.organizationId === 'all' ? 'this business group and its children' : (target.bgNames.get(a.organizationId) ?? a.organizationId)
    const env =
      a.environmentId === 'all' ? 'all environments' : a.environmentId === 'sandbox' || a.environmentId === 'production' ? `${a.environmentId} environments` : (target.envNames.get(a.environmentId) ?? a.environmentId)
    return `${org}: ${env}`
  }
  const orgCovers = (a: SpaceAssociation, bgId?: string): boolean => a.organizationId === 'all' || (!!bgId && a.organizationId === bgId)
  const rows: NetworkDiffRow[] = []
  for (const e of src.environments) {
    const kind = envKind(e.production)
    const hit = e.targetBgId ? assocs.find((a) => orgCovers(a, e.targetBgId) && (a.environmentId === 'all' || a.environmentId === kind || a.environmentId === e.targetEnvId)) : undefined
    rows.push({
      field: `Environment ${e.name} (business group ${e.bgName})`,
      expected: `${kind} environments`,
      actual: !e.targetBgId ? `business group ${e.bgName} isn't in the target` : hit ? describe(hit) : 'not associated',
      ok: !!hit
    })
  }
  for (const b of src.sharedBgs) {
    const hit = b.targetBgId ? assocs.find((a) => orgCovers(a, b.targetBgId)) : undefined
    rows.push({
      field: `Shared with ${b.name}`,
      expected: `business group ${b.name}`,
      actual: !b.targetBgId ? `business group ${b.name} isn't in the target` : hit ? describe(hit) : 'not associated',
      ok: !!hit
    })
  }
  if (!rows.length) return { outcome: 'match', message: 'The VPC has no environments or shared business groups to add.', rows }
  if (rows.every((r) => r.ok)) return { outcome: 'match', message: 'It matches.', rows }
  return { outcome: 'diff', message: `Not everything is associated. The space has: ${assocs.map(describe).join('; ') || 'no associations'}.`, rows }
}

// TLS contexts (browser HAR): [{name, type 'default'|'custom', keyStore {cn, san, expirationDate}}]; certificate and
// key are never returned. A source certificate is matched by its CN against a custom context's CN or SANs.
export function compareTls(src: VpcSetupSource, contexts: Record<string, unknown>[]): NetworkCheckResult {
  const custom = contexts.filter((c) => str(c.type).toLowerCase() !== 'default')
  const rows: NetworkDiffRow[] = src.certificates.map((cert) => {
    const want = cert.cn.toLowerCase()
    const hit = custom.find((c) => {
      const ks = obj(c.keyStore)
      return [str(ks.cn), ...list(ks.san)].some((n) => n.toLowerCase() === want)
    })
    const expires = hit ? str(obj(hit.keyStore).expirationDate).slice(0, 10) : ''
    return {
      field: cert.loadBalancer ? `${cert.cn} (load balancer ${cert.loadBalancer})` : cert.cn,
      expected: 'a TLS context with this CN or SAN',
      actual: hit ? `${str(hit.name) || 'TLS context'}${expires ? `, expires ${expires}` : ''}` : 'none',
      ok: !!hit
    }
  })
  if (!rows.length) return { outcome: 'match', message: "The VPC's load balancers have no certificates: nothing to add.", rows }
  if (rows.every((r) => r.ok)) return { outcome: 'match', message: 'It matches.', rows }
  return { outcome: 'diff', message: `Some certificates have no TLS context. The space has: ${custom.map((c) => str(c.name)).filter(Boolean).join(', ') || 'no TLS contexts of its own'}.`, rows }
}

// Connections (browser HAR): VPN connections [{name, vpns:[…]}]; Transit Gateways [{name, …}] (fields not seen yet),
// undefined when the space doesn't let them be read yet (HTTP 403 until its network is provisioned).
export function compareConnections(src: VpcSetupSource, vpns: Record<string, unknown>[], tgws?: Record<string, unknown>[]): NetworkCheckResult {
  const named = (xs: Record<string, unknown>[], n: string): string | undefined =>
    xs.map((x) => str(x.name) || str(obj(x.spec).name)).find((x) => x.toLowerCase() === n.toLowerCase())
  const rows: NetworkDiffRow[] = [
    ...src.vpns.map((n) => {
      const hit = named(vpns, n)
      return { field: `VPN ${n}`, expected: 'a VPN connection with this name', actual: hit ?? 'none', ok: !!hit }
    }),
    ...src.transitGateways.map((n) => {
      const hit = tgws && named(tgws, n)
      return { field: `Transit Gateway ${n}`, expected: 'attached', actual: !tgws ? "can't be read yet" : (hit ?? 'none'), ok: !!hit }
    })
  ]
  if (!rows.length) return { outcome: 'match', message: 'This VPC has no VPNs or Transit Gateways.', rows }
  if (rows.every((r) => r.ok)) return { outcome: 'match', message: "It matches. Each VPN's routes and tunnels are in its own Set up.", rows }
  const vpnOk = rows.filter((r) => r.field.startsWith('VPN ')).every((r) => r.ok)
  if (vpnOk && !tgws) return { outcome: 'not_ready', message: "The space's Transit Gateways can't be read until its network is set up. Check again later.", rows }
  return { outcome: 'diff', message: 'Some connections are missing.', rows }
}

// ---------------------------------------------------------------------------
// VPC steps 6–7: fields of the space itself (step 5, Internal DNS, is a placeholder: a Private Space has no such
// option). The HAR of a new space has firewallRules and managedFirewallRules (both empty) and no reserved ranges, so
// network.reservedCidrs is taken from the create body the old Execute sent; a top-level copy is read as well.
// ---------------------------------------------------------------------------

const arr = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.map(obj) : [])

// A source rule (CH1 rules are all inbound) matches an inbound target rule with the same block, protocol and ports.
export function compareFirewall(src: VpcSetupSource, space: Space): NetworkCheckResult {
  const rules = [...arr(space.firewallRules), ...arr(space.managedFirewallRules)].filter((r) => !str(r.type) || /inbound/i.test(str(r.type)))
  const port = (v: unknown): string => str(v).trim()
  const rows: NetworkDiffRow[] = src.firewallRules.map((r) => {
    if (isUdp(r)) return { field: ruleText(r), expected: 'an inbound rule', actual: 'UDP has no Private Space equivalent', ok: false }
    const hit = rules.find(
      (t) =>
        sameCidr(str(t.cidrBlock), r.cidrBlock) &&
        (str(t.protocol) || 'tcp').toLowerCase() === (r.protocol || 'tcp').toLowerCase() &&
        port(t.fromPort) === r.fromPort &&
        port(t.toPort) === r.toPort
    )
    return { field: ruleText(r), expected: 'an inbound rule', actual: hit ? 'present' : 'none', ok: !!hit }
  })
  if (!rows.length) return { outcome: 'match', message: 'The VPC has no firewall rules: nothing to add.', rows }
  if (rows.every((r) => r.ok)) return { outcome: 'match', message: 'It matches.', rows }
  const has = rules.map((t) => `${str(t.protocol) || 'tcp'} ${port(t.fromPort)}–${port(t.toPort)} from ${str(t.cidrBlock)}`)
  return { outcome: 'diff', message: `Some rules are missing. The space has: ${has.join('; ') || 'no inbound rules'}.`, rows }
}

export function compareReserved(src: VpcSetupSource, space: Space): NetworkCheckResult {
  const reserved = list(obj(space.network).reservedCidrs ?? space.reservedCidrs)
  const rows: NetworkDiffRow[] = src.reservedCidrs.map((c) => {
    const ok = reserved.some((x) => sameCidr(x, c))
    return { field: c, expected: 'reserved', actual: ok ? 'reserved' : 'not reserved', ok }
  })
  if (!rows.length) return { outcome: 'match', message: 'The VPC routes nothing through a VPN or Transit Gateway: nothing to reserve.', rows }
  if (rows.every((r) => r.ok)) return { outcome: 'match', message: 'It matches.', rows }
  return { outcome: 'diff', message: `Some ranges aren't reserved. The space has: ${reserved.join(', ') || 'none reserved'}.`, rows }
}

const SPACE_FIELD_STEPS: Record<string, (src: VpcSetupSource, space: Space) => NetworkCheckResult> = {
  firewall: compareFirewall,
  reserved: compareReserved
}

// One VPC step 2–4, 6 or 7 Check: the space by the name saved in step 1, then only that step's endpoint or fields.
export async function checkVpcStep(
  step: string,
  target: { id: string; name: string },
  spaceName: string,
  src: VpcSetupSource,
  targetNames: () => Promise<{ bgNames: Map<string, string>; envNames: Map<string, string> }>
): Promise<NetworkCheckResult> {
  const hit = await findSpace(target, spaceName)
  if ('missing' in hit) return { ...hit.missing, message: `${hit.missing.message} Do step 1 first.` }
  if (step === 'environments') {
    const rows = extractArray(await authedGet('target', `${hit.base}/associations`))
    return compareAssociations(src, rows.map((r) => ({ organizationId: str(r.organizationId), environmentId: str(r.environmentId) })), await targetNames())
  }
  if (step === 'tls') {
    try {
      return compareTls(src, extractArray(await authedGet('target', `${hit.base}/tlsContexts`)))
    } catch (err) {
      if (httpStatusOf(err) === 404) return { outcome: 'not_ready', message: "The space is still being set up: its TLS contexts can't be read yet. Check again in a few minutes.", rows: [] }
      throw err
    }
  }
  if (step === 'connections') {
    const vpns = extractArray(await authedGet('target', `${hit.base}/connections`))
    let tgws: Record<string, unknown>[] | undefined
    if (src.transitGateways.length) {
      try {
        tgws = extractArray(await authedGet('target', `${hit.base}/transitgateways`))
      } catch (err) {
        if (httpStatusOf(err) !== 403) throw err
      }
    }
    return compareConnections(src, vpns, tgws)
  }
  const compare = SPACE_FIELD_STEPS[step]
  // The list can carry fewer fields than the space itself.
  if (compare) return compare(src, obj(await authedGet('target', hit.base)))
  throw new Error('Unknown Set up step')
}
