/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { randomUUID } from 'crypto'
import { getTargetEnvContext } from '../anypoint/apiManager'
import { getRuntimeAppProperties } from '../anypoint/runtimeApps'
import type { DeployArgs, DeployTargetKind } from '../anypoint/runtimeDeploy'
import { getPlanOptions } from '../db/repositories/planOptions'
import { upsertObjectMigrationMapping } from '../db/repositories/objectMigrationMapping'
import { listRuntimeAppArtifacts } from '../db/repositories/runtimeAppArtifacts'
import * as runs from '../db/repositories/runs'
import * as plans from '../db/repositories/plans'
import * as locks from '../db/repositories/locks'
import * as followUps from '../db/repositories/followUps'
import { logError, logInfo } from '../logging/logger'
import { withLogRun, withLogStep } from '../logging/runLog'
import { apiBindings, latestAnalysis, runtimeRef } from '../runtime/runtimeDetail'
import { secureValues } from '../runtime/runtimeSecrets'
import { deployRuntimeApp } from '../runtime/runtimeService'
import { RUNTIME_CATEGORY, syncRuntimeEnvironment } from '../runtime/runtimeSync'
import { executeLogMeta, executeLogStatus } from './runLogMeta'
import { logStepOutcome, logRunFinished } from './activityLog'
import { readRuntimeOptions } from './runtimeModulePlan'
import { clearStop, stopRequestedBy, stoppedMessage } from './runStop'
import { retryAfterSignIn } from './sessionPause'
import { abortStaleRun, failRun } from './interruptedRun'
import type { PlanItem, RunItemStatus } from '../../shared/workspaceTypes'

// Runtime Manager Execute (MIGRATION_WORKSPACE_PLAN.md §9.1 W-7b3): runs a
// saved plan's create steps one app at a time, through the existing deploy
// path (runtimeService.deployRuntimeApp: skip if the name exists, download
// the JAR, publish it to the target Exchange, wait, deploy, discard the JAR).
// Before each deploy the source deployment is read again; its properties get
// the plan's overrides and the target's values (control plane URIs, the
// environment's client id and secret, the business group id, the migrated
// API instance ids). Protected values come from main's memory (W7-3); the
// environment client secret is read from the target at deploy time and never
// leaves main. Each deployed (or already there) app is recorded as the source
// app's counterpart in object_migration_mapping, by id and target name, so the
// sync matches it under a name changed in Plan. The touched source
// environments are synced again afterwards, so Discover shows the apps
// migrated. One run at a time per source org.

const MODULE = 'runtime_manager' as const
const SCOPE_KEY = 'execute'
const LEASE_SECONDS = 60 * 60
const ENV_CLIENT_SECRET = 'anypoint.platform.client_secret'

let active: number | null = null

interface Outcome {
  status: RunItemStatus
  message?: string
}

const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined)
const actionable = (it: PlanItem): boolean => it.action === 'create'
const names = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : [])

// The protected values a plan's apps still need (W7-3): asked for before the run starts.
export function missingSecureValues(waveId: number, items: PlanItem[]): string[] {
  const out: string[] = []
  for (const it of items.filter(actionable)) {
    const held = secureValues(waveId, it.sourceObjectId)
    const missing = names(it.params.protectedKeys).filter((k) => k !== ENV_CLIENT_SECRET && !held[k])
    if (missing.length) out.push(`${(it.name ?? it.sourceObjectId).split(' — ')[0]}: ${missing.join(', ')}`)
  }
  return out
}

export async function startRuntimeRun(args: {
  planId: number
  waveId: number
  items: PlanItem[]
  sourceOrgId: string
  targetOrgId: string
  actor: string
}): Promise<number> {
  if (active !== null) throw new Error('Execute is already running')
  active = -1
  const lock = { sourceOrgId: args.sourceOrgId, module: MODULE, scopeKey: SCOPE_KEY, holder: `${args.actor} ${randomUUID()}`.slice(0, 255) }
  let runId: number
  try {
    if (!(await locks.acquireLock({ ...lock, leaseSeconds: LEASE_SECONDS }))) {
      // Only this app holds locks (one instance, cleared at start), so `active` catches this first.
      throw new Error('Execute is already running')
    }
    try {
      runId = await runs.startRun(args.planId, args.actor)
    } catch (err) {
      await locks.releaseLock(lock)
      throw err
    }
  } catch (err) {
    active = null
    throw err
  }
  active = runId

  void withLogRun(
    executeLogMeta(MODULE, runId, args),
    () =>
      execute(runId, args, lock).catch(async (err) => {
        logError(`Execute run #${runId} stopped: ${(err as Error).message}`)
        await failRun(runId, writeFollowUps)
      }),
    () => executeLogStatus(runId)
  ).finally(async () => {
    active = null
    clearStop(runId)
    await locks.releaseLock(lock).catch(() => undefined)
  })
  return runId
}

