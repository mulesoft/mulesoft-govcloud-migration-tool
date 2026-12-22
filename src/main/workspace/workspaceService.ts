/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { getSession } from '../anypoint/authenticate'
import { bgMap, envMap, setAutoSync, structure, type BusinessGroupPairing, type OrgStructure } from '../catalog/structure'
import * as waves from '../db/repositories/waves'
import * as selection from '../db/repositories/selection'
import * as plans from '../db/repositories/plans'
import * as runs from '../db/repositories/runs'
import * as followUps from '../db/repositories/followUps'
import { discoverKey } from '../db/repositories/followUpKey'
import * as logRuns from '../db/repositories/logRuns'
import * as assets from '../db/repositories/assets'
import * as users from '../db/repositories/users'
import * as idps from '../db/repositories/identityProviders'
import * as userPicks from '../db/repositories/userTargetPicks'
import type { AssetContext } from '../db/repositories/assets'
import { buildAccessManagementPlan } from './accessManagementPlan'
import { buildExchangePlan, exchangePlanInputs, readExchangePlanOptions } from './exchangeModulePlan'
import type { ExchangePlanOptions } from '../../shared/exchangeTypes'
import { apiManagerPlanInputs, buildApiManagerPlan } from './apiManagerModulePlan'
import { buildMqPlan } from './mqModulePlan'
import { buildRuntimePlan, readRuntimeOptions, runtimePlanInputs } from './runtimeModulePlan'
import * as planOptions from '../db/repositories/planOptions'
import * as networkSteps from '../db/repositories/networkSetup'
import { BG_CREATE_ENTITLEMENTS, bgCreateKey, type BgCreateOverrides, type BgCreateView } from '../../shared/businessGroupCreate'
import { getPath, sourceEntitlementValue } from '../anypoint/businessGroupEntitlements'
import { placeName } from '../anypoint/replicate'
import { authedGet, requireSession } from '../anypoint/httpClient'
import { deployTargetsFor } from '../runtime/runtimeDeployTargets'
import { secureNames, setSecureValues } from '../runtime/runtimeSecrets'
import { abortMqRun, abortMqRunIfStale, mqRunActive, startMqRun } from './mqExecute'
import { abortRuntimeRun, abortRuntimeRunIfStale, missingSecureValues, runtimeRunActive, startRuntimeRun } from './runtimeExecute'
import { abortApiManagerRun, abortApiManagerRunIfStale, apiManagerRunActive, startApiManagerRun } from './apiManagerExecute'
import { abortExchangeRun, abortExchangeRunIfStale, exchangeRunActive, startExchangeRun } from './exchangeExecute'
import { abortAccessManagementRun, abortIfStale, activeRunId, startAccessManagementRun } from './accessManagementExecute'
import { requestStop, stopRequestedBy } from './runStop'
import { recheckExchangeAsset, syncExchangeBusinessGroup } from '../exchange/exchangeSync'
import { apimEnvUnits, envUnitKey, recheckApimObject, syncApimClientApps, syncApimEnvironment } from '../apiManager/apimSync'
import { APIM_APPS_UNIT, type ApimOmniGatewayEnv, type ApimPlanOptions } from '../../shared/apimTypes'
import { defaultsArg, instanceOptionsArg, omniGatewayArg, omniRefs, readApimPlanOptions } from './apiManagerPlanOptions'
import { listOmniGateways } from '../apiManager/omniGateways'
import { NETWORK_CATEGORIES } from '../../shared/networkTypes'
import { recheckMqObject, syncMqEnvironment, targetRegionsSaved } from '../mq/mqSync'
import { recheckRuntimeApp, syncRuntimeEnvironment } from '../runtime/runtimeSync'
import { syncNetworkBusinessGroup } from '../network/networkSync'
import { buildNetworkBlueprint } from '../network/blueprint'
import { saveBlueprint } from '../network/blueprintExport'
import { checkPrivateSpace, checkVpcStep, vpcSetupFacts, vpcSetupSource, type VpcSetupSource } from '../network/networkSetup'
import {
  NETWORK_SETUP_STEPS,
  setupReportSteps,
  type NetworkCheckResult,
  type NetworkSetupReport,
  type NetworkSetupView,
  type NetworkStepState
} from '../../shared/networkSetup'
import { parseCidr } from '../../shared/cidr'
import type { NetworkObject } from '../anypoint/networkConfig'
import { abortStaleRun } from './interruptedRun'
import { runtimeAppLive as readRuntimeAppLive, runtimeRef, SECRETISH } from '../runtime/runtimeDetail'
import { getCatalogObject, getCatalogObjects, getCatalogObjectsById, getCatalogRefresh } from '../db/repositories/catalog'
import { isUniqueViolation } from '../db/db'
import { logError, logInfo } from '../logging/logger'
import { withLogRun, type LogRunStatus } from '../logging/runLog'
import { reconcileCategory, reconcilePhase as reconcileAccessPhase, type ReconcileCategoryResult } from '../db/reconcile'
import { logRunMeta } from './runLogMeta'
import { followUpKindLabel } from '../../shared/followUpLabels'
import { countText, moduleName } from './activityLog'
import {
  ASSET_PAGE_SIZES,
  ASSET_SORTS,
  ASSET_STATUSES,
  isWorkspaceModule,
  type AssetDetail,
  type AssetFilters,
  type AssetPage,
  type AssetQuery,
  type AssetSort,
  type AssetStatus,
  type ConsolidatedReport,
  type ConsolidatedStep,
  type IdentityProvider,
  type IdentityProviderLinks,
  type UserMatchView,
  type UserNotInTargetRow,
  type FollowUp,
  type FollowUpHistoryEntry,
  type LogEntryFilters,
  type LogEntryPage,
  type LogEntryRow,
  type LogRunSummary,
  type LoginSession,
  LOG_PAGE_SIZE,
  NO_TARGET_BG,
  NO_TARGET_ENV,
  type ModuleSyncResult,
  type ModuleReport,
  type ReportRow,
  type PlanItem,
  type PlanView,
  type RunItem,
  type RunSummary,
  type RuntimeAppLive,
  type RuntimeAppOptions,
  type RuntimeDestinationOptions,
  type RuntimePlanLookups,
  type RuntimePlanOptions,
  type ScopeStructure,
  type SelectionEntry,
  type Wave,
  type WaveScopeEntry,
  type WaveStatus,
  type WorkspaceModule
} from '../../shared/workspaceTypes'

// Renderer-facing workspace operations (MIGRATION_WORKSPACE_PLAN.md W-2).
// The org pair and the actor always come from the logged-in sessions, never
// from IPC args. Plans are built here from the DB (buildPlan); Execute runs
// in accessManagementExecute.ts (executePlan); follow-up writes are main-only.

const MAX_NAME = 255
const MAX_NOTES = 4000
const MAX_ID = 255
const MAX_RESOLUTION_NOTE = 1000
const MAX_BATCH = 5000
const WAVE_STATUSES: readonly WaveStatus[] = ['open', 'done', 'archived']

// Who is making the change: the source login, else the target login.
export function currentActor(): string {
  const name = getSession('source')?.username || getSession('target')?.username
  if (!name) throw new Error('Log in to an org first')
  return name
}

function orgPair(): { sourceOrgId: string; targetOrgId: string } {
  const source = getSession('source')
  const target = getSession('target')
  if (!source || !target) throw new Error('Log in to both the source and target orgs first')
  return { sourceOrgId: source.orgId, targetOrgId: target.orgId }
}

function id(v: unknown, what: string): number {
  const n = Number(v)
  if (!Number.isSafeInteger(n) || n <= 0) throw new Error(`Invalid ${what}`)
  return n
}

function text(v: unknown, what: string, max: number): string {
  if (typeof v !== 'string' || !v.trim()) throw new Error(`${what} is required`)
  const s = v.trim()
  if (s.length > max) throw new Error(`${what} is too long (max ${max})`)
  return s
}

function optionalNotes(v: unknown): string | null | undefined {
  if (v === undefined) return undefined
  if (v === null || v === '') return null
  if (typeof v !== 'string' || v.length > MAX_NOTES) throw new Error(`Notes must be text up to ${MAX_NOTES} characters`)
  return v
}

function moduleArg(v: unknown): WorkspaceModule {
  if (!isWorkspaceModule(v)) throw new Error('Invalid module')
  return v
}

// Loads a wave and checks it belongs to the logged-in org pair.
async function ownWave(waveId: unknown): Promise<Wave> {
  const wave = await waves.getWave(id(waveId, 'wave id'))
  const pair = orgPair()
  if (!wave || wave.sourceOrgId !== pair.sourceOrgId || wave.targetOrgId !== pair.targetOrgId) {
    throw new Error('Wave not found for this source and target org')
  }
  return wave
}

// A done or archived wave is read-only until Edit sets it back to open.
async function writableWave(waveId: unknown): Promise<Wave> {
  const wave = await ownWave(waveId)
  if (wave.status !== 'open') throw new Error(`Wave "${wave.name}" is ${wave.status}. Set its status back to Open to make changes`)
  return wave
}

// Activity lines (RUN_LOGS_PLAN.md §2.7) name the wave and module; logger.ts redacts them.
const waveText = (w: Wave): string => `wave "${w.name}" (#${w.id})`
const where = (w: Wave, module: WorkspaceModule): string => `${moduleName(module)} · ${waveText(w)}`
const selectionText = (entries: SelectionEntry[]): string =>
  entries.length === 0 ? 'nothing selected' : `${entries.length} selected (${countText(entries, (e) => e.category)})`

// Source structure for the scope picker. refresh re-reads both orgs live
// (the header's ↻), so BGs and envs created outside the tool show up.
export async function sourceStructure(args: { refresh?: unknown } = {}): Promise<ScopeStructure> {
  orgPair()
  const refresh = args.refresh === true
  const [s] = await Promise.all([structure('source', { refresh }), refresh ? structure('target', { refresh }) : undefined])
  return {
    rootId: s.rootId,
    businessGroups: s.businessGroups.map((b) => ({ id: b.id, name: b.name, parentId: b.parentId })),
    environments: s.environments.map((e) => ({ id: e.id, name: e.name, bgId: e.bgId, type: e.type, isProduction: e.isProduction })),
    refreshedAt: s.refreshedAt.toISOString(),
    loadedFrom: s.loadedFrom
  }
}

export function setAutoSyncSetting(args: { on?: unknown }): void {
  setAutoSync(args.on !== false)
}

export async function listWaves(args: { includeArchived?: boolean } = {}): Promise<Wave[]> {
  const pair = orgPair()
  return waves.listWaves(pair.sourceOrgId, pair.targetOrgId, args.includeArchived === true)
}

export async function createWave(args: { name: unknown; notes?: unknown }): Promise<Wave> {
  const pair = orgPair()
  const notes = optionalNotes(args.notes)
  try {
    const wave = await waves.createWave({
      ...pair,
      name: text(args.name, 'Wave name', MAX_NAME),
      notes: notes ?? undefined,
      owner: currentActor()
    })
    logInfo(`Created ${waveText(wave)}`)
    return wave
  } catch (err) {
    if (isUniqueViolation(err)) throw new Error('A wave with that name already exists')
    throw err
  }
}

export async function updateWave(args: { waveId: unknown; name?: unknown; notes?: unknown; status?: unknown }): Promise<Wave> {
  const wave = await ownWave(args.waveId)
  if (args.status !== undefined && !WAVE_STATUSES.includes(args.status as WaveStatus)) throw new Error('Invalid wave status')
  // Done and archived waves are read-only, so their open follow-ups must be resolved first.
  const closing = args.status === 'done' || args.status === 'archived'
  if (closing && args.status !== wave.status) {
    const open = (await followUps.listFollowUps(wave.id)).length
    if (open > 0) {
      throw new Error(`Resolve the ${open} open follow-up(s) in this wave before marking it ${args.status === 'done' ? 'done' : 'archived'}`)
    }
  }
  try {
    await waves.updateWave(wave.id, {
      name: args.name === undefined ? undefined : text(args.name, 'Wave name', MAX_NAME),
      notes: optionalNotes(args.notes),
      status: args.status as WaveStatus | undefined
    })
  } catch (err) {
    if (isUniqueViolation(err)) throw new Error('A wave with that name already exists')
    throw err
  }
  const updated = await ownWave(wave.id)
  const changed = [
    args.name !== undefined && updated.name !== wave.name ? `renamed from "${wave.name}"` : '',
    args.status !== undefined && updated.status !== wave.status ? `status ${wave.status} → ${updated.status}` : '',
    args.notes !== undefined && updated.notes !== wave.notes ? 'notes changed' : ''
  ].filter(Boolean)
  if (changed.length > 0) logInfo(`Updated ${waveText(updated)}: ${changed.join(', ')}`)
  return updated
}

