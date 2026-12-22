/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

// Migration workspace records (MIGRATION_WORKSPACE_PLAN.md §6.3, W-2), as
// they cross IPC. Dates are ISO strings. Nothing here carries secrets or
// policy config values.

export const WORKSPACE_MODULES = ['access_management', 'exchange', 'api_manager', 'anypoint_mq', 'network_configurations', 'runtime_manager'] as const
export type WorkspaceModule = (typeof WORKSPACE_MODULES)[number]

export function isWorkspaceModule(v: unknown): v is WorkspaceModule {
  return typeof v === 'string' && (WORKSPACE_MODULES as readonly string[]).includes(v)
}

// Source org structure for the scope picker (catalog, W-3). No secrets.
export interface ScopeStructure {
  rootId: string
  // Root first, then by name.
  businessGroups: { id: string; name: string; parentId?: string }[]
  environments: { id: string; name: string; bgId: string; type?: string; isProduction?: boolean }[]
  refreshedAt: string
  loadedFrom: 'db' | 'live'
}

export type WaveStatus = 'open' | 'done' | 'archived'

export interface Wave {
  id: number
  sourceOrgId: string
  targetOrgId: string
  name: string
  owner: string
  notes: string | null
  status: WaveStatus
  createdAt: string
  updatedAt: string
}

// envId absent = the whole business group.
export interface WaveScopeEntry {
  bgId: string
  envId?: string
}

export interface SelectionEntry {
  module: WorkspaceModule
  category: string
  sourceObjectId: string
  selectedBy: string
  selectedAt: string
}

export type PlanStatus = 'ready' | 'superseded' | 'executed'
export type PlanAction = 'create' | 'update' | 'skip' | 'blocked' | 'manual'

export interface PlanSummary {
  id: number
  waveId: number
  module: WorkspaceModule
  signature: string
  catalogVersion: string | null
  createdBy: string
  createdAt: string
  status: PlanStatus
}

// Why a plan item can't run yet: what it depends on.
export interface PlanBlocker {
  category: string
  objectId: string
  name: string
  reason: string
}

export interface PlanItem {
  seq: number
  category: string
  sourceObjectId: string
  name: string | null
  parentSeq: number | null
  action: PlanAction
  reason: string | null
  blockers: PlanBlocker[]
  params: Record<string, unknown>
}

// The current plan as the Plan stage shows it. outOfDate: the selection,
// scope or catalog changed since it was built (→ Re-plan). outsideScope:
// selected rows the wave's scope leaves out.
export interface PlanView {
  plan: PlanSummary
  items: PlanItem[]
  outOfDate: boolean
  outsideScope: number
}

export type RunStatus = 'running' | 'succeeded' | 'partial' | 'failed' | 'stopped' | 'aborted'
export type RunItemStatus = 'running' | 'created' | 'updated' | 'invited' | 'skipped' | 'failed'

export interface RunSummary {
  id: number
  planId: number
  startedBy: string
  startedAt: string
  finishedAt: string | null
  status: RunStatus
}

// The full account of one Execute step, for its drawer. The step's message stays the one-line summary.
export interface StepDetailSection {
  title: string
  // done: the run did it. manual: left for a person. info: context, nothing to do now.
  kind: 'done' | 'manual' | 'info'
  items: string[]
  // What the section means and what to do about it.
  note?: string
}

export interface StepDetails {
  // Where the object is, by name: "Root org › Business group", "… / Environment".
  source?: string
  target?: string
  sections: StepDetailSection[]
}

export interface RunItem {
  seq: number
  status: RunItemStatus
  targetObjectId: string | null
  message: string | null
  details: StepDetails | null
  startedAt: string
  finishedAt: string | null
}