export function runtimeRunActive(): boolean {
  return active !== null
}

// The deploy arguments for one step, with the target's values in place.
async function deployArgsFor(
  it: PlanItem,
  run: { waveId: number; sourceOrgId: string; targetOrgId: string },
  overrides: Record<string, string>
): Promise<{ deploy: DeployArgs; sha256?: string; changed: string[] }> {
  const ref = runtimeRef(it.sourceObjectId)
  const targetBgId = str(it.params.targetBgId)
  const targetEnvId = str(it.params.targetEnvId)
  const targetId = str(it.params.targetId)
  const kind = str(it.params.kind) as DeployTargetKind | undefined
  const appName = str(it.params.targetName)
  const version = str(it.params.version)
  if (!targetBgId || !targetEnvId || !targetId || !kind || !appName || !version) throw new Error('The step has no destination. Re-plan.')

  const [live, artifact] = await Promise.all([
    getRuntimeAppProperties({ label: 'source', orgId: ref.bgId, envId: ref.envId, appId: ref.appId, platform: ref.platform }),
    latestAnalysis(ref)
  ])
  const properties: Record<string, string> = { ...live.plain, ...overrides }
  const changed: string[] = []
  const set = (key: string, value: string | undefined): void => {
    if (!value || !(key in properties) || properties[key] === value) return
    properties[key] = value
    changed.push(key)
  }

  // The target control plane and environment client (the secret stays in main).
  const env = await getTargetEnvContext(targetBgId, targetEnvId)
  set('anypoint.platform.base_uri', env.platformBaseUri)
  set('anypoint.platform.analytics_base_uri', env.analyticsBaseUri)
  set('anypoint.platform.client_id', env.clientId)
  const secure: Record<string, string> = { ...secureValues(run.waveId, it.sourceObjectId) }
  if (live.protectedKeys.includes(ENV_CLIENT_SECRET)) {
    if (!env.clientSecret) throw new Error("Couldn't read the target environment's client secret from Access Management")
    secure[ENV_CLIENT_SECRET] = env.clientSecret
  }
  const missing = live.protectedKeys.filter((k) => !secure[k])
  if (missing.length) throw new Error(`Protected value(s) not entered: ${missing.join(', ')}. Enter them in the Plan step.`)
  for (const [k, v] of Object.entries(properties)) {
    if (!(k in overrides) && v.includes(ref.bgId)) set(k, v.split(ref.bgId).join(targetBgId))
  }

  // D3: the migrated API instance's id, also where a value ends in ":<id>" (api.version).
  for (const b of await apiBindings({ ...ref, sourceOrgId: run.sourceOrgId, targetOrgId: run.targetOrgId }, properties, artifact)) {
    if (!b.property || !b.migrated || !b.targetApiId || !b.sourceApiId) throw new Error(b.note)
    if (b.property in overrides) continue
    set(b.property, b.targetApiId)
    for (const [k, v] of Object.entries(properties)) {
      if (k !== b.property && v.endsWith(`:${b.sourceApiId}`)) set(k, `${v.slice(0, -b.sourceApiId.length)}${b.targetApiId}`)
    }
  }

  const n = (v: unknown): string | undefined => str(v)
  const deploy: DeployArgs = {
    targetOrgId: targetBgId,
    targetEnvId,
    kind,
    targetId,
    appName,
    version,
    runtimeVersion: n(it.params.runtimeVersion),
    replicas: typeof it.params.replicas === 'number' ? it.params.replicas : 1,
    ...(kind === 'cloudhub2'
      ? { vCores: n(it.params.vCores) }
      : { cpuReserved: n(it.params.cpuReserved), cpuLimit: n(it.params.cpuLimit), memoryReserved: n(it.params.memoryReserved) }),
    properties,
    secureProperties: secure
  }
  const sha256 = (await latestSha(ref)) ?? undefined
  return { deploy, sha256, changed }
}

// The stored JAR, when Download & analyze kept one; else deploy downloads it.
async function latestSha(ref: ReturnType<typeof runtimeRef>): Promise<string | null> {
  const rows = (await listRuntimeAppArtifacts(ref.bgId, ref.envId).catch(() => [])).filter((r) => r.appId === ref.appId && r.platform === ref.platform)
  rows.sort((a, b) => String(b.downloadedAt).localeCompare(String(a.downloadedAt)))
  return rows[0]?.sha256 ?? null
}

