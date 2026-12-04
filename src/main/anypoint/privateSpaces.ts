/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { authedGet, authedPatch, authedPost, extractArray } from './httpClient'
import { logInfo } from '../logging/logger'
import type { PrivateSpaceSpec, SpaceEnvironments } from '../../shared/networkTypes'

// Creates a CloudHub 2.0 Private Space in the target from a mapped VPC
// (network/vpcToPrivateSpace.ts). Two calls, as in the Anypoint UI: create the space
// by name, then set its network once. Both are irreversible in practice (the name can't
// be renamed, the network can't be changed), so an existing space of the same name is
// never touched.
//
// Both calls are confirmed against a live org (browser HAR): POST .../privatespaces {name},
// then PATCH .../privatespaces/{id} {network:{region, cidrBlock}} (slow, about 7 s).
// Firewall rules: PATCH .../privatespaces/{id} {managedFirewallRules:[{cidrBlock, protocol,
// fromPort, toPort, type:'inbound'|'outbound'}]} (browser HAR). It REPLACES the whole list, and a
// new space already carries default rules, so the current list is read and the VPC rules are added.
// Internal DNS: PATCH .../privatespaces/{id} {network:{internalDns:{dnsServers, specialDomains}}} (browser HAR).
// Reserved corporate CIDRs go in the same network PATCH as `network.reservedCidrs` (browser HAR):
// {network:{region, cidrBlock, reservedCidrs:["172.16.0.0/12"]}}.
// A failure is reported with the response (logged by httpClient), never retried.

const ENC = encodeURIComponent
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {})

export interface CreatedPrivateSpace {
  id: string
  // True when the target already had a space with this name: nothing was changed.
  existed: boolean
  // Parts of the spec this call doesn't set yet; the operator sets them in the target.
  unapplied: string[]
}

// The list is paged ({content, last, totalPages}); every page is read so a space on a later
// page can't be missed (a missed match would create a duplicate name).
export async function listPrivateSpaces(label: 'source' | 'target', base: string): Promise<Record<string, unknown>[]> {
  const out: Record<string, unknown>[] = []
  for (let page = 0; page < 50; page++) {
    const body = await authedGet(label, `${base}?size=100&page=${page}`)
    out.push(...extractArray(body))
    if (obj(body).last !== false) break
  }
  return out
}

interface ManagedRule { cidrBlock: string; protocol: string; fromPort: number; toPort: number; type: string }
const ruleKey = (r: ManagedRule): string => [r.type, r.cidrBlock, r.protocol, r.fromPort, r.toPort].join('|')

// CloudHub 1.0 VPC firewall rules only admit traffic to workers, so they become inbound rules.
// Returns how many were added; 0 when nothing changed or the current list couldn't be read
// (the PATCH replaces the list, so it is never sent blind).
async function addFirewallRules(base: string, id: string, spec: PrivateSpaceSpec): Promise<number> {
  const current = obj(await authedGet('target', `${base}/${ENC(id)}`)).managedFirewallRules
  if (!Array.isArray(current)) return 0
  const have = new Set((current as ManagedRule[]).map(ruleKey))
  const added: ManagedRule[] = []
  for (const r of spec.firewallRules) {
    const rule: ManagedRule = { cidrBlock: r.cidrBlock, protocol: r.protocol.toLowerCase(), fromPort: Number(r.fromPort), toPort: Number(r.toPort), type: 'inbound' }
    if (!rule.cidrBlock || !Number.isInteger(rule.fromPort) || !Number.isInteger(rule.toPort) || have.has(ruleKey(rule))) continue
    have.add(ruleKey(rule))
    added.push(rule)
  }
  if (!added.length) return 0
  await authedPatch('target', `${base}/${ENC(id)}`, { managedFirewallRules: [...(current as ManagedRule[]), ...added] })
  return added.length
}