export async function getWaveScope(args: { waveId: unknown }): Promise<WaveScopeEntry[]> {
  const wave = await ownWave(args.waveId)
  return waves.getWaveScope(wave.id)
}

export async function setWaveScope(args: { waveId: unknown; entries: unknown }): Promise<WaveScopeEntry[]> {
  const wave = await ownWave(args.waveId)
  if (!Array.isArray(args.entries) || args.entries.length > MAX_BATCH) throw new Error('Invalid scope')
  const entries = args.entries.map((e: { bgId?: unknown; envId?: unknown }) => ({
    bgId: text(e?.bgId, 'Business group id', MAX_ID),
    envId: e?.envId === undefined || e?.envId === null || e?.envId === '' ? undefined : text(e.envId, 'Environment id', MAX_ID)
  }))
  // The wave dialog saves the scope with every Save; an unchanged one is fine on a read-only wave.
  const key = (s: WaveScopeEntry[]): string => s.map((e) => `${e.bgId}:${e.envId ?? ''}`).sort().join(',')
  const before = await waves.getWaveScope(wave.id)
  if (key(before) === key(entries)) return before
  await writableWave(wave.id)
  await waves.setWaveScope(wave.id, entries)
  const scope = await waves.getWaveScope(wave.id)
  const bgs = new Set(scope.map((e) => e.bgId)).size
  logInfo(`Scope of ${waveText(wave)} set: ${bgs} business group(s), ${scope.filter((e) => e.envId).length} environment(s)`)
  return scope
}

export async function getSelection(args: { waveId: unknown; module?: unknown }): Promise<SelectionEntry[]> {
  const wave = await ownWave(args.waveId)
  return selection.getSelection(wave.id, args.module === undefined ? undefined : moduleArg(args.module))
}

export async function setSelection(args: {
  waveId: unknown
  module: unknown
  category: unknown
  sourceObjectIds: unknown
  selected: unknown
  // One object at a time (Network Configurations): selecting it clears the module's other ticks first.
  exclusive?: unknown
}): Promise<void> {
  const wave = await writableWave(args.waveId)
  if (!Array.isArray(args.sourceObjectIds) || args.sourceObjectIds.length > MAX_BATCH) throw new Error('Invalid object ids')
  const module = moduleArg(args.module)
  const category = text(args.category, 'Category', 48)
  const ids = args.sourceObjectIds.map((v) => text(v, 'Object id', MAX_ID))
  const exclusive = args.exclusive === true && args.selected === true
  if (exclusive && ids.length !== 1) throw new Error('Select one object at a time')
  if (args.selected === true) await refuseNoTarget(args.waveId, module, category, ids)
  if (exclusive) await selection.clearSelection(wave.id, module)
  await selection.setSelected({ waveId: wave.id, module, category, sourceObjectIds: ids, selected: args.selected === true, actor: currentActor() })
  await waves.touchWave(wave.id)
  const what = ids.length === 1 ? `${category} ${ids[0]}` : `${ids.length} ${category}`
  const now = await selection.getSelection(wave.id, module)
  logInfo(`Selection · ${where(wave, module)}: ${args.selected === true ? 'selected' : 'cleared'} ${what}; now ${selectionText(now)}`)
}

export async function clearSelection(args: { waveId: unknown; module: unknown }): Promise<{ count: number }> {
  const wave = await writableWave(args.waveId)
  const module = moduleArg(args.module)
  const count = await selection.clearSelection(wave.id, module)
  await waves.touchWave(wave.id)
  logInfo(`Selection · ${where(wave, module)}: cleared all ${count}`)
  return { count }
}

const MAX_SEARCH = 200
const MAX_FILTER_VALUES = 500

function stringList(v: unknown, what: string, allowed?: readonly string[]): string[] | undefined {
  if (v === undefined || v === null) return undefined
  if (!Array.isArray(v) || v.length > MAX_FILTER_VALUES) throw new Error(`Invalid ${what} filter`)
  return v.map((x) => {
    const s = text(x, what, MAX_ID)
    if (allowed && !allowed.includes(s)) throw new Error(`Invalid ${what} filter`)
    return s
  })
}

function assetFilters(v: unknown): AssetFilters {
  const f = (v ?? {}) as Record<string, unknown>
  if (typeof f !== 'object') throw new Error('Invalid filters')
  const search = typeof f.search === 'string' ? f.search.trim() : ''
  if (search.length > MAX_SEARCH) throw new Error(`Search is too long (max ${MAX_SEARCH})`)
  return {
    statuses: stringList(f.statuses, 'status', ASSET_STATUSES) as AssetStatus[] | undefined,
    categories: stringList(f.categories, 'category'),
    bgIds: stringList(f.bgIds, 'business group'),
    search: search || undefined,
    selectedOnly: f.selectedOnly === true,
    showStopped: f.showStopped === true,
    includeOrgLevel: f.includeOrgLevel === true,
    vpcId: typeof f.vpcId === 'string' && f.vpcId ? text(f.vpcId, 'VPC', MAX_ID) : undefined
  }
}

// write: the call changes the wave (selection, plan options, plan, run), so it must be open.
async function assetContext(waveId: unknown, module: unknown, write = false): Promise<AssetContext> {
  const wave = await (write ? writableWave : ownWave)(waveId)
  const { rootId } = await structure('source')
  return {
    waveId: wave.id,
    module: moduleArg(module),
    sourceOrgId: wave.sourceOrgId,
    targetOrgId: wave.targetOrgId,
    rootId,
    scope: await waves.getWaveScope(wave.id)
  }
}

// Exchange and API Manager rows can't be ticked while their business group
// (or, for API Manager, environment) isn't in the target; Plan still checks
// live. Read from the stored structure pairing, which an Access Management
// sync refreshes, so no Exchange or API Manager re-sync is needed.
interface TargetGaps extends assets.NoTarget {
  reason: (r: { bgId: string; envId: string | null }) => string | null
}

async function targetGaps(ctx: AssetContext): Promise<TargetGaps | undefined> {
  if (ctx.module !== 'exchange' && ctx.module !== 'api_manager') return undefined
  try {
    const [{ sourceGroups, targetFor }, envs, s] = await Promise.all([
      bgMap(),
      ctx.module === 'api_manager' ? envMap() : undefined,
      structure('source')
    ])
    const bgIds = sourceGroups.filter((g) => !targetFor.has(g.id)).map((g) => g.id)
    const envIds = envs ? s.environments.filter((e) => targetFor.has(e.bgId) && !envs.has(`${e.bgId}:${e.id}`)).map((e) => e.id) : []
    const noBg = new Set(bgIds)
    const noEnv = new Set(envIds)
    return {
      bgIds,
      envIds,
      reason: (r) => (noBg.has(r.bgId) ? NO_TARGET_BG : r.envId && noEnv.has(r.envId) ? NO_TARGET_ENV : null)
    }
  } catch (err) {
    // Without the pairing nothing is held back here; Plan blocks them.
    logError(`Selection: couldn't pair the business groups with the target (${(err as Error).message})`)
    return undefined
  }
}

async function refuseNoTarget(waveId: unknown, module: WorkspaceModule, category: string, ids: string[]): Promise<void> {
  if (module !== 'exchange' && module !== 'api_manager') return
  const ctx = await assetContext(waveId, module, true)
  const gaps = await targetGaps(ctx)
  if (!gaps || (gaps.bgIds.length === 0 && gaps.envIds.length === 0)) return
  const blocked = (await assets.rowPlaces(ctx, category, ids)).find((r) => gaps.reason(r))
  if (blocked) throw new Error(`"${blocked.name}" can't be selected. ${gaps.reason(blocked)}`)
}

// One page of the asset table, with its facet counts (§4).
export async function queryAssets(args: Partial<Record<keyof AssetQuery, unknown>>): Promise<AssetPage> {
  const ctx = await assetContext(args.waveId, args.module)
  const filters = assetFilters(args.filters)
  const sort = (ASSET_SORTS as readonly unknown[]).includes(args.sort) ? (args.sort as AssetSort) : 'name'
  const pageSize = (ASSET_PAGE_SIZES as readonly unknown[]).includes(args.pageSize) ? (args.pageSize as number) : 15
  const page = args.page === undefined ? 1 : id(args.page, 'page')
  const units = await syncUnits(ctx)
  const gaps = await targetGaps(ctx)
  const [result, facets, syncedAt, syncWarnings, noTarget] = await Promise.all([
    assets.queryAssets(ctx, { filters, sort, desc: args.desc === true, page, pageSize }),
    assets.assetFacets(ctx, filters),
    assets.assetsSyncedAt(ctx, units),
    assets.unitWarnings(ctx, units, await unitNames(ctx)),
    assets.countNoTarget(ctx, filters, gaps)
  ])
  // The business_groups table only has the groups an Access Management sync saved; the rest are named from the source
  // snapshot, so a row or filter option shows "name:id" and not a bare id.
  const names = new Map((await structure('source').catch(() => undefined))?.businessGroups.map((g) => [g.id, g.name]) ?? [])
  const named = <T extends { name: string | null }>(id: string, name: T['name']): string | null => name ?? names.get(id) ?? null
  return {
    ...result,
    rows: result.rows.map((r) => ({ ...r, bgName: named(r.bgId, r.bgName), noTarget: gaps?.reason(r) ?? null })),
    page,
    pageSize,
    facets: { ...facets, bgs: facets.bgs.map((b) => ({ ...b, name: named(b.id, b.name) })) },
    syncedAt,
    syncWarnings,
    noTarget
  }
}

export async function assetDetail(args: {
  waveId: unknown
  module: unknown
  category: unknown
  objectId: unknown
}): Promise<AssetDetail> {
  const ctx = await assetContext(args.waveId, args.module)
  const category = text(args.category, 'Category', 48)
  const objectId = text(args.objectId, 'Object id', MAX_ID)
  const [detail, follow] = await Promise.all([
    assets.assetDetail(ctx, category, objectId),
    followUps.followUpsOnObject({ sourceOrgId: ctx.sourceOrgId, targetOrgId: ctx.targetOrgId, module: ctx.module, category, objectId })
  ])
  return { ...detail, followUps: follow }
}

// "Select all N matching" / "Clear all N matching".
export async function setSelectionMatching(args: {
  waveId: unknown
  module: unknown
  filters?: unknown
  selected: unknown
}): Promise<{ count: number }> {
  const ctx = await assetContext(args.waveId, args.module, true)
  const filters = assetFilters(args.filters)
  const gaps = args.selected === true ? await targetGaps(ctx) : undefined
  const count = await assets.setSelectedMatching(ctx, filters, args.selected === true, currentActor(), MAX_BATCH, gaps)
  const held = await assets.countNoTarget(ctx, filters, gaps)
  if (held) logInfo(`Selection · ${moduleName(ctx.module)}: ${held} row(s) can't be ticked — their business group or environment isn't in the target yet`)
  await waves.touchWave(ctx.waveId)
  const [wave, now] = await Promise.all([ownWave(ctx.waveId), selection.getSelection(ctx.waveId, ctx.module)])
  logInfo(`Selection · ${where(wave, ctx.module)}: ${args.selected === true ? 'selected' : 'cleared'} all ${count} matching the filters; now ${selectionText(now)}`)
  return { count }
}

// Exchange syncs per business group, API Manager per environment (plus its
// client apps), Anypoint MQ and Runtime Manager per environment; a sync this recent counts as fresh.
const FRESH_MS = 10 * 60 * 1000

// The catalog_refresh unit keys of a module that syncs in units.
async function syncUnits(ctx: AssetContext): Promise<string[] | undefined> {
  if (ctx.module === 'exchange' || ctx.module === 'network_configurations') return [...new Set(ctx.scope.map((e) => e.bgId))]
  if (ctx.module === 'api_manager') return [...(await apimEnvUnits(ctx.scope)).map(envUnitKey), APIM_APPS_UNIT]
  // MQ also has destinations in design environments.
  if (ctx.module === 'anypoint_mq') return (await apimEnvUnits(ctx.scope, true)).map(envUnitKey)
  if (ctx.module === 'runtime_manager') return (await apimEnvUnits(ctx.scope)).map(envUnitKey)
  return undefined
}