// The source app's counterpart, by the name it was deployed under (match_key)
// and its id when the deploy returned one; the sync after the run confirms it.
async function recordCounterpart(
  it: PlanItem,
  run: { sourceOrgId: string; targetOrgId: string; actor: string },
  ref: ReturnType<typeof runtimeRef>,
  status: 'created' | 'exists',
  targetObjectId: string | undefined
): Promise<void> {
  const name = str(it.params.targetName)
  if (!name) return
  await upsertObjectMigrationMapping({
    sourceOrgId: run.sourceOrgId,
    targetOrgId: run.targetOrgId,
    phase: MODULE,
    module: MODULE,
    category: RUNTIME_CATEGORY,
    sourceObjectId: it.sourceObjectId,
    sourceObjectName: (it.name ?? ref.appId).split(' — ')[0],
    matchKey: name,
    targetObjectId: targetObjectId ?? null,
    targetObjectName: name,
    reconcileStatus: status,
    detail: status === 'created' ? `Deployed to the target as ${name}.` : `In the target as ${name}.`,
    sourceBgId: ref.bgId,
    sourceEnvId: ref.envId,
    updatedBy: run.actor,
    lastReconciledAt: new Date(),
    diff: null
  })
}

async function execute(
  runId: number,
  run: { planId: number; waveId: number; items: PlanItem[]; sourceOrgId: string; targetOrgId: string; actor: string },
  lock: { sourceOrgId: string; module: string; scopeKey: string; holder: string }
): Promise<void> {
  const outcomes = new Map<number, Outcome>()
  const bySeq = new Map(run.items.map((i) => [i.seq, i]))
  const record = async (seq: number, o: Outcome, targetObjectId?: string): Promise<void> => {
    outcomes.set(seq, o)
    await runs.recordRunItem({ runId, seq, status: o.status, targetObjectId, message: o.message })
    await logStepOutcome(runId, bySeq.get(seq)!, o.status, o.message)
  }
  const options = readRuntimeOptions(await getPlanOptions(run.waveId, MODULE))
  const touched = new Set<string>()
  // Apps not deployed because the user stopped the run.
  const stopped = new Set<number>()
  let failed = 0
  let done = 0

  for (const it of run.items) {
    if (!actionable(it)) {
      await record(it.seq, { status: 'skipped', message: `${it.action}: ${it.reason ?? ''}`.trim() })
      continue
    }
    const stoppedBy = stopRequestedBy(runId)
    if (stoppedBy) {
      stopped.add(it.seq)
      await record(it.seq, { status: 'skipped', message: stoppedMessage(stoppedBy) })
      continue
    }
    await locks.renewLock({ ...lock, leaseSeconds: LEASE_SECONDS })
    await runs.recordRunItem({ runId, seq: it.seq, status: 'running' })
    const ref = runtimeRef(it.sourceObjectId)
    touched.add(`${ref.bgId}/${ref.envId}`)
    try {
      const res = await retryAfterSignIn(runId, () => locks.renewLock({ ...lock, leaseSeconds: LEASE_SECONDS }), () =>
        withLogStep({ seq: it.seq, category: it.category, objectId: it.sourceObjectId }, async () => {
          const { deploy, sha256, changed } = await deployArgsFor(it, run, options.apps[it.sourceObjectId]?.properties ?? {})
          if (changed.length) logInfo(`${deploy.appName}: set for the target: ${changed.join(', ')}`, 'target')
          return deployRuntimeApp({ source: { orgId: ref.bgId, envId: ref.envId, appId: ref.appId, platform: ref.platform }, sha256, deploy })
        })
      )
      const target = res.deploymentId ? `${str(it.params.targetBgId)}/${str(it.params.targetEnvId)}/cloudhub2/${res.deploymentId}` : undefined
      await record(it.seq, res.skipped ? { status: 'skipped', message: 'Already in the target environment' } : { status: 'created', message: res.status }, target)
      await recordCounterpart(it, run, ref, res.skipped ? 'exists' : 'created', target).catch((err) =>
        logError(`Execute run #${runId}: counterpart of ${it.sourceObjectId} not recorded: ${(err as Error).message}`)
      )
      if (!res.skipped) done++
    } catch (err) {
      failed++
      await record(it.seq, { status: 'failed', message: (err as Error).message })
    }
  }

  for (const key of touched) {
    const [bgId, envId] = key.split('/')
    try {
      await syncRuntimeEnvironment(bgId, envId)
    } catch (err) {
      logError(`Execute run #${runId}: sync of ${key} failed: ${(err as Error).message}`)
    }
  }
  try {
    await writeFollowUps(run, outcomes, stopped)
  } catch (err) {
    logError(`Execute run #${runId}: follow-ups not written: ${(err as Error).message}`)
  }
  const status = stopped.size ? 'stopped' : failed === 0 ? 'succeeded' : done === 0 ? 'failed' : 'partial'
  await runs.finishRun(runId, status)
  await plans.setPlanStatus(run.planId, 'executed')
  logRunFinished(runId, status, outcomes)
}

