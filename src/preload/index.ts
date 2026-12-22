/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import type { BgCreateOverrides, BgCreateView } from '../shared/businessGroupCreate'
import { contextBridge, ipcRenderer } from 'electron'
import type {
  AssetDetail,
  AssetFilters,
  AssetPage,
  AssetQuery,
  FollowUp,
  FollowUpHistoryEntry,
  LogEntryPage,
  LoginSession,
  ModuleReport,
  ConsolidatedReport,
  PlanView,
  RunItem,
  RunSummary,
  RuntimeAppLive,
  RuntimeAppOptions,
  RuntimeDestinationOptions,
  RuntimePlanLookups,
  RuntimePlanOptions,
  ScopeStructure,
  SelectionEntry,
  IdentityProviderLinks,
  UserMatchView,
  UserNotInTargetRow,
  Wave,
  WaveScopeEntry,
  WaveStatus,
  WorkspaceModule,
  ModuleSyncResult
} from '../shared/workspaceTypes'
import type { NetworkPlanLookups, NetworkPlanOptions } from '../shared/networkTypes'
import type { ExchangePlanOptions } from '../shared/exchangeTypes'
import type { ApimGateway, ApimInstanceGatewayOptions, ApimOmniGatewayEnv, ApimOmniGatewayPick, ApimPlanOptions } from '../shared/apimTypes'

export interface LoginResult {
  ok: true
  orgName: string
  orgId: string
  userFullName: string
  username: string
  // False when no refresh token was issued: sign-in is needed again when the token expires.
  silentRefresh: boolean
}

// Execute paused for a sign-in (BROWSER_LOGIN_PLAN.md §4.3); waiting false once it ends.
export interface ReloginRequest {
  runId: number
  label: 'source' | 'target'
  orgId: string
  ssoPortal: boolean
  waiting: boolean
}

// Browser sign-in (BROWSER_LOGIN_PLAN.md §4.1). The secret is required by
// Anypoint for the code exchange; main keeps it in memory only.
export interface BrowserLoginArgs {
  label: 'source' | 'target'
  baseUrl: string
  clientId: string
  clientSecret: string
  // The org signs in only from this SSO portal link (Okta/Entra app tile).
  ssoPortalUrl?: string
  // Callback ports to listen on, in order (default 53682, 53683). Each must be a redirect URI on the Connected App.
  loopbackPorts?: number[]
}

// Filled in on the Connect screen next time. Never a secret or a username.
export interface SavedLogin {
  baseUrl: string
  clientId: string
  ssoPortalUrl?: string
  // Only when different from the defaults.
  loopbackPorts?: number[]
}

export type InventoryCategoryKey =
  | 'business_groups'
  | 'environments'
  | 'teams'
  | 'users'
  | 'connected_apps'
  | 'role_groups'
  | 'trusted_domains'

export interface DbStatus {
  // false: the local database file couldn't be opened, so nothing is saved this session
  ok: boolean
}

export interface ReconcilePhaseArgs {
  phase: string
  // Files the sync's run log under this wave.
  waveId?: number
}

export interface ReconcileCategoryResult {
  phase: string
  category: InventoryCategoryKey
  status: string
  sourceCount: number
  targetCount: number
  matchedCount: number
  pendingCount: number
  failedCount: number
  differsCount: number
  // What couldn't be read and was left out (a business group without access).
  warnings?: string[]
}

export interface AcknowledgeDifferenceArgs {
  mappingId: number
  // Optional, up to 1000 characters (W-4c).
  reason?: string
}

// Runtime Manager: download and statically analyze Mule application JARs
// (mirrors src/main/anypoint/runtimeApps.ts and src/main/runtime/analyzeJar.ts).
export type RuntimePlatform = 'cloudhub1' | 'cloudhub2' | 'hybrid'

export interface ListRuntimeAppsArgs {
  orgId: string
  envId: string
}

export interface FetchAndAnalyzeArgs {
  orgId: string
  envId: string
  appId: string
  platform: RuntimePlatform
}

export interface JarDependency {
  groupId: string
  artifactId: string
  version: string
  classifier?: string
  kind: 'connector' | 'library'
  orgScoped: boolean
}

export interface JarPrerequisite {
  kind: string
  name: string
  severity: 'required' | 'review' | 'info'
  action: string
}