// Unit key → "BG / env", for the sync warnings.
async function unitNames(ctx: AssetContext): Promise<Map<string, string>> {
  if (ctx.module === 'exchange' || ctx.module === 'network_configurations') {
    const bgs = (await structure('source').catch(() => undefined))?.businessGroups ?? []
    // Network Configurations shows names only.
    return new Map(bgs.map((g) => [g.id, ctx.module === 'network_configurations' ? g.name : `${g.name}:${g.id}`]))
  }
  if (ctx.module !== 'anypoint_mq' && ctx.module !== 'runtime_manager') return new Map()
  const units = await apimEnvUnits(ctx.scope, ctx.module === 'anypoint_mq')
  return new Map(units.map((u) => [envUnitKey(u), `${u.bgName} / ${u.envName}`]))
}

async function isFresh(ctx: AssetContext, unitKey: string): Promise<boolean> {
  const last = await getCatalogRefresh('source', ctx.rootId, ctx.module, unitKey)
  return !!last && Date.now() - new Date(last.refreshedAt).getTime() < FRESH_MS
}

// API Manager: every scope environment (or just bgId's), then the client
// apps (only on a full sync). Errors carry "BG / env" as their name.
async function syncApiManager(ctx: AssetContext, bgId: string | undefined, onlyStale: boolean): Promise<ModuleSyncResult> {
  const units = (await apimEnvUnits(ctx.scope)).filter((u) => !bgId || u.bgId === bgId)
  if (bgId && units.length === 0) throw new Error('That business group has no API Manager environments in the wave scope')
  const result: ModuleSyncResult = { synced: 0, skipped: 0, errors: [] }
  const run = async (key: string, name: string, bg: string, sync: () => Promise<unknown>): Promise<void> => {
    if (onlyStale && (await isFresh(ctx, key))) {
      result.skipped++
      return
    }
    try {
      await sync()
      result.synced++
    } catch (err) {
      const message = (err as Error).message
      logError(`API Manager sync of ${name} failed: ${message}`, 'source')
      result.errors.push({ bgId: bg, bgName: name, message })
    }
  }
  for (const u of units) await run(envUnitKey(u), `${u.bgName} / ${u.envName}`, u.bgId, () => syncApimEnvironment(u.bgId, u.envId))
  if (!bgId) await run(APIM_APPS_UNIT, 'Client apps', ctx.rootId, syncApimClientApps)
  return result
}

// Anypoint MQ: every scope environment (or just bgId's). A region that
// couldn't be read is a warning on its unit, not a failed sync.
async function syncAnypointMq(ctx: AssetContext, bgId: string | undefined, onlyStale: boolean): Promise<ModuleSyncResult> {
  const units = (await apimEnvUnits(ctx.scope, true)).filter((u) => !bgId || u.bgId === bgId)
  if (bgId && units.length === 0) throw new Error('That business group has no environments in the wave scope')
  const result: ModuleSyncResult = { synced: 0, skipped: 0, errors: [] }
  for (const u of units) {
    if (onlyStale && (await isFresh(ctx, envUnitKey(u))) && (await targetRegionsSaved(u.bgId, u.envId))) {
      result.skipped++
      continue
    }
    const name = `${u.bgName} / ${u.envName}`
    try {
      await syncMqEnvironment(u.bgId, u.envId)
      result.synced++
    } catch (err) {
      const message = (err as Error).message
      logError(`Anypoint MQ sync of ${name} failed: ${message}`, 'source')
      result.errors.push({ bgId: u.bgId, bgName: name, message })
    }
  }
  return result
}

// Runtime Manager (W-7b1): every non-Design scope environment (or just bgId's).
async function syncRuntimeManager(ctx: AssetContext, bgId: string | undefined, onlyStale: boolean): Promise<ModuleSyncResult> {
  const units = (await apimEnvUnits(ctx.scope)).filter((u) => !bgId || u.bgId === bgId)
  if (bgId && units.length === 0) throw new Error('That business group has no Runtime Manager environments in the wave scope')
  const result: ModuleSyncResult = { synced: 0, skipped: 0, errors: [] }
  for (const u of units) {
    if (onlyStale && (await isFresh(ctx, envUnitKey(u)))) {
      result.skipped++
      continue
    }
    const name = `${u.bgName} / ${u.envName}`
    try {
      await syncRuntimeEnvironment(u.bgId, u.envId)
      result.synced++
    } catch (err) {
      const message = (err as Error).message
      logError(`Runtime Manager sync of ${name} failed: ${message}`, 'source')
      result.errors.push({ bgId: u.bgId, bgName: name, message })
    }
  }
  return result
}

const syncStatus = (r: ModuleSyncResult): LogRunStatus =>
  r.errors.length === 0 ? 'succeeded' : r.synced > 0 ? 'partial' : 'failed'

// Each Sync / Recheck / Plan is one log run on the wave (RUN_LOGS_PLAN.md §2.1).
export function syncModule(args: { waveId: unknown; module: unknown; bgId?: unknown; onlyStale?: unknown }): Promise<ModuleSyncResult> {
  const scope = args.bgId === undefined ? 'all scope business groups' : `business group ${String(args.bgId)}`
  const label = args.onlyStale === true ? `${scope} (auto, stale only)` : scope
  return withLogRun(
    logRunMeta('sync', args.module, args.waveId, label),
    async () => {
      const r = await syncModuleOnce(args)
      const failed = r.errors.length ? `, failed ${r.errors.length} (${r.errors.map((e) => e.bgName ?? e.bgId).join(', ')})` : ''
      logInfo(`Discover sync · ${moduleName(String(args.module))} (${label}) done: synced ${r.synced}, skipped ${r.skipped} (fresh)${failed}`)
      if (r.synced > 0) await closeFollowUpsBySync(moduleArg(args.module))
      return r
    },
    syncStatus
  )
}

// Sync of Access Management (the reconcile engine); waveId only files the log under the wave.
// From a wave's Discover page: that wave's business groups only (§6.4).
export function syncAccessManagement(args: { phase: unknown; waveId?: unknown }): Promise<ReconcileCategoryResult[]> {
  const phase = String(args.phase)
  return withLogRun(logRunMeta('sync', phase, args.waveId, 'all categories'), async () => {
    const scope = args.waveId === undefined ? undefined : await waveBusinessGroups((await ownWave(args.waveId)).id)
    const results = await reconcileAccessPhase(phase, scope)
    for (const c of results) {
      logInfo(
        `Discover sync · ${moduleName(phase)} ${c.category}: ${c.status}; source ${c.sourceCount}, target ${c.targetCount}, ` +
          `matched ${c.matchedCount}, pending ${c.pendingCount}, differs ${c.differsCount}, failed ${c.failedCount}`
      )
    }
    if (phase === 'access_management') await closeFollowUpsBySync(phase)
    return results
  })
}

async function waveBusinessGroups(waveId: number): Promise<Set<string>> {
  return new Set((await waves.getWaveScope(waveId)).map((e) => e.bgId))
}

// Sync of a module that syncs per business group (W-5a: Exchange): every
// scope BG, or just bgId. onlyStale skips BGs synced in the last 10 minutes
// (the auto-sync when Discover opens). One BG failing doesn't stop the rest.
async function syncModuleOnce(args: {
  waveId: unknown
  module: unknown
  bgId?: unknown
  onlyStale?: unknown
}): Promise<ModuleSyncResult> {
  const ctx = await assetContext(args.waveId, args.module)
  if (ctx.module !== 'exchange' && ctx.module !== 'api_manager' && ctx.module !== 'anypoint_mq' && ctx.module !== 'runtime_manager' && ctx.module !== 'network_configurations') {
    throw new Error('Sync this module from its Discover page')
  }
  const { businessGroups } = await structure('source')
  const scopeBgs = [...new Set(ctx.scope.map((e) => e.bgId))]
  const bgIds = args.bgId === undefined ? scopeBgs : [text(args.bgId, 'Business group', MAX_ID)]
  if (bgIds.some((b) => !scopeBgs.includes(b))) throw new Error('That business group is not in the wave scope')
  if (ctx.module === 'api_manager') return syncApiManager(ctx, args.bgId === undefined ? undefined : bgIds[0], args.onlyStale === true)
  if (ctx.module === 'anypoint_mq') return syncAnypointMq(ctx, args.bgId === undefined ? undefined : bgIds[0], args.onlyStale === true)
  if (ctx.module === 'runtime_manager') return syncRuntimeManager(ctx, args.bgId === undefined ? undefined : bgIds[0], args.onlyStale === true)

  const result: ModuleSyncResult = { synced: 0, skipped: 0, errors: [] }
  for (const bgId of bgIds) {
    if (args.onlyStale === true && (await isFresh(ctx, bgId))) {
      result.skipped++
      continue
    }
    try {
      if (ctx.module === 'network_configurations') await syncNetworkBusinessGroup(bgId)
      else await syncExchangeBusinessGroup(bgId)
      result.synced++
    } catch (err) {
      const bgName = businessGroups.find((g) => g.id === bgId)?.name ?? null
      const message = (err as Error).message
      logError(`${moduleName(ctx.module)} sync of ${bgName ?? bgId} failed: ${message}`, 'source')
      result.errors.push({ bgId, bgName, message })
    }
  }
  return result
}

// Recheck one asset (§6.4, the drawer's button).
export function recheckAsset(args: { waveId: unknown; module: unknown; category: unknown; objectId: unknown }): Promise<void> {
  const label = `recheck ${String(args.category)} ${String(args.objectId)}`
  return withLogRun(logRunMeta('sync', args.module, args.waveId, label), async () => {
    await recheckAssetOnce(args)
    await closeFollowUpsBySync(moduleArg(args.module))
  })
}

// F12: after a sync, the failed and blocked follow-ups (every wave of the org pair) whose object it
// found migrated with no differences are resolved. Never fails the sync.
async function closeFollowUpsBySync(module: WorkspaceModule): Promise<void> {
  const source = getSession('source')?.orgId
  const target = getSession('target')?.orgId
  if (!source || !target) return
  try {
    const n = await followUps.closeFollowUpsBySync({ sourceOrgId: source, targetOrgId: target, module })
    if (n > 0) logInfo(`Discover sync · ${moduleName(module)}: resolved ${n} follow-up(s) it found migrated with no differences`)
  } catch (err) {
    logError(`Discover sync · ${moduleName(module)}: follow-ups not checked: ${(err as Error).message}`)
  }
}

async function recheckAssetOnce(args: { waveId: unknown; module: unknown; category: unknown; objectId: unknown }): Promise<void> {
  const ctx = await assetContext(args.waveId, args.module)
  const category = text(args.category, 'Category', 48)
  const objectId = text(args.objectId, 'Object id', MAX_ID)
  if (ctx.module === 'exchange') await recheckExchangeAsset(category, objectId)
  else if (ctx.module === 'api_manager') await recheckApimObject(category, objectId)
  else if (ctx.module === 'anypoint_mq') await recheckMqObject(category, objectId)
  else if (ctx.module === 'runtime_manager') await recheckRuntimeApp(category, objectId)
  else throw new Error('Recheck is for Exchange, API Manager, Anypoint MQ and Runtime Manager objects')
}

// The Runtime Manager drawer's live panel (W-7b1b): only an app in the source
// catalog of the wave's scope, so the renderer can't name an arbitrary one.
export async function runtimeAppLive(args: { waveId: unknown; objectId: unknown }): Promise<RuntimeAppLive> {
  const ctx = await assetContext(args.waveId, 'runtime_manager')
  const objectId = await runtimeAppInScope(ctx, args.objectId)
  return readRuntimeAppLive({ sourceOrgId: ctx.sourceOrgId, targetOrgId: ctx.targetOrgId, ...runtimeRef(objectId) })
}

async function runtimeAppInScope(ctx: AssetContext, v: unknown): Promise<string> {
  const objectId = text(v, 'Object id', MAX_ID)
  const row = await getCatalogObject({ orgRole: 'source', orgId: ctx.rootId, module: 'runtime_manager', category: 'applications', objectId })
  if (!row) throw new Error('Application not in the catalog. Sync its environment first.')
  if (!ctx.scope.some((e) => e.bgId === row.bgId && (!e.envId || e.envId === row.envId))) throw new Error('That application is not in the wave scope')
  return objectId
}