// Asset table (MIGRATION_WORKSPACE_PLAN.md §4, W-4). The status bucket is
// derived from object_migration_mapping.reconcile_status; no mapping row yet
// counts as not migrated.
export const ASSET_STATUSES = ['not_migrated', 'differs', 'migrated', 'failed', 'skipped'] as const
export type AssetStatus = (typeof ASSET_STATUSES)[number]
export const ASSET_SORTS = ['name', 'category', 'bg', 'status', 'updated'] as const
export type AssetSort = (typeof ASSET_SORTS)[number]
export const ASSET_PAGE_SIZES = [15, 30, 50] as const

export interface AssetFilters {
  // Empty or absent = all.
  statuses?: AssetStatus[]
  categories?: string[]
  bgIds?: string[]
  search?: string
  selectedOnly?: boolean
  // Runtime Manager: include stopped apps (hidden by default).
  showStopped?: boolean
  // Org-level objects (on the root BG) even when the root isn't in scope.
  includeOrgLevel?: boolean
  // Network Configurations: once a VPC is selected, every other section shows only the objects of the selected VPC(s)
  // (same business group and VPC); with no VPC selected nothing is narrowed.
  forSelectedVpcs?: boolean
}

export interface AssetQuery {
  waveId: number
  module: WorkspaceModule
  filters?: AssetFilters
  sort?: AssetSort
  desc?: boolean
  page?: number
  pageSize?: number
}

// A source user's sign-in and memberships, as the Users sync read them (USER_ONBOARDING_PLAN.md P1).
export interface UserAccess {
  // providerId: absent on rows synced before schema v7.
  identityProviders: { providerId?: string; name: string; idpUserName: string | null; federated: boolean }[]
  teams: { name: string; membershipType: string; viaIdpGroups: boolean }[]
  roleGroups: { name: string; bgId: string }[]
}

// An org's identity provider (GET .../identityProviders). type: "SAML 2.0", "OpenID Connect", as Anypoint names it.
export interface IdentityProvider {
  id: string
  name: string
  type: string | null
}

// One source identity provider on Discover's Identity providers card (USER_ONBOARDING_PLAN.md P3).
export interface IdentityProviderLinkRow {
  source: IdentityProvider
  // Source users with a profile on this provider.
  users: number
  // null: not linked (no target provider has the same name, or set to Not in target by the user).
  target: IdentityProvider | null
  // same_name: linked automatically; user: set on Discover; none: not linked.
  linkedBy: 'same_name' | 'user' | 'none'
  linkedByUser: string | null
  linkedAt: string | null
  // Set by the user to a target provider the last sync didn't find any more.
  targetGone: boolean
}

export interface IdentityProviderLinks {
  rows: IdentityProviderLinkRow[]
  targetProviders: IdentityProvider[]
  // When the Users sync last read the providers; null = not read yet.
  syncedAt: string | null
}

// User matching (USER_ONBOARDING_PLAN.md P4): the mapping statuses besides today's, and what Discover shows for them.
export const USER_MATCH_STATUSES = ['ambiguous', 'conflict', 'idp_mismatch', 'idp_not_linked'] as const
export type UserMatchStatus = (typeof USER_MATCH_STATUSES)[number]
export const USER_MATCH_STATUS_TEXT: Record<UserMatchStatus, string> = {
  ambiguous: 'Ambiguous',
  conflict: 'Conflict',
  idp_mismatch: 'Different identity provider',
  idp_not_linked: 'Identity provider not linked'
}

export interface UserMatchCandidate {
  id: string
  username: string
  email: string
  name: string
  // Provider names; [] = signs in with an Anypoint password.
  identityProviders: string[]
}

// Kept on the user's mapping row by each Users sync (object_migration_mapping.match_json).
export interface UserMatchInfo {
  // The source user's identity providers; [] = a local user.
  sourceProviders: string[]
  target: UserMatchCandidate | null
  // Every target user with the same email.
  candidates: UserMatchCandidate[]
  // Chosen on Discover; none = "None of these".
  byHand: { by: string; at: string; none: boolean } | null
  // Conflict: the source user (username) that keeps the target user.
  heldBy: string | null
  // Matched users (P5): access listed, not counted. Absent on rows synced before.
  access?: UserAccessInfo
}

