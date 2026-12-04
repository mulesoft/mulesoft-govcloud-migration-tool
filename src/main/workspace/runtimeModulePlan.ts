/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { createHash } from 'crypto'
import { getRuntimeAppProperties, type RuntimeAppDeployment } from '../anypoint/runtimeApps'
import type { DeployTarget } from '../anypoint/runtimeDeploy'
import { bgMap, envMap, structure } from '../catalog/structure'
import { selectedForPlan, type AssetContext, type PlanSourceRow } from '../db/repositories/assets'
import { getCatalogObjects, getCatalogObjectsById, type CatalogObjectRow } from '../db/repositories/catalog'
import { getObjectMigrationMappingsForCategory } from '../db/repositories/objectMigrationMapping'
import { getPlanOptions } from '../db/repositories/planOptions'
import { listRuntimeAppArtifacts } from '../db/repositories/runtimeAppArtifacts'
import { MQ_CATEGORIES } from '../mq/mqSync'
import type { JarAnalysis } from '../runtime/analyzeJar'
import { apiBindings, runtimeRef } from '../runtime/runtimeDetail'
import { deployTargetsFor } from '../runtime/runtimeDeployTargets'
import { RUNTIME_CATEGORY, suggestRuntimeName } from '../runtime/runtimeSync'
import type {
  PlanAction,
  PlanBlocker,
  PlanItem,
  RuntimeAppOptions,
  RuntimeDestinationOptions,
  RuntimePlanOptions
} from '../../shared/workspaceTypes'
import type { BuiltPlan } from './accessManagementPlan'

// Runtime Manager Plan (MIGRATION_WORKSPACE_PLAN.md §9.1 W-7b2). Its inputs
// come from the database only: the wave's selected apps, the last sync's source and
// target apps, the business group / environment pairing, the stored JAR
// analyses, the target's Anypoint MQ and Exchange catalog, and the saved
// destination options (W7-4). Build plan then reads, for each app that will
// deploy only (at most 4 at a time), its deployment once (properties, size,
// runtime), and the target business group's spaces and fabrics once per
// session. One step per app: skip when the target environment already has its
// counterpart (the one recorded at deploy, else an app with its target name;
// last sync, Execute checks again), blocked when
// its environment isn't in the target, no destination is picked, or an API
// instance, MQ destination or private Exchange asset it uses isn't migrated
// yet; else create. Protected values are never read: only their names go in
// the step, and the user enters them (held in main's memory, W7-3).

const MODULE = 'runtime_manager'
const LIVE_CONCURRENCY = 4
const APP_NAME = /^[a-z0-9][a-z0-9-]{1,41}$/
const VERSION = /^\d+\.\d+\.\d+(-[A-Za-z0-9.]+)?$/
const PLATFORM_LABEL: Record<string, string> = { cloudhub1: 'CloudHub 1.0', cloudhub2: 'CloudHub 2.0' }
const RTF_DEFAULTS = { cpuReserved: '500m', cpuLimit: '1000m', memoryReserved: '1000Mi' }

const sha = (v: unknown): string => createHash('sha256').update(JSON.stringify(v)).digest('hex')

interface Env {
  where: string
  targetBgId?: string
  targetBgName?: string
  targetEnvId?: string
  blocked?: string
  source: Map<string, CatalogObjectRow>
  // The target env's apps by name and by id (last sync).
  targetApps: Map<string, CatalogObjectRow>
  targetById: Map<string, CatalogObjectRow>
  // The target env's MQ queue and exchange ids (last sync), any region.
  mqIds: Set<string>
  // appId → its latest stored JAR analysis.
  analyses: Map<string, { sha256: string; analysis: JarAnalysis }>
}

export interface RuntimePlanInputs {
  rows: PlanSourceRow[]
  outsideScope: number
  options: RuntimePlanOptions
  envs: Map<string, Env>
  // "targetBgId/assetId" → the target Exchange catalog's versions.
  exchange: Map<string, string[]>
  // source BG id → target BG id.
  targetBgFor: Map<string, string>
  // source app id → its recorded counterpart (object_migration_mapping).
  recorded: Map<string, { id?: string; name?: string }>
  signature: string
  version: string
}