// Runtime Manager Plan options (§9.1 W-7b2, W7-4): validated here, saved in
// migration_plan_options. Never secrets: a secret-looking property name is
// refused (it is a protected value, held in memory only).
const TARGET_ID = /^[0-9A-Za-z._-]{1,80}$/
const RUNTIME_VERSION = /^[0-9A-Za-z.:_-]{1,40}$/
const QUANTITY = /^\d+(\.\d+)?m?$|^\d+(\.\d+)?(Mi|Gi)?$/
const APP_NAME = /^[a-z0-9][a-z0-9-]{1,41}$/
const VERSION = /^\d+\.\d+\.\d+(-[A-Za-z0-9.]+)?$/
const PROPERTY_NAME = /^[A-Za-z0-9._-]{1,200}$/
const MAX_PROPERTIES = 200
const MAX_VALUE = 4000

function optional(o: Record<string, unknown>, key: string, pattern: RegExp, what: string): string | undefined {
  const v = o[key]
  if (v === undefined || v === null || v === '') return undefined
  if (typeof v !== 'string' || !pattern.test(v)) throw new Error(`${what} is invalid`)
  return v
}

function destinationArg(v: unknown): RuntimeDestinationOptions {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('Invalid options')
  const o = v as Record<string, unknown>
  const out: RuntimeDestinationOptions = {
    targetId: optional(o, 'targetId', TARGET_ID, 'Deployment target'),
    runtimeVersion: optional(o, 'runtimeVersion', RUNTIME_VERSION, 'Runtime version'),
    vCores: optional(o, 'vCores', QUANTITY, 'vCores'),
    cpuReserved: optional(o, 'cpuReserved', QUANTITY, 'CPU reserved'),
    cpuLimit: optional(o, 'cpuLimit', QUANTITY, 'CPU limit'),
    memoryReserved: optional(o, 'memoryReserved', QUANTITY, 'Memory reserved')
  }
  if (o.replicas !== undefined && o.replicas !== null && o.replicas !== '') {
    const n = Number(o.replicas)
    if (!Number.isInteger(n) || n < 1 || n > 8) throw new Error('Replicas must be between 1 and 8')
    out.replicas = n
  }
  return out
}

function appOptionsArg(v: unknown): RuntimeAppOptions {
  const out: RuntimeAppOptions = destinationArg(v)
  const o = v as Record<string, unknown>
  out.appName = optional(o, 'appName', APP_NAME, 'Application name (2–42 lowercase letters, digits and hyphens)')
  out.version = optional(o, 'version', VERSION, 'Version (like 1.0.0)')
  if (o.properties !== undefined && o.properties !== null) {
    if (typeof o.properties !== 'object' || Array.isArray(o.properties)) throw new Error('Invalid property overrides')
    const entries = Object.entries(o.properties as Record<string, unknown>)
    if (entries.length > MAX_PROPERTIES) throw new Error(`At most ${MAX_PROPERTIES} property overrides`)
    const props: Record<string, string> = {}
    for (const [k, val] of entries) {
      if (!PROPERTY_NAME.test(k)) throw new Error(`Invalid property name "${k.slice(0, 60)}"`)
      if (SECRETISH.test(k)) throw new Error(`${k} looks secret: enter it as a protected value, it isn't saved`)
      if (typeof val !== 'string' || val.length > MAX_VALUE) throw new Error(`Invalid value for ${k}`)
      props[k] = val
    }
    if (entries.length) out.properties = props
  }
  return out
}

const compact = <T extends object>(o: T): Partial<T> =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>

export async function getPlanOptions(args: { waveId: unknown; module: unknown }): Promise<RuntimePlanOptions> {
  const wave = await ownWave(args.waveId)
  if (moduleArg(args.module) !== 'runtime_manager') throw new Error('Plan options are for Runtime Manager')
  return readRuntimeOptions(await planOptions.getPlanOptions(wave.id, 'runtime_manager'))
}

// objectKey '' = the wave's defaults, else one app (in the wave scope).
export async function setPlanOptions(args: { waveId: unknown; module: unknown; objectKey: unknown; options: unknown }): Promise<void> {
  if (moduleArg(args.module) !== 'runtime_manager') throw new Error('Plan options are for Runtime Manager')
  const ctx = await assetContext(args.waveId, 'runtime_manager', true)
  const objectKey = args.objectKey === '' ? '' : await runtimeAppInScope(ctx, args.objectKey)
  const options = args.options === null ? null : compact(objectKey === '' ? destinationArg(args.options) : appOptionsArg(args.options))
  await planOptions.setPlanOptions({ waveId: ctx.waveId, module: 'runtime_manager', objectKey, options, actor: currentActor() })
  await waves.touchWave(ctx.waveId)
  const wave = await ownWave(ctx.waveId)
  logInfo(`Plan options saved · ${where(wave, 'runtime_manager')}: ${objectKey === '' ? 'destination defaults' : `app ${objectKey.split('/').pop()}`}`)
}

// Exchange Plan option: only each asset's latest versions (EXCHANGE_LATEST_VERSIONS). Changing it puts the plan out of date.
export async function getExchangePlanOptions(args: { waveId: unknown }): Promise<ExchangePlanOptions> {
  const wave = await ownWave(args.waveId)
  return readExchangePlanOptions(wave.id)
}

export async function setExchangePlanOptions(args: { waveId: unknown; latestOnly: unknown }): Promise<void> {
  if (typeof args.latestOnly !== 'boolean') throw new Error('latestOnly must be true or false')
  const ctx = await assetContext(args.waveId, 'exchange', true)
  await planOptions.setPlanOptions({
    waveId: ctx.waveId,
    module: 'exchange',
    objectKey: '',
    options: args.latestOnly ? { latestOnly: true } : null,
    actor: currentActor()
  })
  await waves.touchWave(ctx.waveId)
  const wave = await ownWave(ctx.waveId)
  logInfo(`Plan options saved · ${where(wave, 'exchange')}: ${args.latestOnly ? 'only the latest versions' : 'all versions'}`)
}

// API Manager Plan option: the target gateway for API proxies, wave default ('' key)
// or one selected instance (its plan key "inst:bgId/envId/id"), and the Omni Gateway
// an Omni API is linked to per target environment ("gw:orgId/envId"). Changing it puts the plan out of date.
export async function getApimPlanOptions(args: { waveId: unknown }): Promise<ApimPlanOptions> {
  const wave = await ownWave(args.waveId)
  return readApimPlanOptions(wave.id)
}

export async function setApimPlanOptions(args: { waveId: unknown; objectKey: unknown; options: unknown }): Promise<void> {
  const ctx = await assetContext(args.waveId, 'api_manager', true)
  if (typeof args.objectKey !== 'string') throw new Error('objectKey must be a string')
  const objectKey = args.objectKey
  let options: Record<string, unknown> | null
  if (objectKey === '') {
    options = defaultsArg(args.options)
  } else if (objectKey.startsWith('gw:')) {
    options = omniGatewayArg(args.options) as Record<string, unknown> | null
    // Clearing is always allowed (the env may have left the wave's Omni APIs).
    if (options && !(await omniTargetEnvs(ctx)).has(objectKey.slice('gw:'.length))) {
      throw new Error('Not a target environment of an Omni Gateway API in this wave')
    }
  } else {
    const objectId = objectKey.startsWith('inst:') ? objectKey.slice('inst:'.length) : ''
    const { rows } = await assets.selectedForPlan(ctx)
    if (!rows.some((r) => r.category === 'instances' && r.objectId === objectId)) throw new Error('Not a selected API instance of this wave')
    options = instanceOptionsArg(args.options) as Record<string, unknown> | null
  }
  await planOptions.setPlanOptions({ waveId: ctx.waveId, module: 'api_manager', objectKey, options, actor: currentActor() })
  await waves.touchWave(ctx.waveId)
  const wave = await ownWave(ctx.waveId)
  const what =
    objectKey === ''
      ? `proxies default to ${options ? 'Omni Gateway' : 'Mule Gateway'}`
      : objectKey.startsWith('gw:')
        ? `Omni Gateway for ${objectKey.slice('gw:'.length)}: ${options ? String(options.name) : 'none (config only)'}`
        : `API ${objectKey.split('/').pop()}: ${options ? JSON.stringify(options) : 'wave default'}`
  logInfo(`Plan options saved · ${where(wave, 'api_manager')}: ${what}`)
}

// The target environments ("targetOrgId/targetEnvId") of the wave's selected
// instances on Omni Gateway (by the stored structure), with their names.
async function omniTargetEnvs(ctx: AssetContext): Promise<Map<string, { orgId: string; envId: string; orgName: string; envName: string }>> {
  const [{ rows }, options, bgs, envs, target] = await Promise.all([
    assets.selectedForPlan(ctx),
    readApimPlanOptions(ctx.waveId),
    bgMap(),
    envMap(),
    structure('target')
  ])
  const instances = rows.flatMap((r) => {
    const [orgId, envId, id, ...rest] = r.objectId.split('/')
    return r.category === 'instances' && orgId && envId && id && !rest.length ? [{ orgId, envId, id }] : []
  })
  const omni = omniRefs(options, instances)
  const out = new Map<string, { orgId: string; envId: string; orgName: string; envName: string }>()
  for (const r of instances) {
    if (!omni[`${r.orgId}/${r.envId}/${r.id}`]) continue
    const t = bgs.targetFor.get(r.orgId)
    const te = t ? envs.get(`${r.orgId}:${r.envId}`) : undefined
    if (!t || !te) continue
    const envName = target.environments.find((e) => e.id === te)?.name ?? te
    out.set(`${t.id}/${te}`, { orgId: t.id, envId: te, orgName: t.name, envName })
  }
  return out
}

// The Omni Gateways (live) of each target environment an Omni Gateway API goes to, for the Plan picker.
export async function apimOmniGateways(args: { waveId: unknown }): Promise<ApimOmniGatewayEnv[]> {
  const ctx = await assetContext(args.waveId, 'api_manager')
  const envs = [...(await omniTargetEnvs(ctx))].sort(([, a], [, b]) => `${a.orgName} ${a.envName}`.localeCompare(`${b.orgName} ${b.envName}`))
  return Promise.all(
    envs.map(async ([key, e]) => {
      try {
        return { key, orgName: e.orgName, envName: e.envName, gateways: await listOmniGateways(e.orgId, e.envId) }
      } catch (err) {
        return { key, orgName: e.orgName, envName: e.envName, gateways: [], error: err instanceof Error ? err.message : String(err) }
      }
    })
  )
}

// The network inventory (Discover's export), from the discovered network of every business
// group in the wave scope (all categories, not only the selected objects). Saved where the user picks.
export async function exportNetworkBlueprint(args: { waveId: unknown }): Promise<{ saved: boolean; path?: string }> {
  const ctx = await assetContext(args.waveId, 'network_configurations')
  const objects: NetworkObject[] = []
  for (const bgId of new Set(ctx.scope.map((e) => e.bgId))) {
    const rows = await getCatalogObjects({ orgRole: 'source', orgId: ctx.rootId, module: 'network_configurations', categories: NETWORK_CATEGORIES.map((c) => c.key), bgId })
    objects.push(...rows.map((r) => r.payload as NetworkObject).filter(Boolean))
  }
  if (!objects.length) throw new Error('No network objects discovered for this wave. Sync the business groups first.')
  return saveBlueprint(buildNetworkBlueprint(objects))
}