// A CloudHub 1.0 dedicated load balancer's allowlist (`ipWhitelist`) becomes inbound rules on 443 of the
// space's managed firewall rules (the space's own ingress is its load balancer). A new space carries default
// inbound 80/443 from 0.0.0.0/0; those are removed only when the allowlist does not itself include 0.0.0.0/0, so a
// restrictive allowlist is not undone by the defaults. Port 80 is then closed too: the DLB's HTTP mode has not been
// read, so HTTP access is for the operator to add. Run before the VPC's own rules are appended. Never sent blind: the
// PATCH replaces the list, so an unreadable current list changes nothing.
const CIDR = /^(\d{1,3}\.){3}\d{1,3}(\/(\d|[12]\d|3[0-2]))?$/
const octetsOk = (c: string): boolean => c.split('/')[0].split('.').every((o) => Number(o) <= 255)
export function planIngressAllowlist(current: ManagedRule[], allowlist: string[]): { rules: ManagedRule[]; added: string[]; removed: number; invalid: string[] } {
  const invalid: string[] = []
  const cidrs: string[] = []
  for (const a of allowlist) {
    const c = a.includes('/') ? a : `${a}/32`
    if (CIDR.test(c) && octetsOk(c)) cidrs.push(c)
    else invalid.push(a)
  }
  const open = cidrs.includes('0.0.0.0/0')
  const isDefault = (r: ManagedRule): boolean => r.type === 'inbound' && r.cidrBlock === '0.0.0.0/0' && r.protocol === 'tcp' && r.fromPort === r.toPort && (r.fromPort === 80 || r.fromPort === 443)
  const kept = cidrs.length && !open ? current.filter((r) => !isDefault(r)) : current
  const have = new Set(kept.map(ruleKey))
  const rules = [...kept]
  const added: string[] = []
  for (const cidrBlock of cidrs) {
    const rule: ManagedRule = { cidrBlock, protocol: 'tcp', fromPort: 443, toPort: 443, type: 'inbound' }
    if (have.has(ruleKey(rule))) continue
    have.add(ruleKey(rule))
    rules.push(rule)
    added.push(cidrBlock)
  }
  return { rules, added, removed: current.length - kept.length, invalid }
}

async function applyIngressAllowlist(base: string, id: string, allowlist: string[]): Promise<{ added: number; removed: number; invalid: string[] }> {
  const current = obj(await authedGet('target', `${base}/${ENC(id)}`)).managedFirewallRules
  if (!Array.isArray(current)) throw new Error('the current firewall rules could not be read')
  const plan = planIngressAllowlist(current as ManagedRule[], allowlist)
  if (plan.added.length || plan.removed) await authedPatch('target', `${base}/${ENC(id)}`, { managedFirewallRules: plan.rules })
  return { added: plan.added.length, removed: plan.removed, invalid: plan.invalid }
}

// Environment associations (browser HAR): GET .../privatespaces/{id}/associations returns a bare array of
// {id, environmentId, organizationId}; POST takes {associations:[{organizationId, environment}]}. The request
// field is `environment`, the response field is `environmentId`. The UI offers only
// environment 'all' | 'sandbox' | 'production' and organization 'all' (this business group and its children)
// or a business group id; a per-environment UUID is not offered by the UI and is NOT sent here.
// A POST REPLACES the whole set (the UI sends no DELETE; the rows went all -> sandbox -> production, one at a
// time), so the wanted set is sent only when the current one differs, and the caller re-reads to verify.
// Not yet confirmed: the organizationId of a specific business group.
export interface SpaceAssociation { organizationId: string; environment: SpaceEnvironments }
const assocKey = (organizationId: string, environment: string): string => `${organizationId}|${environment}`

export async function listAssociations(base: string, spaceId: string): Promise<{ id: string; organizationId: string; environmentId: string }[]> {
  const rows = extractArray(await authedGet('target', `${base}/${ENC(spaceId)}/associations`))
  return rows.map((r) => ({ id: String(r.id ?? ''), organizationId: String(r.organizationId ?? ''), environmentId: String(r.environmentId ?? '') }))
}

// Returns the associations actually present afterwards, so the caller can compare with what it asked for.
export async function setAssociations(base: string, spaceId: string, wanted: SpaceAssociation[]): Promise<{ sent: boolean; present: { organizationId: string; environmentId: string }[] }> {
  const current = await listAssociations(base, spaceId)
  const want = new Set(wanted.map((w) => assocKey(w.organizationId, w.environment)))
  const same = current.length === want.size && current.every((a) => want.has(assocKey(a.organizationId, a.environmentId)))
  if (!same) await authedPost('target', `${base}/${ENC(spaceId)}/associations`, { associations: wanted })
  return { sent: !same, present: same ? current : await listAssociations(base, spaceId) }
}

// TLS contexts of a Private Space (browser HAR): POST .../privatespaces/{id}/tlsContexts with
// {name, tlsConfig:{keyStore:{source:'PEM', certificate, key, certificateFileName, keyFileName}}, ciphers:{17 flags}}
// -> 201. GET returns an array of {id, name, type:'default'|'custom', keyStore:{cn, san, expirationDate}, ciphers};
// the certificate and key are never returned. The built-in context (type 'default') is not copied.
export const DEFAULT_TLS_CIPHERS: Record<string, boolean> = {
  tlsAes256GcmSha384: true, tlsChacha20Poly1305Sha256: true, tlsAes128GcmSha256: true,
  ecdheEcdsaAes256GcmSha384: true, ecdheRsaAes256GcmSha384: true, dheRsaAes256GcmSha384: false,
  ecdheEcdsaChacha20Poly1305: false, ecdheRsaChacha20Poly1305: false, dheRsaChacha20Poly1305: false,
  dheRsaAes256Sha256: false, aes256GcmSha384: false, aes256Sha256: false,
  ecdheEcdsaAes128GcmSha256: true, ecdheRsaAes128GcmSha256: true, dheRsaAes128Sha256: false,
  aes128GcmSha256: true, aes128Sha256: false
}