export interface JarAnalysis {
  mule: { name?: string; minMuleVersion?: string; requiredProduct?: string; secureProperties: string[] }
  pom: { groupId?: string; artifactId?: string; version?: string; packaging?: string }
  dependencies: JarDependency[]
  usage: {
    flows: number
    namespaces: string[]
    mqDestinations: string[]
    vmQueues: string[]
    usesObjectStore: boolean
    httpRequestHosts: string[]
    autodiscoveryApiIds: string[]
    securePropertiesFiles: string[]
    tlsStores: string[]
    placeholders: string[]
  }
  propertyFiles: string[]
  prerequisites: JarPrerequisite[]
  warnings: string[]
}

export interface StoredArtifact {
  id?: number
  appId: string
  platform: string
  appName?: string
  artifactFilename?: string
  runtimeVersion?: string
  sha256: string
  sizeBytes: number
  downloadedAt: string
  analysis: JarAnalysis
  persisted: boolean
}

export interface ExportArtifactArgs {
  sha256: string
  suggestedName?: string
}

export type LogLevel = 'info' | 'error'

export interface LogEntry {
  id: string
  timestamp: number
  level: LogLevel
  label?: 'source' | 'target'
  message: string
  http?: { method: string; path: string; status?: number; durationMs?: number; retries?: number }
}

