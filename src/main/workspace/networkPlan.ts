/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { createHash } from 'crypto'
import { bgMap } from '../catalog/structure'
import { getCatalogObjectsById } from '../db/repositories/catalog'
import { NETWORK_MODULE } from '../network/networkSync'
import { selectedForPlan, type AssetContext } from '../db/repositories/assets'
import { getPlanOptions } from '../db/repositories/planOptions'
import { NETWORK_CATEGORIES, type NetworkLevel, type NetworkPlanOptions, type PrivateSpaceSpec, type SpaceEnvironments } from '../../shared/networkTypes'
import type { PlanAction, PlanItem } from '../../shared/workspaceTypes'
import type { BuiltPlan } from './accessManagementPlan'

// Network Configurations Plan (NETWORK_MIGRATION_PLAN.md phase 2), from the catalog
// only. Every selected object becomes one step, in category order. No create calls
// exist for the target yet beyond the Private Space (with its CIDR, firewall rules and internal
// DNS), so every other step is a 'manual' step whose reason is the checklist line for its level,
// and Execute records them as follow-ups (workspace/networkExecute.ts). An object whose business group isn't in the target
// yet is blocked (→ Access Management).

const sha = (v: unknown): string => createHash('sha256').update(JSON.stringify(v)).digest('hex')
// Not planned: nothing here can be created by this tool (Transit Gateway needs an AWS connection, the TLS certificate
// content is never read), so the Discover page shows them without a checkbox and they are left out of the plan.
const UNPLANNED = new Set(['tls_and_certificates', 'network_transit_gateway'])
const ORDER = NETWORK_CATEGORIES.map((c) => c.key).filter((k) => !UNPLANNED.has(k))

// Catalog object ids are `<business group id>/<object id>` (network/networkSync.ts), a VPC's own objects are
// `<bg>/vpc:<id>/…`, and a load balancer's rules and certificates are `<bg>/dlb:<id>/…`.
const vpcStepId = (objectId: string): string => objectId.split('/').slice(0, 2).join('/')
const vpcStepIdFor = (objectId: string, vpcId: string): string => `${objectId.split('/')[0]}/vpc:${vpcId}`

const LEVEL_TEXT: Record<NetworkLevel, string> = {
  1: 'Create in the target to match the source (the tool does not create it yet)',
  2: 'Recreate in the target, then confirm it works (tunnel up, session established, handshake)',
  3: 'Manual: needs a network-team decision; nothing can be copied'
}

// The checklist line for a VPC's Private Space: what to create, and what to check first.
function spaceText(s: PrivateSpaceSpec): string {
  const dns = s.internalDns.servers.length ? `; internal DNS ${s.internalDns.servers.join(', ')}` : ''
  const reserved = s.reservedCidrs.length ? `; reserved corporate CIDRs ${s.reservedCidrs.join(', ')} (set with the network)` : ''
  const check = s.issues.filter((i) => i.level === 'warning').map((i) => i.text)
  return (
    `Create Private Space "${s.name}" in the target: region ${s.region ?? '?'}, CIDR ${s.cidrBlock ?? '?'}` +
    `${reserved}${dns}; ${s.firewallRules.length} firewall rule(s). The name and network can't be changed after creation.` +
    `${check.length ? ` Check first: ${check.join('; ')}.` : ''}`
  )
}

// What to evaluate for a VPC's other settings, from the VPC upgrade page: the upgrade tool
// carries firewall rules, VPN and Transit Gateway over, but this tool creates only the space,
// so each is a separate check against the target. Egress has no source object: CloudHub 1.0
// has no outbound rules, so the space's egress is checked, not copied.
function evaluation(category: string, name: string, s: Record<string, unknown> | undefined): string | undefined {
  const v = (k: string): string => (s?.[k] == null ? '?' : String(s[k]))
  switch (category) {
    case 'firewall_rules': {
      const open = v('cidrBlock') === '0.0.0.0/0'
      return `Ingress: add "${name}" to the Private Space's firewall rules.${open ? ' It is open to the internet (0.0.0.0/0): confirm that is intended.' : ''} Then check the space's egress rules: CloudHub 1.0 has none to copy.`
    }
    case 'dns_configuration':
      return `DNS: set servers ${v('servers')} and special domains ${v('specialDomains')} in the Private Space's network settings, then test name resolution; the servers are usually reachable only once the VPN or Transit Gateway is up.`
    case 'network_routing':
      return `Route ${name}: recreate it once the VPN or Transit Gateway it goes through exists in the target; reserve ${v('cidrBlock')} so the space's CIDR doesn't overlap.`
    case 'network_vpn':
      return `VPN: create a VPN to ${v('remoteIpAddress')} (local ASN ${v('localAsn')}, remote networks ${v('remoteNetworks')}) on the new space. The target generates new tunnel keys, so the remote side must be reconfigured; then confirm both tunnels are up (source: ${v('tunnelStatus')}).`
    case 'network_static_ips':
      return `Addresses ${v('addresses')} (${v('kind')}): ask every party that allowlists them to add the new Private Space ${v('kind') === 'load balancer' ? 'ingress' : 'egress NAT'} addresses before cutover, and remove these after decommissioning. The new addresses are known once the space is ready.`
    default:
      return undefined
  }
}