// Network Configurations' Set up (NETWORK_GUIDED_SETUP_PLAN.md §3): the object picked on Discover, its business group
// and the target one with the same name (G3), and its saved steps. Main reads the pick itself, so a step is only ever
// saved against the wave's own selection.
async function networkSetupObject(waveId: unknown, write = false): Promise<{ ctx: AssetContext; view: NetworkSetupView; src?: VpcSetupSource }> {
  const ctx = await assetContext(waveId, 'network_configurations', write)
  const [pick] = await selection.getSelection(ctx.waveId, ctx.module)
  const row = pick && (await getCatalogObject({ orgRole: 'source', orgId: ctx.rootId, module: ctx.module, category: pick.category, objectId: pick.sourceObjectId }))
  if (!row) return { ctx, view: { steps: [] } }
  const bgId = row.bgId ?? ''
  const [source, pairing, steps] = await Promise.all([structure('source'), bgMap(), networkSteps.getSteps(ctx.waveId, row.objectId)])
  const target = pairing.targetFor.get(bgId)
  const src = row.category === 'network_isolation' ? await vpcSource(ctx, bgId, row.payload as NetworkObject, source, pairing) : undefined
  return {
    ctx,
    src,
    view: {
      object: {
        key: row.objectId,
        category: row.category,
        name: row.name ?? row.objectId,
        bgId,
        bgName: source.businessGroups.find((g) => g.id === bgId)?.name ?? bgId,
        summary: (row.summary ?? {}) as Record<string, unknown>
      },
      targetBg: target && { id: target.id, name: target.name },
      steps,
      ...(src && { source: vpcSetupFacts(src) })
    }
  }
}

// A VPC's environments, shared business groups, certificates and connections, from its business group's synced network.
async function vpcSource(ctx: AssetContext, bgId: string, vpc: NetworkObject, source: OrgStructure, pairing: BusinessGroupPairing): Promise<VpcSetupSource> {
  const rows = await getCatalogObjects({ orgRole: 'source', orgId: ctx.rootId, module: ctx.module, categories: NETWORK_CATEGORIES.map((c) => c.key), bgId })
  const targetEnv = await envMap().catch(() => new Map<string, string>())
  return vpcSetupSource(vpc, rows.map((r) => r.payload as NetworkObject).filter(Boolean), {
    envs: new Map(source.environments.map((e) => [e.id, { name: e.name, bgId: e.bgId, production: e.isProduction ?? /prod/i.test(e.type ?? '') }])),
    bgNames: new Map(source.businessGroups.map((g) => [g.id, g.name])),
    targetBg: pairing.orgIdMapping,
    targetEnv
  })
}

// Report: every object with saved steps in the wave, and the one picked now, with each of its steps. Read only.
export async function getNetworkSetupReport(args: { waveId: unknown }): Promise<NetworkSetupReport> {
  const ctx = await assetContext(args.waveId, 'network_configurations')
  const [saved, [pick], source, pairing] = await Promise.all([
    networkSteps.getWaveSteps(ctx.waveId),
    selection.getSelection(ctx.waveId, ctx.module),
    structure('source'),
    bgMap()
  ])
  const keys = [...new Set([...(pick ? [pick.sourceObjectId] : []), ...saved.keys()])]
  const rows = await getCatalogObjectsById({ orgRole: 'source', orgId: ctx.rootId, module: ctx.module }, keys)
  const bgName = (id: string): string => source.businessGroups.find((g) => g.id === id)?.name ?? id
  const objects = keys.map((key) => {
    const row = rows.get(key)
    // A key is `${bgId}/${id}`; a row gone from the last sync still shows its saved steps.
    const bgId = row?.bgId ?? key.split('/')[0]
    // Only a VPC's key ends in vpc:<id> (its VPNs and load balancers carry more after it).
    const category = row?.category ?? (/^[^/]+\/vpc:[^/]+$/.test(key) ? 'network_isolation' : '')
    return {
      key,
      category,
      name: row?.name ?? key,
      bgName: bgName(bgId),
      targetBgName: pairing.targetFor.get(bgId)?.name,
      ...(!row && { gone: true }),
      picked: key === pick?.sourceObjectId,
      steps: setupReportSteps(category, saved.get(key) ?? [])
    }
  })
  // The picked object first, then by name.
  objects.sort((a, b) => Number(b.picked) - Number(a.picked) || a.name.localeCompare(b.name))
  return { objects }
}

export async function getNetworkSetup(args: { waveId: unknown }): Promise<NetworkSetupView> {
  return (await networkSetupObject(args.waveId)).view
}

function networkStepArgs(view: NetworkSetupView, step: unknown, inputs: unknown): { key: string; title: string; inputs: Record<string, string> } {
  const def = view.object && NETWORK_SETUP_STEPS[view.object.category]?.find((s) => s.key === step)
  if (!def) throw new Error('Unknown Set up step')
  if (def.placeholder) throw new Error(`${def.title} is a placeholder: there's nothing to check or comment on yet.`)
  const given = (inputs && typeof inputs === 'object' ? inputs : {}) as Record<string, unknown>
  const values: Record<string, string> = {}
  const blank = (v: unknown): boolean => v === undefined || (typeof v === 'string' && !v.trim())
  for (const k of def.inputs) values[k] = blank(given[k]) ? '' : text(given[k], k, MAX_ID)
  return { key: def.key, title: def.title, inputs: values }
}

// Check reads only that step's object in the target. A match marks the step done; otherwise it stays open, or moved on
// when a comment was saved.
export async function checkNetworkStep(args: { waveId: unknown; step: unknown; inputs: unknown }): Promise<NetworkStepState> {
  const { ctx, view, src } = await networkSetupObject(args.waveId, true)
  const def = networkStepArgs(view, args.step, args.inputs)
  const object = view.object as NonNullable<NetworkSetupView['object']>
  const targetBg = view.targetBg
  if (!targetBg) throw new Error(`Migrate business group ${object.bgName} in Access Management first.`)
  let result: NetworkCheckResult
  if (def.key === 'private-space') {
    const { name, cidr } = def.inputs
    if (!name) throw new Error('Enter the space name.')
    if (!parseCidr(cidr)) throw new Error('Enter a CIDR block such as 10.0.0.0/22.')
    result = await checkPrivateSpace(targetBg, { name, cidr })
  } else {
    // Later VPC steps read the space step 1 names.
    const spaceName = view.steps.find((s) => s.step === 'private-space')?.inputs.name
    if (!spaceName || !src) throw new Error('Do step 1 (Private Space) first.')
    result = await checkVpcStep(def.key, targetBg, spaceName, src, async () => {
      const t = await structure('target')
      return { bgNames: new Map(t.businessGroups.map((g) => [g.id, g.name])), envNames: new Map(t.environments.map((e) => [e.id, e.name])) }
    })
  }
  const before = view.steps.find((s) => s.step === def.key)
  const state: NetworkStepState = {
    step: def.key,
    inputs: def.inputs,
    status: result.outcome === 'match' ? 'done' : before?.comment ? 'moved_on' : 'open',
    result,
    comment: before?.comment,
    checkedAt: new Date().toISOString()
  }
  await networkSteps.saveStep({ waveId: ctx.waveId, objectKey: object.key, state, actor: currentActor() })
  await waves.touchWave(ctx.waveId)
  const wave = await ownWave(ctx.waveId)
  logInfo(`Set up · ${where(wave, ctx.module)}: ${object.name}, ${def.title} checked in ${targetBg.name}: ${result.outcome}`)
  return { ...state, updatedAt: new Date().toISOString() }
}

// A comment moves on from a step that doesn't match (or can't be checked yet); clearing it opens the step again.
// The values typed in are saved with it.
export async function commentNetworkStep(args: { waveId: unknown; step: unknown; inputs: unknown; comment: unknown }): Promise<NetworkStepState> {
  const { ctx, view } = await networkSetupObject(args.waveId, true)
  const def = networkStepArgs(view, args.step, args.inputs)
  const object = view.object as NonNullable<NetworkSetupView['object']>
  const comment = args.comment === undefined || (typeof args.comment === 'string' && !args.comment.trim()) ? '' : text(args.comment, 'Comment', 2000)
  const before = view.steps.find((s) => s.step === def.key)
  const state: NetworkStepState = {
    step: def.key,
    inputs: def.inputs,
    status: before?.status === 'done' ? 'done' : comment ? 'moved_on' : 'open',
    result: before?.result,
    comment: comment || undefined,
    checkedAt: before?.checkedAt
  }
  await networkSteps.saveStep({ waveId: ctx.waveId, objectKey: object.key, state, actor: currentActor() })
  await waves.touchWave(ctx.waveId)
  const wave = await ownWave(ctx.waveId)
  logInfo(`Set up · ${where(wave, ctx.module)}: ${object.name}, ${def.title} ${comment ? 'comment saved' : 'comment cleared'}; ${state.status}`)
  return { ...state, updatedAt: new Date().toISOString() }
}

// Source users Discover shows as Not migrated, for the customer to create in their identity provider
// (USER_ONBOARDING_PLAN.md P1). Org-level, so the wave scope doesn't narrow it.
export async function usersNotInTarget(args: { waveId: unknown }): Promise<UserNotInTargetRow[]> {
  const ctx = await assetContext(args.waveId, 'access_management')
  const [rows, source] = await Promise.all([
    users.usersNotInTarget(ctx.rootId, ctx.sourceOrgId, ctx.targetOrgId),
    structure('source').catch(() => undefined)
  ])
  const bgName = new Map(source?.businessGroups.map((g) => [g.id, g.name]) ?? [])
  const join = (xs: string[]): string => [...new Set(xs.filter(Boolean))].join('; ')
  return rows.map((u) => {
    const a = u.access
    const federated = a?.identityProviders.length ? a.identityProviders.some((p) => p.federated) : u.isFederated
    return {
      email: u.email ?? '',
      username: u.username ?? '',
      first_name: u.firstName ?? '',
      last_name: u.lastName ?? '',
      identity_provider: join(a?.identityProviders.map((p) => p.name) ?? []),
      idp_user_name: join(a?.identityProviders.map((p) => p.idpUserName ?? '') ?? []),
      federated: federated === null || federated === undefined ? '' : federated ? 'yes' : 'no',
      teams: join(
        a?.teams.map((t) => `${t.name}${t.membershipType === 'maintainer' ? ' (maintainer)' : ''}${t.viaIdpGroups ? ' (via IdP group)' : ''}`) ?? []
      ),
      role_groups: join(a?.roleGroups.map((g) => `${bgName.get(g.bgId) ?? g.bgId} / ${g.name}`) ?? [])
    }
  })
}

// Discover's Identity providers card (USER_ONBOARDING_PLAN.md P3): each source provider and the target provider it is
// linked to, from the last Users sync. Org-level, like Users.
export async function identityProviderLinks(args: { waveId: unknown }): Promise<IdentityProviderLinks> {
  const ctx = await assetContext(args.waveId, 'access_management')
  const [source, target, saved, counts] = await Promise.all([
    idps.getIdentityProviders('source', ctx.sourceOrgId),
    idps.getIdentityProviders('target', ctx.targetOrgId),
    idps.getSavedLinks(ctx.sourceOrgId, ctx.targetOrgId),
    idps.sourceUsersByProvider(ctx.rootId)
  ])
  const rows = idps.resolveLinks(source.providers, target.providers, saved).map((r) => ({
    ...r,
    users: (counts.get(r.source.id) ?? 0) + (counts.get(`name:${r.source.name.toLowerCase()}`) ?? 0)
  }))
  return { rows, targetProviders: target.providers, syncedAt: source.syncedAt }
}

// targetProviderId: a target provider's id; null = Not in target; 'auto' = back to the same-name link.
export async function setIdentityProviderLink(args: { waveId: unknown; sourceProviderId: unknown; targetProviderId: unknown }): Promise<void> {
  const ctx = await assetContext(args.waveId, 'access_management', true)
  const sourceId = text(args.sourceProviderId, 'Source identity provider', MAX_ID)
  const [source, target] = await Promise.all([
    idps.getIdentityProviders('source', ctx.sourceOrgId),
    idps.getIdentityProviders('target', ctx.targetOrgId)
  ])
  const from = source.providers.find((p) => p.id === sourceId)
  if (!from) throw new Error('That identity provider is not in the source. Sync Discover first.')
  if (args.targetProviderId === 'auto') {
    await idps.clearLink(ctx.sourceOrgId, ctx.targetOrgId, sourceId)
    logInfo(`Identity providers: "${from.name}" set back to the same-name link`)
    return
  }
  let to: IdentityProvider | null = null
  if (args.targetProviderId !== null) {
    const targetId = text(args.targetProviderId, 'Target identity provider', MAX_ID)
    to = target.providers.find((p) => p.id === targetId) ?? null
    if (!to) throw new Error('That identity provider is not in the target. Sync Discover first.')
  }
  await idps.saveLink({ sourceOrgId: ctx.sourceOrgId, targetOrgId: ctx.targetOrgId, source: from, target: to, actor: currentActor() })
  logInfo(`Identity providers: "${from.name}" linked to ${to ? `"${to.name}"` : 'Not in target'}`)
}