// Follow-up reason codes: manual, blocked, failed as the other modules, plus
// what a deployed app still needs by hand (W-7b4): Object Store data, its
// protected values, and the prerequisites to review (TLS stores, outbound
// hosts). Those are raised when the app is deployed and left alone after, so a
// later run that skips the app doesn't close them; the user resolves them.
const APP_REASONS = ['object_store', 'secure_values', 'review']

async function appFollowUps(it: PlanItem): Promise<{ reason: string; whatToDo: string }[]> {
  const app = str(it.params.targetName) ?? it.sourceObjectId
  const analysis = await latestAnalysis(runtimeRef(it.sourceObjectId))
  const out: { reason: string; whatToDo: string }[] = []
  if (analysis?.usage.usesObjectStore) {
    out.push({
      reason: 'object_store',
      whatToDo: `${app} — Object Store data isn't migrated: the target app starts with an empty store. Seed any keys it needs (watermarks, caches, tokens).`
    })
  }
  const secure = names(it.params.protectedKeys).filter((k) => k !== ENV_CLIENT_SECRET)
  const files = analysis?.usage.securePropertiesFiles ?? []
  if (secure.length || files.length) {
    out.push({
      reason: 'secure_values',
      whatToDo:
        `${app} — ` +
        [
          secure.length ? `protected values entered by hand (never stored): ${secure.join(', ')}. Check they are right for the target, and rotate any shared with the source` : '',
          files.length ? `secure properties files ${files.join(', ')}: check their encryption key is set for the target` : ''
        ]
          .filter(Boolean)
          .join('; ') +
        '.'
    })
  }
  const review = [
    ...(analysis?.usage.tlsStores ?? []).map((s) => `keystore / truststore ${s} is packaged or provisioned`),
    ...(analysis?.usage.httpRequestHosts ?? []).map((h) => `${h} is reachable from the target network`)
  ]
  if (!analysis) {
    out.push({ reason: 'review', whatToDo: `${app} — JAR not analyzed: check by hand for Object Store use, TLS stores and outbound hosts.` })
  } else if (review.length) {
    out.push({ reason: 'review', whatToDo: `${app} — check in the target: ${review.join('; ')}.` })
  }
  return out
}

// Apps not deployed because of a stop keep their follow-ups as they were.
async function writeFollowUps(
  run: { waveId: number; items: PlanItem[]; actor: string },
  outcomes: Map<number, Outcome>,
  stopped: Set<number>
): Promise<void> {
  for (const it of run.items) {
    if (stopped.has(it.seq)) continue
    const key = { waveId: run.waveId, module: MODULE, category: it.category, sourceObjectId: it.sourceObjectId }
    const o = outcomes.get(it.seq)
    const f =
      it.action === 'blocked' || it.action === 'manual'
        ? { reason: it.action, whatToDo: it.reason ?? `${it.action} step` }
        : actionable(it) && o?.status === 'failed'
          ? { reason: 'failed', whatToDo: `${o.message ?? 'Failed'}. Fix it, then re-plan and run again.` }
          : null
    await followUps.resolveFollowUpsFor({ ...key, actor: run.actor, keepReason: f?.reason, keepReasons: APP_REASONS })
    if (f) await followUps.upsertFollowUp({ ...key, ...f, actor: run.actor })
    if (actionable(it) && o?.status === 'created') {
      for (const a of await appFollowUps(it)) await followUps.upsertFollowUp({ ...key, ...a, actor: run.actor })
    }
  }
}

export async function abortRuntimeRunIfStale(runId: number, sourceOrgId: string): Promise<boolean> {
  if (active === runId) return false
  if (await locks.isLocked(sourceOrgId, MODULE, SCOPE_KEY)) return false
  await abortRuntimeRun(runId)
  return true
}

// Aborts a run nobody is executing and writes the follow-ups of the steps it got through (F52).
export const abortRuntimeRun = (runId: number): Promise<void> => abortStaleRun(runId, writeFollowUps)