function stepFor(
  category: string,
  objectId: string,
  name: string,
  summary: Record<string, unknown> | undefined,
  targetBlocked: string | undefined,
  space?: PrivateSpaceSpec,
  targetBgId?: string,
  environments?: SpaceEnvironments
): Omit<PlanItem, 'seq' | 'parentSeq'> {
  const level = (Number(summary?.level) || 2) as NetworkLevel
  const notes = typeof summary?.notes === 'string' && summary.notes ? ` ${summary.notes}.` : ''
  const errors = space?.issues.filter((i) => i.level === 'error').map((i) => i.text) ?? []
  const blocked = targetBlocked ?? (errors.length ? `Can't be created as a Private Space: ${errors.join('; ')}.` : undefined)
  // A VPC's Private Space is the one step Execute creates; the rest are checklists.
  // The CIDR is set on the space by the VPC step itself, so it needs no step of its own.
  const action: PlanAction = blocked ? 'blocked' : space ? 'create' : category === 'network_addressing' ? 'skip' : 'manual'
  return {
    category,
    sourceObjectId: objectId,
    name,
    action,
    reason: blocked ?? (category === 'network_addressing' ? `Set with the Private Space: the network (region and CIDR ${name}) is applied when the space is created.` : space ? spaceText(space) : evaluation(category, name, summary) ?? `${LEVEL_TEXT[level]}.${notes}`),
    blockers: [],
    params: { level, ...(typeof summary?.vpc === 'string' && { vpc: summary.vpc }), ...(space && { privateSpace: space, targetBgId, ...(environments && { environments }) }) }
  }
}

const bgIdOf = (v: unknown): string | undefined => {
  const id = v && typeof v === 'object' ? (v as { targetBgId?: unknown }).targetBgId : undefined
  return typeof id === 'string' && id ? id : undefined
}

// Saved under its own key so it can't be mistaken for a VPC id.
export const ENVIRONMENTS_KEY = '__environments'
const ENVIRONMENT_CHOICES: SpaceEnvironments[] = ['all', 'sandbox', 'production']

export function readNetworkOptions(saved: Map<string, unknown>): NetworkPlanOptions {
  const spaces: NetworkPlanOptions['spaces'] = {}
  for (const [key, v] of saved) if (key !== '' && key !== ENVIRONMENTS_KEY && bgIdOf(v)) spaces[key] = { targetBgId: bgIdOf(v) }
  const env = (saved.get(ENVIRONMENTS_KEY) as { environments?: unknown } | undefined)?.environments
  const environments = ENVIRONMENT_CHOICES.find((e) => e === env)
  return { defaultBgId: bgIdOf(saved.get('')), ...(environments && { environments }), spaces }
}