const api = {
  // Resolves when the user has signed in in the browser (up to 10 minutes).
  browserLogin: (args: BrowserLoginArgs): Promise<LoginResult> => ipcRenderer.invoke('anypoint:browserLogin', args),
  cancelBrowserLogin: (args: { label: 'source' | 'target' }): Promise<boolean> =>
    ipcRenderer.invoke('anypoint:cancelBrowserLogin', args),
  // page 'portal' opens the SSO portal again; otherwise the sign-in page (with a portal: Finish sign-in).
  reopenBrowserLogin: (args: { label: 'source' | 'target'; page?: 'signIn' | 'portal' }): Promise<boolean> =>
    ipcRenderer.invoke('anypoint:reopenBrowserLogin', args),
  // Revokes the tokens and drops the session. Refused while Execute is running.
  logout: (args: { label: 'source' | 'target' }): Promise<void> => ipcRenderer.invoke('anypoint:logout', args),
  // After no activity: both orgs, like logout. Not while Execute is running (signedOut false).
  idleSignOut: (args: { minutes: number }): Promise<{ signedOut: boolean }> => ipcRenderer.invoke('anypoint:idleSignOut', args),
  isRunActive: (): Promise<boolean> => ipcRenderer.invoke('session:runActive'),
  // Sign in again to the same org while Execute waits, with the same browser sign-in.
  reauthenticate: (args: { label: 'source' | 'target' }): Promise<LoginResult> => ipcRenderer.invoke('anypoint:reauthenticate', args),
  getLoginSettings: (): Promise<Partial<Record<'source' | 'target', SavedLogin>>> => ipcRenderer.invoke('settings:getLogin'),
  getDbStatus: (): Promise<DbStatus> => ipcRenderer.invoke('db:status'),
  reconcilePhase: (args: ReconcilePhaseArgs): Promise<ReconcileCategoryResult[]> =>
    ipcRenderer.invoke('db:reconcilePhase', args),
  acknowledgeDifference: (args: AcknowledgeDifferenceArgs): Promise<void> =>
    ipcRenderer.invoke('db:acknowledgeDifference', args),
  fetchAndAnalyzeRuntimeApp: (args: FetchAndAnalyzeArgs): Promise<StoredArtifact> =>
    ipcRenderer.invoke('runtime:fetchAndAnalyze', args),
  listStoredRuntimeArtifacts: (args: ListRuntimeAppsArgs): Promise<StoredArtifact[]> =>
    ipcRenderer.invoke('runtime:listStored', args),
  exportRuntimeArtifact: (args: ExportArtifactArgs): Promise<{ saved: boolean; path?: string }> =>
    ipcRenderer.invoke('runtime:exportArtifact', args),
  // Migration workspace (W-2). Waves belong to the logged-in source/target
  // pair; main resolves the pair and the actor from the sessions.
  // Source BGs + envs from the catalog; refresh re-reads both orgs live.
  getSourceStructure: (args?: { refresh?: boolean }): Promise<ScopeStructure> =>
    ipcRenderer.invoke('catalog:sourceStructure', args),
  setAutoSync: (args: { on: boolean }): Promise<void> => ipcRenderer.invoke('catalog:setAutoSync', args),
  listWaves: (args?: { includeArchived?: boolean }): Promise<Wave[]> => ipcRenderer.invoke('workspace:listWaves', args),
  createWave: (args: { name: string; notes?: string }): Promise<Wave> => ipcRenderer.invoke('workspace:createWave', args),
  updateWave: (args: { waveId: number; name?: string; notes?: string | null; status?: WaveStatus }): Promise<Wave> =>
    ipcRenderer.invoke('workspace:updateWave', args),
  getWaveScope: (args: { waveId: number }): Promise<WaveScopeEntry[]> => ipcRenderer.invoke('workspace:getWaveScope', args),
  // Replaces the whole scope; returns what was saved.
  setWaveScope: (args: { waveId: number; entries: WaveScopeEntry[] }): Promise<WaveScopeEntry[]> =>
    ipcRenderer.invoke('workspace:setWaveScope', args),
  getSelection: (args: { waveId: number; module?: WorkspaceModule }): Promise<SelectionEntry[]> =>
    ipcRenderer.invoke('workspace:getSelection', args),
  setSelection: (args: {
    waveId: number
    module: WorkspaceModule
    category: string
    sourceObjectIds: string[]
    selected: boolean
  }): Promise<void> => ipcRenderer.invoke('workspace:setSelection', args),
  // Unticks everything of the module in the wave, also ticks Discover can't show.
  clearSelection: (args: { waveId: number; module: WorkspaceModule }): Promise<{ count: number }> =>
    ipcRenderer.invoke('workspace:clearSelection', args),
  // Asset table page (search, filters, sort, paging run in SQL) + facet counts.
  queryAssets: (args: AssetQuery): Promise<AssetPage> => ipcRenderer.invoke('catalog:query', args),
  // The details drawer: one object's mapping (status, diff, acknowledgement).
  getAssetDetail: (args: { waveId: number; module: WorkspaceModule; category: string; objectId: string }): Promise<AssetDetail> =>
    ipcRenderer.invoke('catalog:assetDetail', args),
  // Ticks or unticks every row the filters match; returns how many.
  setSelectionMatching: (args: {
    waveId: number
    module: WorkspaceModule
    filters?: AssetFilters
    selected: boolean
  }): Promise<{ count: number }> => ipcRenderer.invoke('workspace:setSelectionMatching', args),
  // Exchange: sync the wave's scope BGs (or one) from both orgs.
  syncModule: (args: { waveId: number; module: WorkspaceModule; bgId?: string; onlyStale?: boolean }): Promise<ModuleSyncResult> =>
    ipcRenderer.invoke('workspace:syncModule', args),
  // Exchange: re-read one asset from both orgs.
  recheckAsset: (args: { waveId: number; module: WorkspaceModule; category: string; objectId: string }): Promise<void> =>
    ipcRenderer.invoke('workspace:recheckAsset', args),
  // Runtime Manager drawer: the app's properties (protected ones as names only) and API bindings, read live.
  runtimeAppLive: (args: { waveId: number; objectId: string }): Promise<RuntimeAppLive> =>
    ipcRenderer.invoke('workspace:runtimeAppLive', args),
  // Runtime Manager Plan (W-7b2): destination defaults ('' key) and per-app options, saved in the local database; no secrets.
  getPlanOptions: (args: { waveId: number; module: WorkspaceModule }): Promise<RuntimePlanOptions> =>
    ipcRenderer.invoke('workspace:getPlanOptions', args),
  setPlanOptions: (args: {
    waveId: number
    module: WorkspaceModule
    objectKey: string
    options: RuntimeAppOptions | RuntimeDestinationOptions | null
  }): Promise<void> => ipcRenderer.invoke('workspace:setPlanOptions', args),
  // Access Management Plan drawer: a business group create's request, and the entitlement values to send instead of the source's.
  getBusinessGroupCreate: (args: { waveId: number; bgId: string }): Promise<BgCreateView> => ipcRenderer.invoke('workspace:getBusinessGroupCreate', args),
  setBusinessGroupCreate: (args: { waveId: number; bgId: string; entitlements: BgCreateOverrides | null }): Promise<void> =>
    ipcRenderer.invoke('workspace:setBusinessGroupCreate', args),
  // Where the selected apps can deploy, per target business group (read once per session).
  getExchangePlanOptions: (args: { waveId: number }): Promise<ExchangePlanOptions> =>
    ipcRenderer.invoke('workspace:getExchangePlanOptions', args),
  setExchangePlanOptions: (args: { waveId: number; latestOnly: boolean }): Promise<void> =>
    ipcRenderer.invoke('workspace:setExchangePlanOptions', args),
  // API Manager Plan: the target gateway for API proxies, wave default ('' key) or per instance (its plan key),
  // and the Omni Gateway per target environment ("gw:orgId/envId").
  getApimPlanOptions: (args: { waveId: number }): Promise<ApimPlanOptions> => ipcRenderer.invoke('workspace:getApimPlanOptions', args),
  setApimPlanOptions: (args: {
    waveId: number
    objectKey: string
    options: { gateway: ApimGateway } | ApimInstanceGatewayOptions | ApimOmniGatewayPick | null
  }): Promise<void> => ipcRenderer.invoke('workspace:setApimPlanOptions', args),
  apimOmniGateways: (args: { waveId: number }): Promise<ApimOmniGatewayEnv[]> => ipcRenderer.invoke('workspace:apimOmniGateways', args),
  getNetworkPlanOptions: (args: { waveId: number }): Promise<NetworkPlanOptions> =>
    ipcRenderer.invoke('workspace:getNetworkPlanOptions', args),
  setNetworkPlanOptions: (args: { waveId: number; objectKey: string; targetBgId: string | null }): Promise<void> =>
    ipcRenderer.invoke('workspace:setNetworkPlanOptions', args),
  chooseTlsFiles: (args: { waveId: number; objectId: string }): Promise<{ chosen: boolean; certFileName?: string; keyFileName?: string }> =>
    ipcRenderer.invoke('workspace:chooseTlsFiles', args),
  clearTlsFiles: (args: { waveId: number; objectId: string }): Promise<void> => ipcRenderer.invoke('workspace:clearTlsFiles', args),
  tlsFilesChosen: (args: { waveId: number }): Promise<Record<string, { certFileName: string; keyFileName: string }>> =>
    ipcRenderer.invoke('workspace:tlsFilesChosen', args),
  setNetworkEnvironments: (args: { waveId: number; environments: 'all' | 'sandbox' | 'production' | null }): Promise<void> =>
    ipcRenderer.invoke('workspace:setNetworkEnvironments', args),
  transformPomFiles: (args: { spaceName?: string; publicUrl?: string }): Promise<{ saved: boolean; poms: number; changes: number; reportPath?: string }> =>
    ipcRenderer.invoke('transform:pomFiles', args),
  exportNetworkBlueprint: (args: { waveId: number }): Promise<{ saved: boolean; path?: string }> =>
    ipcRenderer.invoke('workspace:exportNetworkBlueprint', args),
  // The CI/CD Setup guide's govcloud-cicd link: main zips the bundled repo; the user picks where to save it.
  saveCicdBundle: (): Promise<{ saved: boolean; path?: string }> => ipcRenderer.invoke('cicd:saveBundle'),
  usersNotInTarget: (args: { waveId: number }): Promise<UserNotInTargetRow[]> => ipcRenderer.invoke('workspace:usersNotInTarget', args),
  identityProviderLinks: (args: { waveId: number }): Promise<IdentityProviderLinks> =>
    ipcRenderer.invoke('workspace:identityProviderLinks', args),
  // targetProviderId null = Not in target; 'auto' = back to the same-name link.
  setIdentityProviderLink: (args: { waveId: number; sourceProviderId: string; targetProviderId: string | null }): Promise<void> =>
    ipcRenderer.invoke('workspace:setIdentityProviderLink', args),
  userMatch: (args: { waveId: number; sourceUserId: string }): Promise<UserMatchView> => ipcRenderer.invoke('workspace:userMatch', args),
  // targetUserId null = None of these; 'clear' = back to the automatic match. Syncs Users again.
  setUserTarget: (args: { waveId: number; sourceUserId: string; targetUserId: string | null }): Promise<void> =>
    ipcRenderer.invoke('workspace:setUserTarget', args),
  networkPlanLookups: (args: { waveId: number }): Promise<NetworkPlanLookups> =>
    ipcRenderer.invoke('workspace:networkPlanLookups', args),
  runtimePlanLookups: (args: { waveId: number; refresh?: boolean }): Promise<RuntimePlanLookups> =>
    ipcRenderer.invoke('workspace:runtimePlanLookups', args),
  // Protected values go to main's memory only; the names held come back, never a value.
  setRuntimeSecureValues: (args: { waveId: number; objectId: string; values: Record<string, string> }): Promise<string[]> =>
    ipcRenderer.invoke('workspace:setRuntimeSecureValues', args),
  getRuntimeSecureNames: (args: { waveId: number }): Promise<Record<string, string[]>> =>
    ipcRenderer.invoke('workspace:getRuntimeSecureNames', args),
  // Current (non-superseded) plan for a wave+module, or null.
  getPlan: (args: { waveId: number; module: WorkspaceModule }): Promise<PlanView | null> =>
    ipcRenderer.invoke('workspace:getPlan', args),
  buildPlan: (args: { waveId: number; module: WorkspaceModule }): Promise<PlanView> =>
    ipcRenderer.invoke('workspace:buildPlan', args),
  executePlan: (args: { waveId: number; module: WorkspaceModule }): Promise<RunSummary> =>
    ipcRenderer.invoke('workspace:executePlan', args),
  // Stop after the step in progress: the rest isn't run, nothing done is undone.
  stopRun: (args: { runId: number }): Promise<void> => ipcRenderer.invoke('workspace:stopRun', args),
  // stopping: Stop was pressed and the run is finishing its step in progress.
  getLatestRun: (args: { planId: number }): Promise<{ run: RunSummary; items: RunItem[]; stopping: boolean } | null> =>
    ipcRenderer.invoke('workspace:getLatestRun', args),
  getReport: (args: { waveId: number; module: WorkspaceModule }): Promise<ModuleReport> =>
    ipcRenderer.invoke('workspace:getReport', args),
  getConsolidatedReport: (args: { waveId: number; module: WorkspaceModule }): Promise<ConsolidatedReport> =>
    ipcRenderer.invoke('workspace:getConsolidatedReport', args),
  listFollowUps: (args: { waveId: number; module?: WorkspaceModule; includeResolved?: boolean }): Promise<FollowUp[]> =>
    ipcRenderer.invoke('workspace:listFollowUps', args),
  // note: why it's resolved (required, up to 1000 characters).
  resolveFollowUp: (args: { followUpId: number; note: string }): Promise<void> =>
    ipcRenderer.invoke('workspace:resolveFollowUp', args),
  followUpHistory: (args: { followUpId: number }): Promise<FollowUpHistoryEntry[]> =>
    ipcRenderer.invoke('workspace:followUpHistory', args),
  // Run logs (RUN_LOGS_PLAN.md §2.5): one log per login session, with the runs started in it.
  listSessionLogs: (args: { offset?: number; limit?: number; search?: string }): Promise<{ rows: LoginSession[]; total: number }> =>
    ipcRenderer.invoke('logs:listSessions', args),
  logEntries: (args: {
    logRunId: number
    stage?: number
    level?: 'info' | 'error'
    planSeq?: number
    object?: string
    httpStatus?: number
    search?: string
    offset?: number
    limit?: number
  }): Promise<LogEntryPage> => ipcRenderer.invoke('logs:entries', args),
  exportLog: (args: { logRunId: number; format: 'jsonl' | 'csv' }): Promise<{ fileName: string; body: string }> =>
    ipcRenderer.invoke('logs:export', args),
  // A workspace screen was opened: main logs it with the state it shows.
  logView: (args: { waveId: number; module?: WorkspaceModule; stage?: 'discover' | 'plan' | 'execute' | 'report' }): Promise<void> =>
    ipcRenderer.invoke('logs:view', args),
  // Push channel from main -> renderer for the debug log panel. Returns an
  // unsubscribe function; the renderer never reaches into ipcRenderer directly.
  onLog: (callback: (entry: LogEntry) => void): (() => void) => {
    const listener = (_event: unknown, entry: LogEntry): void => callback(entry)
    ipcRenderer.on('log:event', listener)
    return () => ipcRenderer.removeListener('log:event', listener)
  },
  onReloginRequired: (callback: (req: ReloginRequest) => void): (() => void) => {
    const listener = (_event: unknown, req: ReloginRequest): void => callback(req)
    ipcRenderer.on('auth:relogin', listener)
    return () => ipcRenderer.removeListener('auth:relogin', listener)
  }
}

contextBridge.exposeInMainWorld('api', api)

export type Api = typeof api