// A matched user's access the comparison lists but doesn't count ("Team x", "Role group y").
export interface UserAccessInfo {
  // From an SSO group mapping: the identity provider gives it.
  fromIdentityProvider: string[]
  onlyInTarget: string[]
}

// The drawer's Target user panel.
export interface UserMatchView {
  reconcileStatus: string | null
  detail: string | null
  match: UserMatchInfo | null
  // Target user id -> the source user (username) it is chosen for by hand, other than this one.
  takenBy: Record<string, string>
}

// One line of the "users not in target" CSV; lists are "; "-joined.
export interface UserNotInTargetRow {
  email: string
  username: string
  first_name: string
  last_name: string
  identity_provider: string
  idp_user_name: string
  federated: string
  teams: string
  role_groups: string
}

export interface AssetRow {
  category: string
  objectId: string
  name: string
  bgId: string
  bgName: string | null
  envId: string | null
  envName: string | null
  status: AssetStatus
  // The raw mapping status, e.g. 'invited', 'differs_acknowledged'; null = never reconciled.
  reconcileStatus: string | null
  // Fields that differ, when the structured diff is stored (W-4c).
  diffCount: number | null
  targetObjectId: string | null
  targetObjectName: string | null
  updatedAt: string | null
  updatedBy: string | null
  selected: boolean
  summary: Record<string, unknown> | null
  // Exchange and API Manager: why the row can't be ticked (its business group
  // or environment isn't in the target yet); null = it can.
  noTarget: string | null
  // Open follow-ups on this object or its parts, in any wave of the org pair. A migrated row with any shows as differs.
  followUps: number
}

export const NO_TARGET_BG = "The business group isn't in the target yet. Migrate it in Access Management first."
export const NO_TARGET_ENV = "The environment isn't in the target yet. Migrate it in Access Management first."

// Each facet counts with every other filter applied, but not its own.
export interface AssetFacets {
  statuses: Partial<Record<AssetStatus, number>>
  categories: Record<string, number>
  bgs: { id: string; name: string | null; count: number }[]
}

export interface AssetPage {
  rows: AssetRow[]
  total: number
  page: number
  pageSize: number
  facets: AssetFacets
  // When the module's oldest category was last synced from Anypoint; null
  // until every category has been synced once.
  syncedAt: string | null
  // Sync units the last sync could only partly read (Anypoint MQ: a region), with why.
  syncWarnings: string[]
  // Rows the filters match that can't be ticked (AssetRow.noTarget).
  noTarget: number
}

// One confirmation field that differs (diff_json, W-4c). Masked values are
// never compared and never cross IPC.
export interface FieldDiff {
  field: string
  source: string | null
  target: string | null
  // false = differs. Absent on rows read from the legacy detail text.
  same?: boolean
}

// The details drawer's mapping read (§4.1). null fields = never reconciled.
// A module sync from the workspace (W-5a: Exchange, per business group).
export interface ModuleSyncResult {
  synced: number
  skipped: number
  errors: { bgId: string; bgName: string | null; message: string }[]
}

export interface AssetDetail {
  mappingId: number | null
  reconcileStatus: string | null
  // Legacy "field: source=X target=Y; …" text; read-only.
  detail: string | null
  diff: FieldDiff[] | null
  acknowledgedAt: string | null
  ackReason: string | null
  targetObjectId: string | null
  targetObjectName: string | null
  lastReconciledAt: string | null
  updatedBy: string | null
  // The object's follow-ups in any wave of the org pair: open ones, and resolved ones Discover flags.
  followUps: FollowUp[]
}