export async function buildNetworkPlan(ctx: AssetContext): Promise<BuiltPlan> {
  const { rows: all, outsideScope } = await selectedForPlan(ctx)
  const rows = all.filter((r) => ORDER.includes(r.category))
  const [catalog, bgs, saved] = await Promise.all([
    getCatalogObjectsById({ orgRole: 'source', orgId: ctx.rootId, module: NETWORK_MODULE }, rows.map((r) => r.objectId)),
    bgMap(),
    getPlanOptions(ctx.waveId, NETWORK_MODULE)
  ])
  const options = readNetworkOptions(saved)
  const sorted = [...rows].sort((a, b) => ORDER.indexOf(a.category) - ORDER.indexOf(b.category) || a.name.localeCompare(b.name))
  const items: PlanItem[] = sorted.map((r, n) => {
    const summary = (catalog.get(r.objectId)?.summary ?? undefined) as Record<string, unknown> | undefined
    // A VPC's chosen business group (its own, else the wave default) replaces the mapped one.
    const chosen = r.category === 'network_isolation' ? options.spaces[r.objectId]?.targetBgId ?? options.defaultBgId : undefined
    const targetBgId = chosen ?? bgs.targetFor.get(r.bgId)?.id
    const blocked = !targetBgId
      ? "The business group isn't in the target yet. Migrate it in Access Management first, or pick a target business group for the space."
      : r.category === 'network_isolation' && !options.environments
        ? 'Choose which environments can deploy to the Private Spaces (All, Sandbox or Production) in the Plan options, then re-plan.'
        : undefined
    const space = r.category === 'network_isolation' ? ((catalog.get(r.objectId)?.payload as { privateSpace?: PrivateSpaceSpec } | undefined)?.privateSpace) : undefined
    return { seq: n + 1, parentSeq: null, ...stepFor(r.category, r.objectId, r.name, summary, blocked, space, targetBgId, options.environments) }
  })
  // Firewall rules and internal DNS are applied by the VPC's own create step (anypoint/privateSpaces.ts),
  // so while that step will run they need no step of their own; a failure is a follow-up on the space.
  const creating = new Set(items.filter((i) => i.action === 'create').map((i) => i.sourceObjectId))
  for (const i of items) {
    const vpc = vpcStepId(i.sourceObjectId)
    if ((i.category === 'firewall_rules' || i.category === 'dns_configuration') && i.action === 'manual' && creating.has(vpc)) {
      i.action = 'skip'
      i.reason = `Set with the Private Space: ${i.category === 'firewall_rules' ? 'added to its firewall rules' : 'applied to its internal DNS settings'} when the space is created.`
    }
  }
  // The environments option is applied by the space's create step, so a VPC's environment association needs no step of
  // its own; a business group share can't be set yet (the group's organizationId in the associations API isn't confirmed).
  for (const i of items) {
    const vpc = vpcStepId(i.sourceObjectId)
    if (i.category !== 'network_environment_associations' || i.action !== 'manual' || !creating.has(vpc)) continue
    if (i.sourceObjectId.includes('/assoc:')) {
      i.action = 'skip'
      i.reason = `Set with the Private Space: the environments option (${options.environments}) decides which environments can deploy to it, replacing this per-environment association.`
    } else {
      // The source's shared business group, by its target counterpart; the space create step shares it.
      const sharedWith = i.sourceObjectId.split('/shared:')[1]
      const targetBg = sharedWith ? bgs.targetFor.get(sharedWith)?.id : undefined
      const spaceStep = items.find((p) => p.category === 'network_isolation' && p.sourceObjectId === vpc)
      if (targetBg && spaceStep) {
        i.action = 'skip'
        i.reason = `Set with the Private Space: it is shared with the target business group ${targetBg} (the counterpart of ${sharedWith}) when the space is created.`
        spaceStep.params = { ...spaceStep.params, shareWith: [...new Set([...((spaceStep.params.shareWith as string[] | undefined) ?? []), targetBg])] }
      } else {
        i.reason = `Share the new Private Space with business group ${sharedWith ?? '?'}: it isn't in the target yet. Migrate it in Access Management, then re-plan.`
      }
    }
  }
  // A dedicated load balancer's ingress is the space's own; its allowlist is applied with the space (below). Its
  // path rules and the DNS cutover are not copied, so only the load balancer itself is covered here.
  for (const i of items) {
    if (i.category !== 'load_balancer_ingress' || i.action !== 'manual' || i.sourceObjectId.split('/').length > 2) continue
    const payload = catalog.get(i.sourceObjectId)?.payload as { vpcId?: string } | undefined
    if (!payload?.vpcId || !creating.has(vpcStepIdFor(i.sourceObjectId, payload.vpcId))) continue
    // Stays a manual follow-up (never 'skip'/migrated): creating the space doesn't finish this. Clients must allowlist the
    // new CloudHub 2.0 ingress addresses before cutover, and the DNS cutover is done by hand.
    i.reason = 'After the Private Space is created this is not marked migrated: the space is created with its own ingress, and this load balancer\'s allowlist is copied to the space\'s inbound firewall rules, but every client that allowlists the old load balancer address must first allowlist the new CloudHub 2.0 ingress IPs (known once the space is ready). Then do the DNS cutover. Do not close this until clients have confirmed.'
  }
  // A VPN is created on the new space from its source settings; the target generates new tunnel keys, so the remote
  // side is always a follow-up. Without the remote address or ASN it stays a manual checklist step.
  for (const i of items) {
    if (i.category !== 'network_vpn' || i.action !== 'manual') continue
    const payload = catalog.get(i.sourceObjectId)?.payload as { vpcId?: string; vpn?: { localAsn: string; remoteIpAddress: string; staticRoutes: string[] } } | undefined
    const vpcItem = payload?.vpcId ? vpcStepIdFor(i.sourceObjectId, payload.vpcId) : undefined
    if (!vpcItem || !payload?.vpn || !creating.has(vpcItem)) continue
    i.action = 'create'
    i.params = { ...i.params, vpcObjectId: vpcItem, vpn: payload.vpn }
    i.reason = `Create VPN "${i.name}" on the new Private Space: remote ${payload.vpn.remoteIpAddress}, local ASN ${payload.vpn.localAsn}, routes ${payload.vpn.staticRoutes.join(', ') || 'none'}. The target generates new tunnel keys, so the remote device must be reconfigured; the space's network may need up to 30 minutes to be ready first.`
  }
  // When the space's own step can't run (blocked), the steps that ride on it can't either, but they are not manual work:
  // say what the tool will do to them once the space exists, and what it is waiting on.
  for (const i of items) {
    if (i.action !== 'manual') continue
    const s = (catalog.get(i.sourceObjectId)?.summary ?? {}) as Record<string, unknown>
    const payload = catalog.get(i.sourceObjectId)?.payload as { vpcId?: string; vpn?: unknown } | undefined
    const vpcId = vpcStepId(i.sourceObjectId)
    const parent = items.find((p) => p.category === 'network_isolation' && p.sourceObjectId === vpcId)
    if (!parent || parent.action !== 'blocked') continue
    const v = (k: string): string => (s[k] == null ? '?' : String(s[k]))
    let how: string | undefined
    if (i.category === 'firewall_rules') how = `add the rule "${i.name}" to the space's managed firewall rules (the existing rules are kept)`
    else if (i.category === 'dns_configuration') how = `set the internal DNS servers ${v('servers')} and special domains ${v('specialDomains')} on the space's network`
    else if (i.category === 'network_environment_associations' && i.sourceObjectId.includes('/assoc:')) how = 'associate the environments you chose in the Plan options with the space'
    else if (i.category === 'network_vpn' && payload?.vpn) how = `create the VPN connection to ${v('remoteIpAddress')} (local ASN ${v('localAsn')}) on the space; the target generates new tunnel keys, so the remote device is reconfigured afterwards`
        if (!how) continue
    i.action = 'blocked'
    i.reason = `Waits for Private Space step #${parent.seq} ("${parent.name}"): ${parent.reason} Once the space exists the tool will ${how}.`
  }
  // A load balancer's allowlist is applied by its VPC's create step (hidden second stage after the space exists).
  for (const r of sorted) {
    if (r.category !== 'load_balancer_ingress' || r.objectId.split('/').length > 2) continue
    const payload = catalog.get(r.objectId)?.payload as { vpcId?: string; ingress?: { allowlist?: string[] } } | undefined
    const list = payload?.ingress?.allowlist
    const vpcKey = payload?.vpcId ? vpcStepIdFor(r.objectId, payload.vpcId) : undefined
    const vpcItem = vpcKey ? items.find((i) => i.category === 'network_isolation' && i.sourceObjectId === vpcKey) : undefined
    if (!list?.length || !vpcItem || vpcItem.action !== 'create') continue
    const merged = [...new Set([...((vpcItem.params.ingressAllowlist as string[] | undefined) ?? []), ...list])]
    vpcItem.params = { ...vpcItem.params, ingressAllowlist: merged }
    vpcItem.reason = `${vpcItem.reason} The load balancer allowlist (${merged.join(', ')}) is added as inbound HTTPS rules on the space.`
  }
  const signature = sha({
    scope: ctx.scope.map((e) => `${e.bgId}/${e.envId ?? ''}`).sort(),
    selected: rows.map((r) => `${r.category}:${r.objectId}`).sort()
  })
  const version = sha(items.map((i) => [i.sourceObjectId, i.action, i.reason, i.params]))
  return { items, signature, version, outsideScope }
}
