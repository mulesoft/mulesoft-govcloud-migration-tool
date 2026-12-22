/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { USER_MATCH_STATUS_TEXT, type UserMatchStatus } from '../../../shared/workspaceTypes'
import type { AssetStatus, RunItemStatus, ScopeStructure, WaveScopeEntry, WorkspaceModule } from '../../../shared/workspaceTypes'
import { EXCHANGE_ASSET_TYPES } from '../../../shared/exchangeTypes'
import { NETWORK_CATEGORIES, NETWORK_PLATFORM_LABELS } from '../../../shared/networkTypes'

// Workspace navigation state (MIGRATION_WORKSPACE_PLAN.md §3). Which tab and
// stage were open is a per-machine view preference, so it lives in
// localStorage; waves, scope and (from W-4) stage data live in the DB.

// 'cicd': the CI/CD Setup guide, a tab of its own but not a module (no waves, sync or plan).
export type WorkspaceTab = 'overview' | WorkspaceModule | 'cicd'
export type Stage = 'discover' | 'plan' | 'execute' | 'report'
// Each CI/CD Setup stage is a guide chapter, by its id.
export type CicdStage = 'cicd-setup' | 'cicd-vault' | 'cicd-migration-cac' | 'cicd-pipelines'

// A business group as "name:id" (just the id when the name isn't known), so the group can be told apart by either.
export const bgLabel = (name: string | null | undefined, id: string): string => (name && name !== id ? `${name}:${id}` : id)

// Network categories the tool can't create: no checkbox in Discover and left out of the plan.
export const NETWORK_UNSELECTABLE = ['tls_and_certificates', 'network_transit_gateway']
export const TRANSIT_GATEWAY_NOTE = 'This requires a connection to the AWS instance and will need to be created manually.'

export const TABS: { key: WorkspaceTab; label: string }[] = [
  { key: 'overview', label: 'Overview' },
  { key: 'access_management', label: 'Access Management' },
  { key: 'network_configurations', label: 'Network Configurations' },
  { key: 'exchange', label: 'Exchange' },
  { key: 'api_manager', label: 'API Manager' },
  { key: 'anypoint_mq', label: 'Anypoint MQ' },
  { key: 'runtime_manager', label: 'Runtime Manager' },
  { key: 'cicd', label: 'CI/CD Setup' }
]

export const STAGES: { key: Stage; label: string }[] = [
  { key: 'discover', label: 'Discover' },
  { key: 'plan', label: 'Plan' },
  { key: 'execute', label: 'Execute' },
  { key: 'report', label: 'Report' }
]

export const CICD_STAGES: { key: CicdStage; label: string; line: string }[] = [
  { key: 'cicd-setup', label: 'Setup', line: 'Pieces, prerequisites, order' },
  { key: 'cicd-vault', label: 'Vault', line: 'Secrets and logins' },
  { key: 'cicd-migration-cac', label: 'migration-cac', line: 'The config repo' },
  { key: 'cicd-pipelines', label: 'Pipelines', line: 'The Jenkins jobs' }
]

// Asset table categories per module, in dependency order (§7).
// `orgLevel`: the type lives on the root BG, so its section shows it whatever
// BGs the wave covers.
export interface ModuleCategory {
  key: string
  label: string
  plural: string
  orgLevel?: boolean
}

export const MODULE_CATEGORIES: Partial<Record<WorkspaceModule, ModuleCategory[]>> = {
  access_management: [
    { key: 'business_groups', label: 'Business group', plural: 'Business groups' },
    { key: 'environments', label: 'Environment', plural: 'Environments' },
    { key: 'teams', label: 'Team', plural: 'Teams', orgLevel: true },
    { key: 'role_groups', label: 'Role group', plural: 'Role groups' },
    { key: 'users', label: 'User', plural: 'Users', orgLevel: true },
    { key: 'connected_apps', label: 'Connected app', plural: 'Connected apps', orgLevel: true },
    { key: 'trusted_domains', label: 'Trusted domain', plural: 'Trusted domains', orgLevel: true }
  ],
  // One row per asset (groupId/assetId), category = asset type (W-5a).
  exchange: EXCHANGE_ASSET_TYPES.map((t) => ({ key: t.type, label: t.label, plural: t.label })),
  // Per environment, plus the root org's client apps (W-6a).
  api_manager: [
    { key: 'instances', label: 'API instance', plural: 'API instances' },
    { key: 'automated_policies', label: 'Automated policy', plural: 'Automated policies' },
    { key: 'group_instances', label: 'API group instance', plural: 'API group instances' },
    { key: 'client_apps', label: 'Client app', plural: 'Client apps', orgLevel: true }
  ],
  // Per environment, every MQ region; an exchange's bindings are in its drawer (W-7a1).
  anypoint_mq: [
    { key: 'mq_queues', label: 'Queue', plural: 'Queues' },
    { key: 'mq_exchanges', label: 'Exchange', plural: 'Exchanges' }
  ],
  // Per non-Design environment, CloudHub 1.0 and 2.0 together (W-7b1).
  runtime_manager: [{ key: 'applications', label: 'Application', plural: 'Applications' }],
  // Per business group; each category carries its automation level (NETWORK_MIGRATION_PLAN.md).
  network_configurations: NETWORK_CATEGORIES.map(({ key, label, plural, platform }) => ({ key, label, plural: `${NETWORK_PLATFORM_LABELS[platform]} · ${plural}` }))
}