// Report stage (MIGRATION_WORKSPACE_PLAN.md §5, W-4f): one run step with
// the plan item it ran.
export interface ReportRow {
  runId: number
  seq: number
  category: string
  sourceObjectId: string
  name: string | null
  action: PlanAction
  status: RunItemStatus
  targetObjectId: string | null
  message: string | null
  details: StepDetails | null
  finishedAt: string | null
}

// Consolidated report (F55): every Discover object in the wave's scope, as the last sync left it, with the wave's latest run of it.
export interface ConsolidatedRow {
  category: string
  objectId: string
  name: string
  bgName: string | null
  envName: string | null
  // As Discover shows it.
  status: AssetStatus
  reconcileStatus: string | null
  diffCount: number | null
  differingFields: string[]
  detail: string | null
  acknowledgedAt: string | null
  ackReason: string | null
  targetObjectId: string | null
  targetObjectName: string | null
  lastReconciledAt: string | null
  selected: boolean
  summary: Record<string, unknown> | null
  // The object's own step (current plan or the wave's runs); null = no plan or run has one.
  step: ConsolidatedStep | null
  // The plan's steps on its parts (policies, SLA tiers, contracts; an API group instance's group and tiers).
  parts: ConsolidatedStep[]
  // Open follow-ups on the object or its parts, in any wave of the org pair (Discover's count).
  followUps: number
  // This wave's open ones, "Kind: what to do".
  followUpNotes: string[]
}

// One plan step: in the current plan, or run by the wave.
export interface ConsolidatedStep {
  category: string
  sourceObjectId: string
  name: string | null
  // From the current plan when the step is in it, else from the plan of its latest run.
  action: PlanAction
  reason: string | null
  inCurrentPlan: boolean
  // Its latest result over the wave's runs; null = not run yet.
  run: { runId: number; status: RunItemStatus; targetObjectId: string | null; message: string | null; finishedAt: string | null } | null
}

export interface ConsolidatedReport {
  generatedAt: string
  rows: ConsolidatedRow[]
  // Steps on no one Discover object (follow-up steps, an API group no selected group instance matches).
  otherSteps: ConsolidatedStep[]
}

export interface ModuleReport {
  // Newest first.
  runs: { run: RunSummary; rows: ReportRow[] }[]
  // Each object's latest outcome across the wave's runs.
  latest: ReportRow[]
  followUps: FollowUp[]
}

export interface FollowUp {
  id: number
  waveId: number
  module: WorkspaceModule
  category: string
  sourceObjectId: string
  // The kind's name (FOLLOW_UP_LABELS): manual, blocked, failed or a module's own
  reason: string
  whatToDo: string
  createdBy: string
  createdAt: string
  resolvedBy: string | null
  resolvedAt: string | null
  // The user's reason for resolving it; null when Execute closed it.
  resolutionNote: string | null
  // The Discover row it shows on: the object's own (self), or the object it belongs to (parent: an
  // API instance's policy, tier or contract; an MQ exchange's binding). null = not one Discover object.
  discover: FollowUpDiscover | null
  // A resolved one whose object Discover now shows as not done, e.g. "Discover now shows Differs".
  flag: string | null
}

export interface FollowUpDiscover {
  category: string
  objectId: string
  link: 'self' | 'parent'
  // From the source's last sync; null when it isn't in it.
  name: string | null
  // The object's status from its last Discover sync (open follow-ups not counted); null = not compared.
  status: AssetStatus | null
  // Network Configurations objects aren't compared with the target.
  compared: boolean
}

// migration_follow_up_history (RUN_LOGS_PLAN.md §2.2).
export type FollowUpEvent = 'raised' | 'updated' | 'reopened' | 'resolved'

export interface FollowUpHistoryEntry {
  id: number
  // The Execute run that made the change; null for a change made by hand.
  runId: number | null
  event: FollowUpEvent
  whatToDo: string
  actor: string
  // The user's reason, for a resolve done by hand.
  note: string | null
  at: string
}

// Run logs (RUN_LOGS_PLAN.md §2.5).
export type LogRunKind = 'sync' | 'plan' | 'execute' | 'session'