export async function listCustomTlsContexts(base: string, spaceId: string): Promise<{ id: string; name: string }[]> {
  return extractArray(await authedGet('target', `${base}/${ENC(spaceId)}/tlsContexts`))
    .filter((c) => c.type !== 'default')
    .map((c) => ({ id: String(c.id ?? ''), name: String(c.name ?? '') }))
}

// An existing custom context of the same name is left alone (existed: true). The PEM text is passed straight
// to the request body and is not logged by this module.
export async function createTlsContext(args: {
  orgId: string
  spaceId: string
  name: string
  certPem: string
  keyPem: string
  certFileName: string
  keyFileName: string
}): Promise<{ id: string; existed: boolean }> {
  const base = `/runtimefabric/api/organizations/${ENC(args.orgId)}/privatespaces`
  const found = (await listCustomTlsContexts(base, args.spaceId)).find((c) => c.name.toLowerCase() === args.name.toLowerCase())
  if (found) return { id: found.id, existed: true }
  const created = obj(
    await authedPost('target', `${base}/${ENC(args.spaceId)}/tlsContexts`, {
      name: args.name,
      tlsConfig: { keyStore: { source: 'PEM', certificate: args.certPem, key: args.keyPem, certificateFileName: args.certFileName, keyFileName: args.keyFileName } },
      ciphers: DEFAULT_TLS_CIPHERS
    }, { logBody: false }) // the body holds the private key: never log it
  )
  // The create response body wasn't captured; fall back to the list for the id.
  const id = typeof created.id === 'string' ? created.id : (await listCustomTlsContexts(base, args.spaceId)).find((c) => c.name === args.name)?.id
  if (!id) throw new Error(`TLS context ${args.name} was sent but the target did not list it afterwards`)
  return { id, existed: false }
}

// VPN connections of a Private Space (browser HAR): POST .../privatespaces/{id}/connections with
// {name, vpns:[{localAsn, remoteIpAddress, staticRoutes:[cidr], vpnTunnels:[{psk, ptpCidr, startupAction}, {...}]}]}.
// Empty psk and ptpCidr leave the target to generate the tunnel keys and inside CIDRs, so the remote device must be
// reconfigured afterwards. The list response wasn't captured: an existing connection of the same name is looked for
// in the GET, and an unreadable list is treated as "none found". The pre-shared keys are never sent or logged.
export interface VpnSpec { name: string; localAsn: string; remoteIpAddress: string; staticRoutes: string[] }

export function vpnConnectionBody(v: VpnSpec): Record<string, unknown> {
  const tunnel = { psk: '', ptpCidr: '', startupAction: 'start' }
  return { name: v.name, vpns: [{ localAsn: v.localAsn, remoteIpAddress: v.remoteIpAddress, staticRoutes: v.staticRoutes, vpnTunnels: [{ ...tunnel }, { ...tunnel }] }] }
}

export async function createVpnConnection(args: { orgId: string; spaceId: string; vpn: VpnSpec }): Promise<{ id: string; existed: boolean }> {
  const { orgId, spaceId, vpn } = args
  const url = `/runtimefabric/api/organizations/${ENC(orgId)}/privatespaces/${ENC(spaceId)}/connections`
  const listed = await authedGet('target', url).then(extractArray).catch(() => [])
  const found = listed.find((c) => String(c.name ?? '').toLowerCase() === vpn.name.toLowerCase())
  if (found) return { id: String(found.id ?? vpn.name), existed: true }
  const created = obj(await authedPost('target', url, vpnConnectionBody(vpn)))
  return { id: typeof created.id === 'string' ? created.id : vpn.name, existed: false }
}