const envKey = (bgId: string, envId: string): string => `${bgId}/${envId}`

export function readRuntimeOptions(saved: Map<string, unknown>): RuntimePlanOptions {
  const apps: Record<string, RuntimeAppOptions> = {}
  for (const [k, v] of saved) if (k !== '') apps[k] = v as RuntimeAppOptions
  return { defaults: (saved.get('') ?? {}) as RuntimeDestinationOptions, apps }
}

// The Plan's inputs, from the database only: also what getPlan compares to tell a stale plan.
export async function runtimePlanInputs(ctx: AssetContext): Promise<RuntimePlanInputs> {
  const [{ rows: all, outsideScope }, saved] = await Promise.all([selectedForPlan(ctx), getPlanOptions(ctx.waveId, MODULE)])
  const rows = all.filter((r) => r.category === RUNTIME_CATEGORY && r.envId)
  const options = readRuntimeOptions(saved)
  const [s, bgs, envs, mappings] = await Promise.all([
    structure('source'),
    bgMap(),
    envMap(),
    getObjectMigrationMappingsForCategory(ctx.sourceOrgId, ctx.targetOrgId, RUNTIME_CATEGORY)
  ])
  // Source app → the counterpart recorded at deploy (or by the last sync): its id, else its name.
  const recorded = new Map(mappings.map((m) => [m.sourceObjectId, { id: m.targetObjectId ?? undefined, name: m.matchKey ?? undefined }]))
  const out = new Map<string, Env>()
  for (const key of [...new Set(rows.map((r) => envKey(r.bgId, r.envId!)))]) {
    const [bgId, envId] = key.split('/')
    const targetBg = bgs.targetFor.get(bgId)
    const targetEnvId = targetBg ? envs.get(`${bgId}:${envId}`) : undefined
    const [source, target, mq, artifacts] = await Promise.all([
      getCatalogObjects({ orgRole: 'source', orgId: ctx.rootId, module: MODULE, categories: [RUNTIME_CATEGORY], bgId, envId }),
      targetBg && targetEnvId
        ? getCatalogObjects({ orgRole: 'target', orgId: ctx.targetOrgId, module: MODULE, categories: [RUNTIME_CATEGORY], bgId: targetBg.id, envId: targetEnvId })
        : Promise.resolve([]),
      targetBg && targetEnvId
        ? getCatalogObjects({ orgRole: 'target', orgId: ctx.targetOrgId, module: 'anypoint_mq', categories: MQ_CATEGORIES, bgId: targetBg.id, envId: targetEnvId })
        : Promise.resolve([]),
      listRuntimeAppArtifacts(bgId, envId).catch(() => [])
    ])
    const analyses = new Map<string, { sha256: string; analysis: JarAnalysis; at: string }>()
    for (const a of artifacts) {
      const at = String(a.downloadedAt)
      const id = `${a.platform}/${a.appId}`
      const seen = analyses.get(id)
      if (a.analysis && (!seen || at > seen.at)) analyses.set(id, { sha256: a.sha256, analysis: a.analysis as JarAnalysis, at })
    }
    out.set(key, {
      where: `${s.businessGroups.find((b) => b.id === bgId)?.name ?? bgId} / ${s.environments.find((e) => e.id === envId)?.name ?? envId}`,
      targetBgId: targetBg?.id,
      targetBgName: targetBg?.name,
      targetEnvId,
      blocked: !targetBg
        ? "The business group isn't in the target yet. Migrate it in Access Management first."
        : !targetEnvId
          ? "The environment isn't in the target yet. Migrate it in Access Management first."
          : undefined,
      source: new Map(source.map((r) => [r.objectId, r])),
      targetApps: new Map(target.map((r) => [r.name ?? '', r])),
      targetById: new Map(target.map((r) => [r.objectId, r])),
      mqIds: new Set(mq.map((r) => r.objectId.split('/').pop() ?? '')),
      analyses: new Map([...analyses].map(([k, v]) => [k, { sha256: v.sha256, analysis: v.analysis }]))
    })
  }

  // The private Exchange assets the analysed apps depend on, in the target catalog.
  const targetBgFor = new Map([...bgs.targetFor].map(([k, v]) => [k, v.id]))
  const wanted = new Set<string>()
  for (const env of out.values()) {
    for (const { analysis } of env.analyses.values()) {
      for (const d of analysis.dependencies ?? []) {
        const bg = d.orgScoped ? targetBgFor.get(d.groupId) : undefined
        if (bg) wanted.add(`${bg}/${d.artifactId}`)
      }
    }
  }
  const found = wanted.size
    ? await getCatalogObjectsById({ orgRole: 'target', orgId: ctx.targetOrgId, module: 'exchange' }, [...wanted])
    : new Map<string, CatalogObjectRow>()
  const exchange = new Map(
    [...found].map(([id, r]) => [id, ((r.payload as { versions?: { version: string }[] })?.versions ?? []).map((v) => v.version)])
  )

  const signature = sha({
    scope: ctx.scope.map((e) => `${e.bgId}/${e.envId ?? ''}`).sort(),
    selected: rows.map((r) => r.objectId).sort(),
    options
  })
  const version = sha({
    envs: [...out.entries()].map(([k, e]) => [
      k,
      e.targetBgId ?? null,
      e.targetEnvId ?? null,
      rows.filter((r) => envKey(r.bgId, r.envId!) === k).map((r) => [r.objectId, e.source.get(r.objectId)?.summary ?? null]),
      [...e.targetApps.keys()].sort(),
      [...e.mqIds].sort(),
      [...e.analyses].map(([id, a]) => [id, a.sha256]).sort()
    ]),
    exchange: [...exchange].sort(),
    recorded: rows.map((r) => [r.objectId, recorded.get(r.objectId) ?? null])
  })
  return { rows, outsideScope, options, envs: out, exchange, targetBgFor, recorded, signature, version }
}

