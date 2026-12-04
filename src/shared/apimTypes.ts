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
  action: 'create' | 'skip' | 'blocked' | 'manual'
  reason?: string
  // Keys of items that must succeed first.
  dependsOn: string[]
  // API groups: the source "bgId/envId" of each group instance (the key has no env).
  envs?: string[]
}

// One row of the manual follow-up report (API_MANAGER_PLAN.md, D2/D5/D7/D11).
export interface ApimManualRow {
  object: string
  where: string
  reason: 'D1' | 'D2' | 'D4' | 'D5' | 'D7' | 'D11' | 'other'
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
  status: 'created' | 'skipped' | 'manual'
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