// The details drawer's Target user panel (USER_ONBOARDING_PLAN.md P4): the target users with the same email, as the last
// Users sync found them, and which of them are chosen by hand for another source user.
export async function userMatch(args: { waveId: unknown; sourceUserId: unknown }): Promise<UserMatchView> {
  const ctx = await assetContext(args.waveId, 'access_management')
  const sourceUserId = text(args.sourceUserId, 'Source user', MAX_ID)
  const [m, taken] = await Promise.all([
    userPicks.getUserMatch(ctx.sourceOrgId, ctx.targetOrgId, sourceUserId),
    userPicks.pickedTargets(ctx.sourceOrgId, ctx.targetOrgId)
  ])
  const takenBy: Record<string, string> = {}
  for (const c of m?.match?.candidates ?? []) {
    const t = taken.get(c.id)
    if (t && t.sourceUserId !== sourceUserId) takenBy[c.id] = t.username
  }
  return { reconcileStatus: m?.reconcileStatus ?? null, detail: m?.detail ?? null, match: m?.match ?? null, takenBy }
}

// targetUserId: one of the panel's target users; null = "None of these" (invite a new user); 'clear' = back to the
// automatic match. Saved, then Users synced again so Discover shows the result.
export async function setUserTarget(args: { waveId: unknown; sourceUserId: unknown; targetUserId: unknown }): Promise<void> {
  const ctx = await assetContext(args.waveId, 'access_management', true)
  const sourceUserId = text(args.sourceUserId, 'Source user', MAX_ID)
  const m = await userPicks.getUserMatch(ctx.sourceOrgId, ctx.targetOrgId, sourceUserId)
  if (!m?.match) throw new Error('That user has no match from the last sync. Sync Discover first.')
  let label: string
  if (args.targetUserId === 'clear') {
    await userPicks.clearUserPick(ctx.sourceOrgId, ctx.targetOrgId, sourceUserId)
    label = 'back to the automatic match'
  } else if (args.targetUserId === null) {
    await userPicks.saveUserPick({ sourceOrgId: ctx.sourceOrgId, targetOrgId: ctx.targetOrgId, sourceUserId, target: null, actor: currentActor() })
    label = 'None of these (invite a new user)'
  } else {
    const targetUserId = text(args.targetUserId, 'Target user', MAX_ID)
    const target = m.match.candidates.find((c) => c.id === targetUserId)
    if (!target) throw new Error('That target user does not have this email in the last sync. Sync Discover first.')
    const held = (await userPicks.pickedTargets(ctx.sourceOrgId, ctx.targetOrgId)).get(targetUserId)
    if (held && held.sourceUserId !== sourceUserId) {
      throw new Error(`Target user ${target.username} is already chosen for source user ${held.username}. Change that one first.`)
    }
    await userPicks.saveUserPick({
      sourceOrgId: ctx.sourceOrgId,
      targetOrgId: ctx.targetOrgId,
      sourceUserId,
      target: { id: target.id, username: target.username },
      actor: currentActor()
    })
    label = `target user ${target.username}`
  }
  logInfo(`Users: source user ${sourceUserId} set to ${label}`)
  await withLogRun(logRunMeta('sync', 'access_management', ctx.waveId, 'users (target user chosen)'), async () => {
    const r = await reconcileCategory('access_management', 'users')
    logInfo(`Discover sync · ${moduleName('access_management')} users: ${r.status}; matched ${r.matchedCount}, pending ${r.pendingCount}, differs ${r.differsCount}`)
    await closeFollowUpsBySync('access_management')
  })
}

// Access Management Plan drawer: a business group create's request — name, parent and owner as the run sets them, and
// each entitlement the create sends, from the source with the user's saved changes and what the target parent has free.
export async function getBusinessGroupCreate(args: { waveId: unknown; bgId: unknown }): Promise<BgCreateView> {
  const ctx = await assetContext(args.waveId, 'access_management')
  const bgId = text(args.bgId, 'Business group id', MAX_ID)
  const [source, target, { orgIdMapping }, saved] = await Promise.all([
    structure('source'),
    structure('target'),
    bgMap(),
    planOptions.getPlanOptions(ctx.waveId, 'access_management')
  ])
  const bg = source.businessGroups.find((g) => g.id === bgId)
  if (!bg) throw new Error('That business group is not in the source. Sync Discover first.')
  const parentName = source.businessGroups.find((g) => g.id === bg.parentId)?.name ?? 'the root org'
  const targetParentId = bg.parentId ? orgIdMapping.get(bg.parentId) : undefined
  const overrides = ((saved.get(bgCreateKey(bgId)) ?? {}) as { entitlements?: BgCreateOverrides }).entitlements ?? {}
  // Live: the same org-detail read Discover and the run use.
  const sourceRaw = (await authedGet('source', `/accounts/api/organizations/${bgId}`)) as Record<string, unknown>
  let parentRaw: Record<string, unknown> | undefined
  let parentReadError: string | undefined
  if (targetParentId) {
    try {
      parentRaw = (await authedGet('target', `/accounts/api/organizations/${targetParentId}`)) as Record<string, unknown>
    } catch (err) {
      parentReadError = (err as Error).message
    }
  }
  const free = (path: string): number | undefined => {
    if (!parentRaw || !path.endsWith('.assigned')) return undefined
    const base = path.slice(0, -'.assigned'.length)
    const assigned = getPath(parentRaw, `entitlements.${base}.assigned`)
    const given = getPath(parentRaw, `entitlements.${base}.reassigned`)
    if (typeof assigned !== 'number') return undefined
    return Math.round((assigned - (typeof given === 'number' ? given : 0)) * 100) / 100
  }
  return {
    name: bg.name,
    sourcePath: placeName(source, { org: bgId }),
    parent: targetParentId
      ? { name: placeName(target, { org: targetParentId }), inTarget: true }
      : {
          name: parentName,
          inTarget: false,
          note: "Not in the target yet: it's created earlier in this run, and has what its own step gives it."
        },
    owner: requireSession('target').username,
    fields: BG_CREATE_ENTITLEMENTS.map((f) => ({
      ...f,
      source: sourceEntitlementValue(sourceRaw, f),
      ...(f.path in overrides ? { saved: overrides[f.path] } : {}),
      ...(free(f.path) !== undefined ? { parentFree: free(f.path) } : {})
    })),
    ...(parentReadError ? { parentReadError } : {})
  }
}

// Saves the entitlement values to send instead of the source's; null clears them (back to the source).
export async function setBusinessGroupCreate(args: { waveId: unknown; bgId: unknown; entitlements: unknown }): Promise<void> {
  const ctx = await assetContext(args.waveId, 'access_management', true)
  const bgId = text(args.bgId, 'Business group id', MAX_ID)
  if (!(await structure('source')).businessGroups.some((g) => g.id === bgId)) throw new Error('That business group is not in the source')
  let options: Record<string, unknown> | null = null
  if (args.entitlements !== null && args.entitlements !== undefined) {
    if (typeof args.entitlements !== 'object' || Array.isArray(args.entitlements)) throw new Error('Invalid entitlements')
    const out: BgCreateOverrides = {}
    for (const [path, value] of Object.entries(args.entitlements as Record<string, unknown>)) {
      const field = BG_CREATE_ENTITLEMENTS.find((f) => f.path === path)
      if (!field) throw new Error(`${path.slice(0, 60)} isn't sent in a business group create`)
      if (field.kind === 'boolean') {
        if (typeof value !== 'boolean') throw new Error(`${field.label} must be yes or no`)
      } else if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 100000 || (!field.decimals && !Number.isInteger(value))) {
        throw new Error(`${field.label} must be ${field.decimals ? 'a number' : 'a whole number'}, 0 or more`)
      }
      out[path] = value as number | boolean
    }
    if (Object.keys(out).length) options = { entitlements: out }
  }
  await planOptions.setPlanOptions({ waveId: ctx.waveId, module: 'access_management', objectKey: bgCreateKey(bgId), options, actor: currentActor() })
  await waves.touchWave(ctx.waveId)
  const wave = await ownWave(ctx.waveId)
  logInfo(`Plan options saved · ${where(wave, 'access_management')}: business group ${bgId} create ${options ? `(${Object.keys(options.entitlements as object).length} entitlement(s) changed)` : 'back to the source values'}`)
}

// The selected apps' target business groups and where each can deploy:
// read once per session (deployTargetsFor), so opening the Plan is cheap.
export async function runtimePlanLookups(args: { waveId: unknown; refresh?: unknown }): Promise<RuntimePlanLookups> {
  const ctx = await assetContext(args.waveId, 'runtime_manager')
  const [{ rows }, bgs, envs] = await Promise.all([assets.selectedForPlan(ctx), bgMap(), envMap()])
  // Collect all target envIds per target bgId so every hybrid server visible
  // from any of the wave's environments appears in the picker.
  const targetBgs = new Map<string, { name: string; envIds: Set<string> }>()
  for (const r of rows) {
    const t = bgs.targetFor.get(r.bgId)
    if (!t) continue
    const entry = targetBgs.get(t.id) ?? { name: t.name, envIds: new Set() }
    const envId = envs.get(`${r.bgId}:${r.envId}`)
    if (envId) entry.envIds.add(envId)
    targetBgs.set(t.id, entry)
  }
  return {
    targetBgs: await Promise.all(
      [...targetBgs].map(async ([bgId, { name, envIds }]) => {
        try {
          // Fetch targets for each env in parallel, then merge by id so hybrid
          // servers from all environments appear in the picker exactly once.
          const refresh = args.refresh === true
          const envIdList = [...envIds]
          const results = await Promise.all(
            envIdList.length > 0
              ? envIdList.map((envId) => deployTargetsFor(bgId, { refresh, envId }))
              : [deployTargetsFor(bgId, { refresh })]
          )
          const byId = new Map<string, import('../anypoint/runtimeDeploy').DeployTarget>()
          for (const list of results) for (const t of list) byId.set(t.id, t)
          return { id: bgId, name, targets: [...byId.values()] }
        } catch (err) {
          return { id: bgId, name, targets: [], error: (err as Error).message }
        }
      })
    )
  }
}

// Protected property values (W7-3): kept in main's memory only; the renderer
// gets the names back, never a value.
export async function setRuntimeSecureValues(args: { waveId: unknown; objectId: unknown; values: unknown }): Promise<string[]> {
  const ctx = await assetContext(args.waveId, 'runtime_manager', true)
  const objectId = await runtimeAppInScope(ctx, args.objectId)
  if (!args.values || typeof args.values !== 'object' || Array.isArray(args.values)) throw new Error('Invalid values')
  const entries = Object.entries(args.values as Record<string, unknown>)
  if (entries.length > MAX_PROPERTIES) throw new Error(`At most ${MAX_PROPERTIES} values`)
  const values: Record<string, string> = {}
  for (const [k, v] of entries) {
    if (!PROPERTY_NAME.test(k)) throw new Error('Invalid property name')
    if (typeof v !== 'string' || v.length > MAX_VALUE) throw new Error('Invalid value')
    values[k] = v
  }
  const held = setSecureValues(ctx.waveId, objectId, values)
  logInfo(`Protected values held in memory for app ${objectId.split('/').pop()}: ${held.length}`)
  return held
}

export async function getRuntimeSecureNames(args: { waveId: unknown }): Promise<Record<string, string[]>> {
  const wave = await ownWave(args.waveId)
  return secureNames(wave.id)
}

// Plans are built and run here for Access Management (W-4d…e) and Exchange
// (W-5b…c), API Manager (W-6b…c) and Anypoint MQ (W-7a2…a3); the
// other modules still plan and run in the renderer. Network Configurations is
// discovery-only: its setup needs work outside Anypoint, so the guide walks through it.
function planModule(module: unknown): WorkspaceModule {
  const m = moduleArg(module)
  if (m === 'access_management' || m === 'exchange' || m === 'api_manager' || m === 'anypoint_mq' || m === 'runtime_manager') return m
  if (m === 'network_configurations') throw new Error('Network Configurations is discovery-only: nothing is planned or run in the target')
  throw new Error(`Plans aren't built here for ${m} yet`)
}