export async function createPrivateSpace(args: { orgId: string; spec: PrivateSpaceSpec; environments?: SpaceEnvironments; ingressAllowlist?: string[]; shareWith?: string[] }): Promise<CreatedPrivateSpace> {
  const { orgId, spec, environments, ingressAllowlist, shareWith = [] } = args
  const base = `/runtimefabric/api/organizations/${ENC(orgId)}/privatespaces`

  const existing = (await listPrivateSpaces('target', base)).find((s) => String(s.name ?? '').toLowerCase() === spec.name.toLowerCase())
  if (existing?.id) {
    logInfo(`Private Space ${spec.name} is already in the target (${String(existing.id)}); left as it is`, 'target')
    return { id: String(existing.id), existed: true, unapplied: [] }
  }

  const created = obj(await authedPost('target', base, { name: spec.name }))
  const id = typeof created.id === 'string' ? created.id : undefined
  if (!id) throw new Error(`The target did not return an id for the new Private Space ${spec.name}`)

  try {
    await authedPatch('target', `${base}/${ENC(id)}`, {
      network: { region: spec.region, cidrBlock: spec.cidrBlock, ...(spec.reservedCidrs.length && { reservedCidrs: spec.reservedCidrs }) }
    })
  } catch (err) {
    throw Object.assign(
      new Error(
        `Private Space ${spec.name} (${id}) was created, but setting its network failed: ${(err as Error).message}. ` +
          'Set the network in the target (Runtime Manager → Private Spaces) or delete the space and run again.'
      ),
      { targetObjectId: id }
    )
  }
  let allowlistNote: string | undefined
  if (ingressAllowlist?.length) {
    try {
      const r = await applyIngressAllowlist(base, id, ingressAllowlist)
      if (r.invalid.length) allowlistNote = `load balancer allowlist entries that are not valid CIDRs (${r.invalid.join(', ')})`
      if (r.removed) allowlistNote = `${allowlistNote ? allowlistNote + '; ' : ''}the default open HTTP/HTTPS inbound rules were removed because the load balancer allowlist is restrictive: add port 80 rules if the load balancer served HTTP`
    } catch (err) {
      allowlistNote = `the load balancer allowlist (${(err as Error).message})`
    }
  }
  let firewallApplied = 0
  let firewallError: string | undefined
  if (spec.firewallRules.length) {
    try {
      firewallApplied = await addFirewallRules(base, id, spec)
    } catch (err) {
      firewallError = (err as Error).message
    }
  }
  let dnsError: string | undefined
  const hasDns = spec.internalDns.servers.length > 0 || spec.internalDns.domains.length > 0
  if (hasDns) {
    try {
      await authedPatch('target', `${base}/${ENC(id)}`, {
        network: { internalDns: { dnsServers: spec.internalDns.servers, specialDomains: spec.internalDns.domains } }
      })
    } catch (err) {
      dnsError = (err as Error).message
    }
  }
  // Which environments may deploy into the space: the operator's choice for the wave, applied once.
  let assocError: string | undefined
  let assocExtra: string[] = []
  if (environments) {
    try {
      // The set is replaced as a whole: the "all business groups" row, plus one row per business group the VPC was shared with.
      const wanted: SpaceAssociation[] = [{ organizationId: 'all', environment: environments }, ...[...new Set(shareWith)].map((o) => ({ organizationId: o, environment: environments }))]
      const { present } = await setAssociations(base, id, wanted)
      const has = (w: SpaceAssociation): boolean => present.some((a) => a.organizationId === w.organizationId && a.environmentId === w.environment)
      const missing = wanted.filter((w) => !has(w))
      if (missing.length) assocError = `the target did not list ${missing.map((m) => (m.organizationId === 'all' ? 'the environment association' : `the share with business group ${m.organizationId}`)).join(' or ')} afterwards`
      assocExtra = present.filter((a) => !wanted.some((w) => w.organizationId === a.organizationId && w.environment === a.environmentId)).map((a) => `${a.environmentId}/${a.organizationId}`)
    } catch (err) {
      assocError = (err as Error).message
    }
  }
  // A new, unused space can carry an archivalTargetDate (a lifecycle rule seen on the target).
  const archival = (await listPrivateSpaces('target', base).catch(() => [])).find((s) => s.id === id)?.archivalTargetDate
  const unapplied = [
    ...(typeof archival === 'string' ? [`its archival date ${archival} (deploy an app to it before then)`] : []),
    ...(assocError ? [`its environment association "${environments}" (${assocError})`] : []),
    ...(assocExtra.length ? [`other environment associations still on the space (${assocExtra.join(', ')}); the target did not replace them`] : []),
    ...(allowlistNote ? [allowlistNote] : []),
    ...(dnsError ? [`internal DNS (${dnsError})`] : []),
    ...(firewallError ? [`its ${spec.firewallRules.length} firewall rule(s) (${firewallError})`] : []),
    ...(!firewallError && spec.firewallRules.length && !firewallApplied ? ['firewall rules (none added: already present, invalid, or the current list could not be read)'] : [])
  ]
  return { id, existed: false, unapplied }
}