// Plan step types that aren't asset table categories (W-6b), also the Report's label for follow-ups
// (`follow_up`: API Manager's follow-up steps, and Anypoint MQ's client-app follow-up).
export const PLAN_SECTION_LABELS: Partial<Record<WorkspaceModule, Record<string, string>>> = {
  api_manager: {
    automated_policy: 'Automated policies',
    instance: 'API instances',
    tier: 'SLA tiers',
    policy: 'Policies',
    api_group: 'API groups',
    group_tier: 'API group SLA tiers',
    client_app: 'Client apps',
    contract: 'Contracts',
    follow_up: 'Follow-ups'
  },
  // W-7a2: dead-letter queues and bindings are steps of their own.
  anypoint_mq: {
    mq_dead_letter_queues: 'Dead-letter queues',
    mq_bindings: 'Bindings',
    follow_up: 'Follow-ups'
  }
}

export const ASSET_STATUS_LABELS: Record<AssetStatus, string> = {
  not_migrated: 'Not migrated',
  differs: 'Differs',
  migrated: 'Migrated',
  failed: 'Failed',
  skipped: 'Skipped / manual'
}

export const ASSET_STATUS_PILL: Record<AssetStatus, string> = {
  not_migrated: 'pill pill-pending',
  differs: 'pill pill-differs',
  migrated: 'pill pill-success',
  failed: 'pill pill-failed',
  skipped: 'pill pill-unsupported'
}

// The pill text: the bucket, refined by the raw mapping status.
// A run step's result (Execute and Report).
export const RUN_RESULT_PILL: Record<RunItemStatus, string> = {
  running: 'pill pill-running',
  created: 'pill pill-success',
  updated: 'pill pill-success',
  invited: 'pill pill-success',
  skipped: 'pill pill-skipped',
  failed: 'pill pill-failed'
}

// Open follow-ups count as differences (F12): a migrated row with any shows Differs.
export function assetStatusText(status: AssetStatus, reconcileStatus: string | null, diffCount: number | null, followUps = 0): string {
  const n = (diffCount ?? 0) + followUps
  if (status === 'differs' && n) return `Differs (${n})`
  const base =
    reconcileStatus === 'invited'
      ? 'Invited'
      : reconcileStatus === 'differs_acknowledged'
        ? 'Migrated (acknowledged)'
        : reconcileStatus && reconcileStatus in USER_MATCH_STATUS_TEXT
          ? USER_MATCH_STATUS_TEXT[reconcileStatus as UserMatchStatus]
          : ASSET_STATUS_LABELS[status]
  return followUps ? `${base} · ${followUps} follow-up${followUps === 1 ? '' : 's'}` : base
}

// "Open in Discover" from a follow-up (F12): the row to find and open in the module's Discover.
export interface DiscoverFocus {
  module: WorkspaceModule
  category: string
  objectId: string
  // Bumped on each open, so the same row can be opened again.
  n: number
}

export interface WorkspaceView {
  tab: WorkspaceTab
  stages: Partial<Record<WorkspaceModule, Stage>>
  cicdStage?: CicdStage
}

const DEFAULT_VIEW: WorkspaceView = { tab: 'overview', stages: {} }

function read<T>(key: string): T | undefined {
  try {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : undefined
  } catch {
    return undefined
  }
}

function write(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // Storage full or disabled: the view just isn't remembered.
  }
}

export function loadLastWaveId(sourceOrgId: string, targetOrgId: string): number | undefined {
  return read<number>(`gmt.lastWave:${sourceOrgId}:${targetOrgId}`)
}

export function saveLastWaveId(sourceOrgId: string, targetOrgId: string, waveId: number): void {
  write(`gmt.lastWave:${sourceOrgId}:${targetOrgId}`, waveId)
}

export function loadView(waveId: number | undefined): WorkspaceView {
  if (waveId === undefined) return DEFAULT_VIEW
  return { ...DEFAULT_VIEW, ...read<WorkspaceView>(`gmt.view:${waveId}`) }
}

export function saveView(waveId: number | undefined, view: WorkspaceView): void {
  if (waveId !== undefined) write(`gmt.view:${waveId}`, view)
}

export function loadAutoSync(): boolean {
  return read<boolean>('gmt.autoSync') ?? true
}

export function saveAutoSync(on: boolean): void {
  write('gmt.autoSync', on)
}

export function isProductionEnv(env: ScopeStructure['environments'][number]): boolean {
  return env.isProduction === true || env.type?.toLowerCase() === 'production'
}

export function scopeSummary(scope: WaveScopeEntry[], structure: ScopeStructure | undefined): string {
  if (scope.length === 0) return 'No scope'
  const bgIds = new Set(scope.map((e) => e.bgId))
  const whole = scope.filter((e) => !e.envId).length
  // A whole BG counts all of its envs.
  const envs =
    scope.filter((e) => e.envId).length +
    (structure
      ? scope.filter((e) => !e.envId).reduce((n, e) => n + structure.environments.filter((x) => x.bgId === e.bgId).length, 0)
      : 0)
  if (bgIds.size === 1 && structure) {
    const bg = structure.businessGroups.find((b) => b.id === scope[0].bgId)
    const name = bg?.name ?? 'Unknown BG'
    return whole > 0 ? `${name} (all envs)` : `${name} · ${envs} env${envs === 1 ? '' : 's'}`
  }
  const parts = [`${bgIds.size} BGs`]
  if (whole > 0) parts.push(`${whole} whole`)
  if (envs > 0) parts.push(`${envs} env${envs === 1 ? '' : 's'}`)
  return parts.join(' · ')
}

export function ageText(iso: string, now: number): string {
  const mins = Math.max(0, Math.round((now - new Date(iso).getTime()) / 60000))
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins}m ago`
  const hours = Math.round(mins / 60)
  if (hours < 48) return `${hours}h ago`
  return `${Math.round(hours / 24)}d ago`
}

export function isStale(iso: string, now: number): boolean {
  return now - new Date(iso).getTime() > 24 * 60 * 60 * 1000
}