// The plan's inputs as they stand now, to tell whether a saved plan is out of date.
async function currentPlanInputs(ctx: AssetContext): Promise<{ signature: string; version: string; outsideScope: number }> {
  if (ctx.module === 'exchange') return exchangePlanInputs(ctx)
  if (ctx.module === 'api_manager') return apiManagerPlanInputs(ctx)
  // Catalog only, so building the whole plan is cheap.
  if (ctx.module === 'anypoint_mq') return buildMqPlan(ctx)
  // Database only: the live reads are Build plan's.
  if (ctx.module === 'runtime_manager') return runtimePlanInputs(ctx)
  return buildAccessManagementPlan(ctx)
}

export async function getPlan(args: { waveId: unknown; module: unknown }): Promise<PlanView | null> {
  const wave = await ownWave(args.waveId)
  const module = moduleArg(args.module)
  const plan = await plans.getCurrentPlan(wave.id, module)
  if (!plan) return null
  const items = await plans.getPlanItems(plan.id)
  if (module !== 'access_management' && module !== 'exchange' && module !== 'api_manager' && module !== 'anypoint_mq' && module !== 'runtime_manager') {
    return { plan, items, outOfDate: false, outsideScope: 0 }
  }
  const current = await currentPlanInputs(await assetContext(wave.id, module))
  return {
    plan,
    items,
    outOfDate: current.signature !== plan.signature || current.version !== plan.catalogVersion,
    outsideScope: current.outsideScope
  }
}

// Builds the plan from the wave's selection and saves it, superseding the
// previous one.
export function buildPlan(args: { waveId: unknown; module: unknown }): Promise<PlanView> {
  return withLogRun(logRunMeta('plan', args.module, args.waveId), () => buildPlanOnce(args))
}

async function buildPlanOnce(args: { waveId: unknown; module: unknown }): Promise<PlanView> {
  const module = planModule(args.module)
  if (module === 'api_manager' && apiManagerRunActive()) throw new Error('API Manager Execute is running. Re-plan when it finishes.')
  if (module === 'anypoint_mq' && mqRunActive()) throw new Error('Anypoint MQ Execute is running. Re-plan when it finishes.')
  if (module === 'runtime_manager' && runtimeRunActive()) throw new Error('Runtime Manager Execute is running. Re-plan when it finishes.')
  if (module === 'access_management' && activeRunId() !== null) throw new Error('Access Management Execute is running. Re-plan when it finishes.')
  if (module === 'exchange' && exchangeRunActive()) throw new Error('Exchange Execute is running. Re-plan when it finishes.')
  const ctx = await assetContext(args.waveId, module, true)
  const wave = await ownWave(ctx.waveId)
  const previous = await plans.getCurrentPlan(ctx.waveId, module)
  const selected = await selection.getSelection(ctx.waveId, module)
  logInfo(
    `${previous ? `Re-plan (supersedes plan #${previous.id})` : 'Build plan'} · ${where(wave, module)}: ${selectionText(selected)}`
  )
  const built =
    module === 'exchange'
      ? await buildExchangePlan(ctx)
      : module === 'api_manager'
        ? await buildApiManagerPlan(ctx)
        : module === 'anypoint_mq'
          ? await buildMqPlan(ctx)
          : module === 'runtime_manager'
            ? await buildRuntimePlan(ctx)
            : await buildAccessManagementPlan(ctx)
  if (built.items.length === 0) throw new Error('Nothing selected in the wave\'s scope. Select objects in Discover first.')
  const planId = await plans.savePlan({
    waveId: ctx.waveId,
    module,
    signature: built.signature,
    catalogVersion: built.version,
    createdBy: currentActor(),
    items: built.items
  })
  await waves.touchWave(ctx.waveId)
  const plan = await plans.getPlan(planId)
  if (!plan) throw new Error('Plan not saved')
  const outside = built.outsideScope ? `; ${built.outsideScope} selected outside the wave scope (left out)` : ''
  logInfo(`Plan #${planId} built · ${where(wave, module)}: ${built.items.length} step(s) (${countText(built.items, (i) => i.action)})${outside}`)
  return { plan, items: built.items, outOfDate: false, outsideScope: built.outsideScope }
}

// Starts Execute on the wave's current plan and returns at once; the
// renderer follows it with getLatestRun.
// True while any module's Execute is running in this process. Every run uses
// both orgs, so neither may sign out until it ends (BROWSER_LOGIN_PLAN.md §4.5).
export function anyRunActive(): boolean {
  return (
    activeRunId() !== null || exchangeRunActive() || apiManagerRunActive() || mqRunActive() || runtimeRunActive()
  )
}

export async function executePlan(args: { waveId: unknown; module: unknown }): Promise<RunSummary> {
  const module = planModule(args.module)
  await writableWave(args.waveId)
  const view = await getPlan({ waveId: args.waveId, module })
  if (!view) throw new Error('Build the plan first')
  if (view.outOfDate) throw new Error('The plan is out of date. Re-plan first.')
  if (!view.items.some((i) => i.action === 'create' || i.action === 'update')) {
    throw new Error('Nothing to create or update')
  }
  const runArgs = {
    planId: view.plan.id,
    waveId: view.plan.waveId,
    items: view.items,
    sourceOrgId: orgPair().sourceOrgId,
    actor: currentActor()
  }
  if (module === 'runtime_manager') {
    // W7-3: every protected value is entered before the run starts.
    const missing = missingSecureValues(view.plan.waveId, view.items)
    if (missing.length) throw new Error(`Enter the protected values first (open the app's step in Plan): ${missing.join('; ')}`)
  }
  const runId =
    module === 'api_manager'
      ? await startApiManagerRun({ ...runArgs, ctx: await assetContext(view.plan.waveId, module) })
      : module === 'runtime_manager'
        ? await startRuntimeRun({ ...runArgs, targetOrgId: (await assetContext(view.plan.waveId, module)).targetOrgId })
        : await (module === 'exchange' ? startExchangeRun : module === 'anypoint_mq' ? startMqRun : startAccessManagementRun)(runArgs)
  await waves.touchWave(view.plan.waveId)
  const [run] = await runs.listRuns(view.plan.id)
  if (!run || run.id !== runId) throw new Error('Run not started')
  const wave = await ownWave(view.plan.waveId)
  logInfo(`Execute run #${runId} started · ${where(wave, module)}: plan #${view.plan.id}, ${view.items.length} step(s) (${countText(view.items, (i) => i.action)})`)
  return run
}

// A screen opened (RUN_LOGS_PLAN.md §2.7): one line with the state it shows, so the
// session log reads as the user's path (Discover → Plan → Execute → Report).
const VIEW_STAGES = ['discover', 'setup', 'plan', 'execute', 'report'] as const

export async function logView(args: { waveId: unknown; module?: unknown; stage?: unknown }): Promise<void> {
  const wave = await ownWave(args.waveId)
  if (args.module === undefined) {
    logInfo(`Opened Overview · ${waveText(wave)}`)
    return
  }
  const module = moduleArg(args.module)
  const stage = VIEW_STAGES.find((s) => s === args.stage)
  if (!stage) throw new Error('Invalid stage')
  const label = stage === 'setup' ? 'Set up' : `${stage[0].toUpperCase()}${stage.slice(1)}`
  let state: string
  if (stage === 'discover') {
    state = selectionText(await selection.getSelection(wave.id, module))
  } else if (stage === 'setup') {
    const { view } = await networkSetupObject(wave.id)
    state = view.object
      ? `${view.object.name}; ${view.steps.length ? countText(view.steps, (s) => s.status) : 'no step saved yet'}`
      : 'nothing picked'
  } else {
    const view = await getPlan({ waveId: wave.id, module })
    const [run] = view ? await runs.listRuns(view.plan.id) : []
    const planText = view
      ? `plan #${view.plan.id} ${view.plan.status}${view.outOfDate ? ' (out of date, re-plan)' : ''}: ${countText(view.items, (i) => i.action)}`
      : 'no plan built'
    const runText = run ? `; last run #${run.id} ${run.status}` : '; not run yet'
    state =
      stage === 'plan'
        ? `${selectionText(await selection.getSelection(wave.id, module))}; ${planText}`
        : `${planText}${runText}`
  }
  logInfo(`Opened ${moduleName(module)} ${label} · ${waveText(wave)}: ${state}`)
}

// Stop (EXECUTE_STOP_PLAN.md): the run finishes the step in progress, doesn't
// start the rest, and ends 'stopped'. Nothing done is rolled back.
export async function stopRun(args: { runId: unknown }): Promise<void> {
  const run = await runs.getRun(id(args.runId, 'run id'))
  const plan = run && (await plans.getPlan(run.planId))
  if (!run || !plan) throw new Error('Run not found')
  const wave = await ownWave(plan.waveId)
  if (run.status !== 'running') throw new Error('The run has already finished')
  if (stopRequestedBy(run.id)) return
  const actor = currentActor()
  requestStop(run.id, actor)
  logInfo(`Execute run #${run.id} stop requested by ${actor} · ${where(wave, plan.module)}: the step in progress finishes, the rest won't run`)
}

// A module's Execute abort: ifStale when nobody holds the run's lock, abort when the caller knows nobody runs it.
// Both write the follow-ups of the steps the run got through (F52).
function runAborter(module: WorkspaceModule): { ifStale: (runId: number, sourceOrgId: string) => Promise<boolean>; abort: (runId: number) => Promise<void> } {
  switch (module) {
    case 'exchange':
      return { ifStale: abortExchangeRunIfStale, abort: abortExchangeRun }
    case 'api_manager':
      return { ifStale: abortApiManagerRunIfStale, abort: abortApiManagerRun }
    case 'anypoint_mq':
      return { ifStale: abortMqRunIfStale, abort: abortMqRun }
    case 'runtime_manager':
      return { ifStale: abortRuntimeRunIfStale, abort: abortRuntimeRun }
    case 'network_configurations':
      // No network run starts any more, so one still 'running' is from an older version that quit mid-run:
      // it is marked aborted, and its follow-ups stay as that run left them.
      return {
        ifStale: async (runId) => {
          await abortStaleRun(runId, async () => undefined)
          return true
        },
        abort: (runId) => abortStaleRun(runId, async () => undefined)
      }
    default:
      return { ifStale: abortIfStale, abort: abortAccessManagementRun }
  }
}

// At startup, once the database is open: the runs the last session left running (a quit or crash) are aborted and
// their follow-ups written (F52). Nothing runs yet, and the database's startup sweep cleared every lock.
export async function abortInterruptedRuns(): Promise<void> {
  let left: { id: number; module: WorkspaceModule }[]
  try {
    left = await runs.listRunningRuns()
  } catch (err) {
    logError(`Execute — interrupted runs not checked: ${(err as Error).message}`)
    return
  }
  for (const r of left) await runAborter(r.module).abort(r.id)
  if (left.length) logInfo(`Execute — ${left.length} run(s) left running by the last session marked aborted, with follow-ups for the steps they got through`)
}

export async function getLatestRun(args: {
  planId: unknown
}): Promise<{ run: RunSummary; items: RunItem[]; stopping: boolean } | null> {
  const plan = await plans.getPlan(id(args.planId, 'plan id'))
  if (!plan) return null
  const wave = await ownWave(plan.waveId)
  let [run] = await runs.listRuns(plan.id)
  if (!run) return null
  // Left running by a quit or crash: shown as aborted so it can be re-run.
  if (run.status === 'running' && (await runAborter(plan.module).ifStale(run.id, wave.sourceOrgId))) [run] = await runs.listRuns(plan.id)
  return { run, items: await runs.getRunItems(run.id), stopping: run.status === 'running' && !!stopRequestedBy(run.id) }
}

// Report (W-4f): the wave's runs for one module, each object's latest
// outcome, and the module's follow-ups (open and resolved).
export async function getReport(args: { waveId: unknown; module: unknown }): Promise<ModuleReport> {
  const wave = await ownWave(args.waveId)
  const module = moduleArg(args.module)
  let { runs: list, rows } = await runs.listWaveRuns(wave.id, module)
  // F52: a run left running by a quit or crash is aborted here too, with its follow-ups, so Report shows every run.
  let aborted = false
  for (const run of list) {
    if (run.status === 'running' && (await runAborter(module).ifStale(run.id, wave.sourceOrgId))) aborted = true
  }
  if (aborted) ({ runs: list, rows } = await runs.listWaveRuns(wave.id, module))
  const follow = await followUps.listFollowUps(wave.id, { module, includeResolved: true })
  return {
    runs: list.map((run) => ({ run, rows: rows.filter((r) => r.runId === run.id) })),
    latest: latestPerStep(rows),
    followUps: follow
  }
}

// Rows are newest run first: a step's first non-skipped row is its
// latest real outcome; a skip only counts if nothing else ran.
function latestPerStep(rows: ReportRow[]): ReportRow[] {
  const latest = new Map<string, ReportRow>()
  for (const r of rows) {
    const key = `${r.category}:${r.sourceObjectId}`
    const seen = latest.get(key)
    if (!seen || (seen.status === 'skipped' && r.status !== 'skipped' && r.status !== 'running')) latest.set(key, r)
  }
  return [...latest.values()]
}

// An API Manager "API group" step covers the group's instances in the envs it lists (params.envs, "bg/env"):
// the in-scope group instance rows there named after the group.
function apiGroupRows(step: { name: string | null; envs: unknown }, objects: { category: string; objectId: string; name: string }[]): string[] {
  const group = (step.name ?? '').split(' — ')[0].replace(/^API group /, '')
  const envs = Array.isArray(step.envs) ? step.envs.map(String) : []
  if (!group || envs.length === 0) return []
  return objects
    .filter((o) => o.category === 'group_instances' && envs.some((e) => o.objectId.startsWith(`${e}/`)))
    .filter((o) => o.name === group || o.name.startsWith(`${group} `))
    .map((o) => `${o.category} ${o.objectId}`)
}

// Consolidated report (F55): Discover's rows in the wave's scope with their state from the last sync, and every
// step the current plan or the wave's runs have on each (its own step and its parts'). Read from the stored tables only.
export async function getConsolidatedReport(args: { waveId: unknown; module: unknown }): Promise<ConsolidatedReport> {
  const ctx = await assetContext(args.waveId, args.module)
  const [objects, { runs: runList, rows }, open, plan] = await Promise.all([
    assets.consolidatedAssets(ctx),
    runs.listWaveRuns(ctx.waveId, ctx.module),
    followUps.listFollowUps(ctx.waveId, { module: ctx.module }),
    plans.getCurrentPlan(ctx.waveId, ctx.module)
  ])
  const planned = plan ? await plans.getPlanItems(plan.id) : []
  const stepKey = (s: { category: string; sourceObjectId: string }): string => `${s.category}:${s.sourceObjectId}`
  const ran = new Map(latestPerStep(rows).map((r) => [stepKey(r), r]))
  const result = (r: ReportRow | undefined): ConsolidatedStep['run'] =>
    r ? { runId: r.runId, status: r.status, targetObjectId: r.targetObjectId, message: r.message, finishedAt: r.finishedAt } : null
  // The current plan's steps in plan order, then steps only past runs had (their plan's params, for API groups).
  const steps: { step: ConsolidatedStep; params: Record<string, unknown> }[] = planned.map((p) => ({
    step: { category: p.category, sourceObjectId: p.sourceObjectId, name: p.name, action: p.action, reason: p.reason, inCurrentPlan: true, run: result(ran.get(stepKey(p))) },
    params: p.params
  }))
  const inPlan = new Set(planned.map(stepKey))
  const pastOnly = [...ran.values()].filter((r) => !inPlan.has(stepKey(r)))
  const groupPlans = [...new Set(pastOnly.filter((r) => r.category === 'api_group').map((r) => runList.find((x) => x.id === r.runId)?.planId))]
  const pastParams = new Map<string, Record<string, unknown>>()
  for (const id of groupPlans) {
    if (id !== undefined) for (const p of await plans.getPlanItems(id)) pastParams.set(stepKey(p), p.params)
  }
  for (const r of pastOnly) {
    steps.push({
      step: { category: r.category, sourceObjectId: r.sourceObjectId, name: r.name, action: r.action, reason: null, inCurrentPlan: false, run: result(r) },
      params: pastParams.get(stepKey(r)) ?? {}
    })
  }

  const rowKeys = new Set(objects.map((o) => `${o.category} ${o.objectId}`))
  const own = new Map<string, ConsolidatedStep>()
  const parts = new Map<string, ConsolidatedStep[]>()
  const otherSteps: ConsolidatedStep[] = []
  const addPart = (key: string, s: ConsolidatedStep): void => {
    parts.set(key, [...(parts.get(key) ?? []), s])
  }
  for (const { step: s, params } of steps) {
    const k = discoverKey(ctx.module, s.category, s.sourceObjectId)
    const key = `${k.category} ${k.objectId}`
    if (k.link === 'none' || !rowKeys.has(key)) {
      const groups = ctx.module === 'api_manager' && s.category === 'api_group' ? apiGroupRows({ name: s.name, envs: params.envs }, objects) : []
      if (groups.length) groups.forEach((g) => addPart(g, s))
      else otherSteps.push(s)
      continue
    }
    if (k.link === 'parent') {
      addPart(key, s)
      continue
    }
    // Exchange: several version steps on one asset; the current plan's, else the newest run's, is its own step.
    const seen = own.get(key)
    const newer = !seen || (s.inCurrentPlan && !seen.inCurrentPlan) || (s.inCurrentPlan === seen.inCurrentPlan && (s.run?.runId ?? 0) > (seen.run?.runId ?? 0))
    if (newer) {
      if (seen) addPart(key, seen)
      own.set(key, s)
    } else addPart(key, s)
  }
  const notes = new Map<string, string[]>()
  for (const f of open) {
    if (!f.discover) continue
    const key = `${f.discover.category} ${f.discover.objectId}`
    notes.set(key, [...(notes.get(key) ?? []), `${followUpKindLabel(f.reason)}: ${f.whatToDo}`])
  }
  return {
    generatedAt: new Date().toISOString(),
    rows: objects.map((o) => {
      const key = `${o.category} ${o.objectId}`
      return { ...o, step: own.get(key) ?? null, parts: parts.get(key) ?? [], followUpNotes: notes.get(key) ?? [] }
    }),
    otherSteps
  }
}

export async function listFollowUps(args: {
  waveId: unknown
  module?: unknown
  includeResolved?: unknown
}): Promise<FollowUp[]> {
  const wave = await ownWave(args.waveId)
  return followUps.listFollowUps(wave.id, {
    module: args.module === undefined ? undefined : moduleArg(args.module),
    includeResolved: args.includeResolved === true
  })
}

// Resolve by hand: the reason is required, stored with the follow-up and its history, and logged.
export async function resolveFollowUp(args: { followUpId: unknown; note: unknown }): Promise<void> {
  const followUp = await followUps.getFollowUp(id(args.followUpId, 'follow-up id'))
  if (!followUp) throw new Error('Follow-up not found')
  const wave = await ownWave(followUp.waveId)
  const note = text(args.note, 'Reason for resolving', MAX_RESOLUTION_NOTE)
  if (!(await followUps.resolveFollowUp(followUp.id, currentActor(), note))) throw new Error('Follow-up is already resolved')
  logInfo(
    `Follow-up #${followUp.id} resolved · ${where(wave, followUp.module)}: ${followUp.category} ${followUp.sourceObjectId} ` +
      `(${followUpKindLabel(followUp.reason)}), was "${followUp.whatToDo}"; reason: "${note}"`
  )
}

// ---- Run logs (RUN_LOGS_PLAN.md §2.5) -----------------------------------------
// Read only. Stored text is already redacted; nothing here re-reads Anypoint.

function optionalInt(v: unknown, what: string): number | undefined {
  if (v === undefined || v === null || v === '') return undefined
  const n = Number(v)
  if (!Number.isSafeInteger(n) || n < 0) throw new Error(`Invalid ${what}`)
  return n
}

function optionalText(v: unknown, what: string, max: number): string | undefined {
  return v === undefined || v === null || v === '' ? undefined : text(v, what, max)
}

// A log the signed-in user may read, and the log runs it is made of: a login session
// is itself plus its runs (any org pair: the session is the user's own history); a run
// logged before sessions were linked stands alone and is read through its wave.
async function readableLog(logRunId: unknown): Promise<{ run: LogRunSummary; runIds: number[] }> {
  const run = await logRuns.getLogRun(id(logRunId, 'log run id'))
  if (!run) throw new Error('Log not found')
  if (run.kind === 'session') {
    orgPair()
    return { run, runIds: await logRuns.sessionRunIds(run.id) }
  }
  if (run.waveId !== null) await ownWave(run.waveId)
  else orgPair()
  return { run, runIds: [run.id] }
}

export async function listSessionLogs(args: { offset?: unknown; limit?: unknown; search?: unknown }): Promise<{ rows: LoginSession[]; total: number }> {
  orgPair()
  const limit = Math.min(optionalInt(args.limit, 'limit') ?? 20, 100)
  return logRuns.listLoginSessions(optionalInt(args.offset, 'offset') ?? 0, limit, optionalText(args.search, 'Search', 200))
}

function logFilters(args: Record<string, unknown>): LogEntryFilters {
  const level = args.level === 'info' || args.level === 'error' ? args.level : undefined
  if (args.level !== undefined && args.level !== '' && !level) throw new Error('Invalid level')
  return {
    stage: optionalInt(args.stage, 'stage'),
    level,
    planSeq: optionalInt(args.planSeq, 'plan step'),
    object: optionalText(args.object, 'Object', MAX_ID),
    httpStatus: optionalInt(args.httpStatus, 'HTTP status'),
    search: optionalText(args.search, 'Search', 200)
  }
}

// The stage filter narrows a session's log to one of its runs.
function stageRunIds(runIds: number[], filters: LogEntryFilters): number[] {
  if (filters.stage === undefined) return runIds
  if (!runIds.includes(filters.stage)) throw new Error('That stage is not part of this log')
  return [filters.stage]
}

export async function logEntries(args: {
  logRunId: unknown
  stage?: unknown
  level?: unknown
  planSeq?: unknown
  object?: unknown
  httpStatus?: unknown
  search?: unknown
  offset?: unknown
  limit?: unknown
}): Promise<LogEntryPage> {
  const { runIds } = await readableLog(args.logRunId)
  const filters = logFilters(args)
  const limit = Math.min(optionalInt(args.limit, 'limit') ?? LOG_PAGE_SIZE, 500)
  return logRuns.listLogEntries(stageRunIds(runIds, filters), filters, optionalInt(args.offset, 'offset') ?? 0, limit)
}

// CSV cell: quoted, and a leading = + - @ is neutralised so spreadsheets don't run it as a formula.
function csvCell(v: unknown): string {
  let s = v === null || v === undefined ? '' : String(v)
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`
  return `"${s.replace(/"/g, '""')}"`
}

