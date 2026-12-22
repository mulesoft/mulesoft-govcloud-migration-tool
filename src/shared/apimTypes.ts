/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

// API Manager types shared by the main process's sync, plan and execute
// (API_MANAGER_PLAN.md). Policy config values stay in main, only their keys
// are listed; client secrets are dropped in main.

export interface ApimContract {
  id: string
  applicationId: string
  applicationName?: string
  tierId?: string
  tierName?: string
  // APPROVED | PENDING | REVOKED | REJECTED
  status: string
}

export interface ApimClientApp {
  id: string
  name: string
  description?: string
  url?: string
  // Not a secret; the report maps source → target client ids (D1).
  clientId?: string
  redirectUris: string[]
  grantTypes: string[]
  // Client provider name (D2); undefined when the detail read failed.
  providerName?: string
  owners: { username?: string; email?: string }[]
}

// ---- Plan / Execute (AP-2 … AP-5) -------------------------------------------

// What the user ticked in Discover. Contracts follow their instance / group
// instance when the client app is ticked too; policies and tiers follow their
// instance.
export interface ApimSelectionRefs {
  instances: { orgId: string; envId: string; id: string }[]
  automatedPolicies: { orgId: string; envId: string; id: string }[]
  groupInstances: { orgId: string; envId: string; id: string }[]
  clientAppIds: string[]
  // target "orgId/envId" → CH2 target id for proxy deploys, or 'none' (config only).
  proxyTargets: Record<string, string>
  // Source "orgId/envId/id" → the instance goes to Omni Gateway if it's a proxy;
  // basePath is the user's, else the default (defaultOmniBasePath).
  omni?: Record<string, { basePath?: string }>
  // Target "orgId/envId" → the Omni Gateway its Omni instances are linked to (not deployed).
  omniGateways?: Record<string, ApimOmniGatewayPick>
}

// ---- Target gateway (OMNI_GATEWAY_APIM_PLAN.md A1–A3) ------------------------

// Where a migrated API proxy goes. Only proxies can move to Omni Gateway: an
// API whose Mule app is the API (basic endpoint) stays on Mule Gateway.
export type ApimGateway = 'mule' | 'omni'

export interface ApimInstanceGatewayOptions {
  gateway?: ApimGateway
  basePath?: string
}

// An Omni Gateway picked for a target environment: its gateway target id and name.
export interface ApimOmniGatewayPick {
  id: string
  name: string
}

// Saved per wave: `gateway` is the wave default for proxies (Mule Gateway when
// nothing is saved); `instances` the per-instance choices, by plan key ("inst:bgId/envId/id");
// `omniGateways` the Omni Gateway per target "orgId/envId" (saved as "gw:orgId/envId").
// No Omni Gateway picked = the instance is created config only.
export interface ApimPlanOptions {
  gateway: ApimGateway
  instances: Record<string, ApimInstanceGatewayOptions>
  omniGateways: Record<string, ApimOmniGatewayPick>
}

// One Omni Gateway in a target environment, as API Manager lists it (gateway-targets).
export interface ApimOmniGateway extends ApimOmniGatewayPick {
  status?: string
  ready: boolean
  version?: string
  // managed | self-managed
  kind?: string
  // private-space | runtime-fabric | …, and its name
  targetType?: string
  deploymentTarget?: string
  apiLimits?: number
}

// A target environment that has API instances set to Omni Gateway, with the
// gateways to pick from (`error` when they couldn't be read).
export interface ApimOmniGatewayEnv {
  key: string
  orgName: string
  envName: string
  gateways: ApimOmniGateway[]
  error?: string
}

// An instance step's gateway: `basePath` is the Omni base path it would get
// (also shown while it's on Mule Gateway, as the default to start from);
// `omniGateway` the name of the Omni Gateway it's linked to.
export interface ApimInstanceGateway {
  proxy: boolean
  gateway: ApimGateway
  basePath?: string
  omniGateway?: string
}

const BASE_PATH = /^\/(?:[A-Za-z0-9._~-]+\/)+$/