// The newest target runtime on the source's major.minor, else the newest.
function pickRuntime(available: string[], source: string | undefined): string | undefined {
  const newest = (list: string[]): string | undefined =>
    [...list].sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))[0]
  const minor = source?.match(/^(\d+\.\d+)\./)?.[1]
  return (minor && newest(available.filter((v) => v.startsWith(`${minor}.`)))) || newest(available)
}

// Resolves "${name}" from the overrides, then the deployment's properties.
function resolve(raw: string, props: Record<string, string>): string | null {
  const m = raw.match(/^\$\{([^}]+)\}$/)
  if (!m) return raw.includes('${') ? null : raw
  return props[m[1]] ?? null
}

interface Draft {
  row: PlanSourceRow
  env?: Env
  name: string
  action: PlanAction
  reason: string
  blockers: PlanBlocker[]
  params: Record<string, unknown>
}

function draft(inputs: RuntimePlanInputs, row: PlanSourceRow): Draft {
  const env = inputs.envs.get(envKey(row.bgId, row.envId!))
  const opts = inputs.options.apps[row.objectId] ?? {}
  const targetName = opts.appName || suggestRuntimeName(row.name)
  const src = env?.source.get(row.objectId)
  const summary = (src?.summary ?? {}) as Record<string, unknown>
  const d: Draft = {
    row,
    env,
    name: `${row.name} — ${env?.where ?? row.bgId}`,
    action: 'create',
    reason: 'Not in the target',
    blockers: [],
    params: {
      where: env?.where,
      platform: summary.platform ?? null,
      sourceStatus: summary.status ?? null,
      targetName,
      ...(env?.targetBgId && { targetBgId: env.targetBgId }),
      ...(env?.targetEnvId && { targetEnvId: env.targetEnvId })
    }
  }
  const stop = (reason: string): Draft => ({ ...d, action: 'blocked', reason })
  if (!env || !src) return stop(`${row.name} isn't in the last sync of its environment. Sync again.`)
  if (env.blocked) return stop(env.blocked)
  // Its recorded counterpart first: a target name changed after the deploy doesn't deploy it twice.
  const prev = inputs.recorded.get(row.objectId)
  const there =
    (prev?.id ? env.targetById.get(prev.id) : undefined) ?? (prev?.name ? env.targetApps.get(prev.name) : undefined) ?? env.targetApps.get(targetName)
  if (there) {
    const status = (there.summary as Record<string, unknown> | undefined)?.status
    const renamed = there.name && there.name !== targetName ? `; to deploy it as ${targetName}, delete ${there.name} in the target first` : ''
    return {
      ...d,
      action: 'skip',
      reason: `In the target as ${there.name ?? targetName}${status ? ` (${status})` : ''}, last sync${renamed}`,
      params: { ...d.params, targetObjectId: there.objectId }
    }
  }
  if (!APP_NAME.test(targetName)) {
    return stop(`Target name ${targetName} isn't valid (2–42 lowercase letters, digits and hyphens). Set it in the app's options.`)
  }
  return d
}