export interface LogRunSummary {
  id: number
  waveId: number | null
  // A run's login session (null for a session itself, and for runs logged before sessions were linked).
  sessionId: number | null
  module: string
  kind: LogRunKind
  scopeLabel: string | null
  runId: number | null
  planId: number | null
  startedBy: string
  startedAt: string
  finishedAt: string | null
  status: 'running' | 'succeeded' | 'partial' | 'failed' | 'stopped' | 'aborted'
  entryCount: number
  errorCount: number
}

// A login session's log with the Sync / Plan / Execute runs started in it (oldest first).
// Counts cover the session and its runs.
export interface LoginSession {
  session: LogRunSummary
  stages: LogRunSummary[]
  entryCount: number
  errorCount: number
}

// One logical entry: a long message's parts are joined back.
export interface LogEntryRow {
  id: number
  // The log run it was written under (the session, or one of its runs).
  logRunId: number
  ts: string
  level: 'info' | 'error'
  orgLabel: 'source' | 'target' | null
  method: string | null
  path: string | null
  httpStatus: number | null
  durationMs: number | null
  retries: number | null
  planSeq: number | null
  category: string | null
  sourceObjectId: string | null
  message: string
}

export interface LogEntryFilters {
  // One log run of the session (the session's own lines, or one stage).
  stage?: number
  level?: 'info' | 'error'
  planSeq?: number
  // Matches the entry's source object id.
  object?: string
  httpStatus?: number
  search?: string
}

export interface LogEntryPage {
  rows: LogEntryRow[]
  total: number
}

export const LOG_PAGE_SIZE = 200

// Runtime Manager drawer, read live when it opens (W-7b1b). A protected
// property has no value: it is never read.
export interface RuntimeAppProperty {
  name: string
  value: string | null
  protected: boolean
  // Why it has no value: protected in Runtime Manager, or its name looks secret.
  note?: string
}

// An API autodiscovery binding (D3): the source API instance id the app uses,
// and that instance's counterpart in the target.
export interface RuntimeApiBinding {
  // The property it reads (api.id), or null for an id written in the app.
  property: string | null
  sourceApiId: string | null
  migrated: boolean
  target: string | null
  // The target instance's id, when migrated.
  targetApiId?: string
  note: string
}

export interface RuntimeAppLive {
  properties: RuntimeAppProperty[]
  // Properties beyond the cap, not listed.
  more: number
  apis: RuntimeApiBinding[]
  // False until Download & analyze: the bindings then come from api.id only.
  analyzed: boolean
}

// Runtime Manager Plan destination (§9.1 W-7b2, W7-4), saved in
// migration_plan_options: the wave's defaults (object key '') and per-app
// overrides (object key = the app's object id). Never secrets.
export type RuntimeTargetKind = 'cloudhub2' | 'rtf' | 'hybrid'

export interface RuntimeDestinationOptions {
  // A CloudHub 2.0 space or Runtime Fabric id in the target business group.
  targetId?: string
  runtimeVersion?: string
  replicas?: number
  vCores?: string
  cpuReserved?: string
  cpuLimit?: string
  memoryReserved?: string
}

export interface RuntimeAppOptions extends RuntimeDestinationOptions {
  appName?: string
  version?: string
  // Plain property overrides; a secret-looking name is a protected value instead.
  properties?: Record<string, string>
}

export interface RuntimePlanOptions {
  defaults: RuntimeDestinationOptions
  apps: Record<string, RuntimeAppOptions>
}

export interface RuntimeDeployTarget {
  id: string
  name: string
  kind: RuntimeTargetKind
  detail?: string
  runtimeVersions: string[]
}

// Where the selected apps can deploy, per target business group: read once
// per session and kept in main's memory.
export interface RuntimePlanLookups {
  targetBgs: { id: string; name: string; targets: RuntimeDeployTarget[]; error?: string }[]
}