const CSV_COLUMNS: (keyof LogEntryRow)[] = [
  'ts', 'logRunId', 'level', 'orgLabel', 'method', 'path', 'httpStatus', 'durationMs', 'retries', 'planSeq', 'category', 'sourceObjectId', 'message'
]

// The whole log (a session with all its runs) as a file body, built from the stored (redacted) rows.
// JSONL starts with the session header, then one line per run (stage) header.
export async function exportLog(args: { logRunId: unknown; format: unknown }): Promise<{ fileName: string; body: string }> {
  const { run, runIds } = await readableLog(args.logRunId)
  if (args.format !== 'jsonl' && args.format !== 'csv') throw new Error('Format must be jsonl or csv')
  const lines: string[] = [CSV_COLUMNS.map(csvCell).join(',')]
  if (args.format === 'jsonl') {
    lines[0] = JSON.stringify({ logRun: run })
    for (const stageId of runIds.slice(1)) lines.push(JSON.stringify({ stage: await logRuns.getLogRun(stageId) }))
  }
  for await (const page of logRuns.allLogEntries(runIds)) {
    for (const e of page) lines.push(args.format === 'jsonl' ? JSON.stringify(e) : CSV_COLUMNS.map((c) => csvCell(e[c])).join(','))
  }
  const day = run.startedAt.slice(0, 10)
  const name = run.kind === 'session' ? `session-log-${run.id}` : `run-log-${run.id}-${run.kind}-${run.module}`
  return { fileName: `${name}-${day}.${args.format}`, body: lines.join('\n') + '\n' }
}

export async function followUpHistory(args: { followUpId: unknown }): Promise<FollowUpHistoryEntry[]> {
  const followUp = await followUps.getFollowUp(id(args.followUpId, 'follow-up id'))
  if (!followUp) throw new Error('Follow-up not found')
  await ownWave(followUp.waveId)
  return followUps.listFollowUpHistory(followUp.id)
}