// The live part, for an app that will deploy.
async function complete(inputs: RuntimePlanInputs, d: Draft, ctx: AssetContext): Promise<Draft> {
  const env = d.env!
  const ref = runtimeRef(d.row.objectId)
  const opts: RuntimeAppOptions = { ...inputs.options.defaults, ...(inputs.options.apps[d.row.objectId] ?? {}) }
  const blockers: PlanBlocker[] = []
  const notes: string[] = []
  const stop = (reason: string): Draft => ({ ...d, action: 'blocked', reason })

  let live: RuntimeAppDeployment
  try {
    live = await getRuntimeAppProperties({ label: 'source', orgId: ref.bgId, envId: ref.envId, appId: ref.appId, platform: ref.platform })
  } catch (err) {
    return stop(`Couldn't read the source deployment: ${(err as Error).message}`)
  }
  let targets: DeployTarget[]
  try {
    targets = await deployTargetsFor(env.targetBgId!, { envId: env.targetEnvId })
  } catch (err) {
    return stop(`Couldn't list the target business group's spaces and fabrics: ${(err as Error).message}`)
  }

  const params: Record<string, unknown> = { ...d.params }
  const target = opts.targetId ? targets.find((t) => t.id === opts.targetId) : undefined
  if (!opts.targetId) {
    blockers.push({ category: 'destination', objectId: 'target', name: 'Deployment target', reason: 'Pick a space or fabric in Destination' })
  } else if (!target) {
    blockers.push({
      category: 'destination',
      objectId: opts.targetId,
      name: 'Deployment target',
      reason: `Not available in ${env.targetBgName ?? 'the target business group'}. Pick another for this app.`
    })
  } else {
    params.kind = target.kind
    params.targetId = target.id
    params.deployTarget = `${target.name}${target.detail ? ` (${target.detail})` : ''}`
    const runtime = opts.runtimeVersion ?? pickRuntime(target.runtimeVersions, live.runtimeVersion)
    if (opts.runtimeVersion && target.runtimeVersions.length && !target.runtimeVersions.includes(opts.runtimeVersion)) {
      blockers.push({ category: 'destination', objectId: opts.runtimeVersion, name: 'Runtime version', reason: `${target.name} doesn't offer ${opts.runtimeVersion}` })
    }
    if (runtime) params.runtimeVersion = runtime
    else notes.push('runtime version: the target default')
    if (live.runtimeVersion) params.sourceRuntimeVersion = live.runtimeVersion
    params.replicas = opts.replicas ?? live.replicas ?? 1
    if (target.kind === 'cloudhub2') params.vCores = opts.vCores ?? live.vCores ?? '0.1'
    else {
      params.cpuReserved = opts.cpuReserved ?? RTF_DEFAULTS.cpuReserved
      params.cpuLimit = opts.cpuLimit ?? RTF_DEFAULTS.cpuLimit
      params.memoryReserved = opts.memoryReserved ?? RTF_DEFAULTS.memoryReserved
    }
  }
  const version = opts.version ?? live.assetVersion ?? '1.0.0'
  params.version = version
  if (!VERSION.test(version)) {
    blockers.push({ category: 'destination', objectId: version, name: 'Version', reason: `${version} doesn't look like 1.0.0. Set it in the app's options.` })
  }

  // Property names only: Execute reads the values again.
  const overrides = opts.properties ?? {}
  const props = { ...live.plain, ...overrides }
  params.propertyCount = Object.keys(live.plain).length
  if (Object.keys(overrides).length) params.propertyOverrides = Object.keys(overrides).sort()
  if (live.protectedKeys.length) params.protectedKeys = [...live.protectedKeys].sort()

  const analysis = env.analyses.get(`${ref.platform}/${ref.appId}`)?.analysis
  const apiIds: Record<string, string> = {}
  for (const b of await apiBindings({ ...ref, sourceOrgId: ctx.sourceOrgId, targetOrgId: ctx.targetOrgId }, props, analysis)) {
    if (b.migrated && b.property && b.targetApiId && !(b.property in overrides)) apiIds[b.property] = b.targetApiId
    else if (!b.migrated || !b.property) {
      blockers.push({ category: 'api_instance', objectId: b.sourceApiId ?? b.property ?? 'autodiscovery', name: b.property ?? 'API autodiscovery', reason: b.note })
    }
  }
  if (Object.keys(apiIds).length) params.apiIdOverrides = apiIds

  if (analysis) {
    params.analyzed = true
    for (const raw of analysis.usage.mqDestinations) {
      const id = resolve(raw, props)
      if (!id) blockers.push({ category: 'anypoint_mq', objectId: raw, name: raw, reason: 'Its property isn\'t set on the deployment or in the overrides' })
      else if (!env.mqIds.has(id)) {
        blockers.push({ category: 'anypoint_mq', objectId: id, name: id, reason: "Not in the target environment's Anypoint MQ (last sync). Migrate it in Anypoint MQ first." })
      }
    }
    for (const dep of (analysis.dependencies ?? []).filter((x) => x.orgScoped)) {
      const bg = inputs.targetBgFor.get(dep.groupId)
      const label = `${dep.artifactId}:${dep.version}`
      if (!bg) {
        notes.push(`${label} is from another org's Exchange: check the target can resolve it`)
        continue
      }
      const versions = inputs.exchange.get(`${bg}/${dep.artifactId}`)
      if (!versions?.includes(dep.version)) {
        blockers.push({
          category: 'exchange',
          objectId: `${dep.groupId}/${dep.artifactId}`,
          name: label,
          reason: versions ? `The target has ${versions.slice(0, 3).join(', ')}, not ${dep.version}. Migrate it in Exchange first.` : 'Not in the target Exchange (last sync). Migrate it in Exchange first.'
        })
      }
    }
  } else {
    params.analyzed = false
    notes.push("JAR not analyzed, so its MQ and Exchange dependencies aren't checked: Download & analyze in Discover's drawer")
  }
  if (notes.length) params.notes = notes

  if (blockers.length) {
    return { ...d, params, blockers, action: 'blocked', reason: `Needs ${blockers.map((b) => b.name).join(', ')}` }
  }
  const where = String(params.deployTarget ?? '')
  const from = PLATFORM_LABEL[ref.platform]
  return { ...d, params, reason: `Not in the target: deploy ${from} app to ${where}${live.protectedKeys.length ? `; ${live.protectedKeys.length} protected value(s) to enter` : ''}` }
}

async function inBatches<T, R>(list: T[], size: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = []
  for (let i = 0; i < list.length; i += size) out.push(...(await Promise.all(list.slice(i, i + size).map(fn))))
  return out
}

export async function buildRuntimePlan(ctx: AssetContext): Promise<BuiltPlan> {
  const inputs = await runtimePlanInputs(ctx)
  const drafts = inputs.rows.map((r) => draft(inputs, r))
  const done = await inBatches(drafts, LIVE_CONCURRENCY, (d) => (d.action === 'create' ? complete(inputs, d, ctx) : Promise.resolve(d)))
  done.sort((a, b) => a.name.localeCompare(b.name))
  const items: PlanItem[] = done.map((d, n) => ({
    seq: n + 1,
    category: RUNTIME_CATEGORY,
    sourceObjectId: d.row.objectId,
    name: d.name,
    parentSeq: null,
    action: d.action,
    reason: d.reason,
    blockers: d.blockers,
    params: d.params
  }))
  return { items, signature: inputs.signature, version: inputs.version, outsideScope: inputs.outsideScope }
}