// "/orders/v1/" form (leading and trailing slash, at least one segment), or
// null when it can't be a base path (also a "." or ".." segment).
export function normaliseBasePath(v: string): string | null {
  const s = `/${v.trim().replace(/^\/+|\/+$/g, '')}/`.replace(/\/{2,}/g, '/')
  return s.length <= 200 && BASE_PATH.test(s) && !/\/\.{1,2}\//.test(s) ? s : null
}

// The source proxy URI's path, else "/<assetId>/".
export function defaultOmniBasePath(proxyUri: string | undefined, assetId: string): string {
  let path = ''
  try {
    path = proxyUri ? new URL(proxyUri).pathname : ''
  } catch {
    path = ''
  }
  return normaliseBasePath(path) ?? normaliseBasePath(assetId) ?? '/api/'
}

export type ApimItemKind =
  | 'automated_policy'
  | 'instance'
  | 'tier'
  | 'policy'
  | 'api_group'
  | 'group_tier'
  | 'client_app'
  | 'contract'

export interface ApimPlanItem {
  key: string
  kind: ApimItemKind
  label: string
  // "Business group / environment" (source side) for reading.
  where: string
  targetOrgName?: string
  // update: an Omni instance already in the target gets linked to its Omni Gateway.
  action: 'create' | 'update' | 'skip' | 'blocked' | 'manual'
  reason?: string
  // Keys of items that must succeed first.
  dependsOn: string[]
  // API groups: the source "bgId/envId" of each group instance (the key has no env).
  envs?: string[]
  // Instances: the target gateway.
  gateway?: ApimInstanceGateway
}

// A follow-up's kind is stored by name. Earlier versions stored the
// API_MANAGER_PLAN.md decision code (D1…D11) instead; dbApi renames those rows
// at startup. A follow-up's id still hashes the old code (followUpHashReason),
// so a re-plan matches the follow-ups the wave already has.
export const APIM_LEGACY_REASON_CODES = {
  new_client_credentials: 'D1',
  client_provider: 'D2',
  proxy_to_deploy: 'D4',
  settings_not_copied: 'D5',
  client_app_owners: 'D7',
  mule3_api: 'D11'
} as const

export type ApimFollowUpReason = keyof typeof APIM_LEGACY_REASON_CODES | 'omni_to_deploy' | 'omni_policy' | 'other'

export const followUpHashReason = (reason: ApimFollowUpReason): string =>
  (APIM_LEGACY_REASON_CODES as Record<string, string>)[reason] ?? reason

// One row of the manual follow-up report (API_MANAGER_PLAN.md, D2/D5/D7/D11).
export interface ApimManualRow {
  object: string
  where: string
  reason: ApimFollowUpReason
  detail: string
  todo: string
  // A reminder for an object already in the target: raised only if the wave
  // never had it, so a resolved one stays resolved (Q3).
  onlyIfNew?: boolean
}

export interface ApimProxyEnv {
  // target "orgId/envId"
  key: string
  orgName: string
  envName: string
  instances: string[]
  targets: { id: string; name: string; detail?: string }[]
}

export interface ApimPlanResult {
  items: ApimPlanItem[]
  manual: ApimManualRow[]
  unmapped: string[]
  proxyEnvs: ApimProxyEnv[]
}

export interface ApimExecuteResult {
  status: 'created' | 'updated' | 'skipped' | 'manual'
  detail: string
  // Rows added while running (new client ids, label clashes, contract state…).
  manual: ApimManualRow[]
}

// Workspace catalog (W-6a): env-unit categories and the org-level client apps
// unit. Distinct from the D3 instance map's 'api_instances' category, since
// mapping rows are unique per category without the module.
export const APIM_ENV_CATEGORIES = ['instances', 'automated_policies', 'group_instances']
export const APIM_APPS_UNIT = 'client_apps'
export const APIM_WORKSPACE_CATEGORIES = [...APIM_ENV_CATEGORIES, 'client_apps']
