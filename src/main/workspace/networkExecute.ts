/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { randomUUID } from 'crypto'
import * as runs from '../db/repositories/runs'
import * as plans from '../db/repositories/plans'
import * as locks from '../db/repositories/locks'
import * as followUps from '../db/repositories/followUps'
import { createPrivateSpace, createTlsContext, createVpnConnection } from '../anypoint/privateSpaces'
import { getTlsMaterial } from '../network/tlsMaterial'
import { NETWORK_MODULE } from '../network/networkSync'
import { logError } from '../logging/logger'
import { withLogRun, withLogStep } from '../logging/runLog'
import { executeLogMeta, executeLogStatus } from './runLogMeta'
import { logRunFinished, logStepOutcome } from './activityLog'
import { clearStop, stopRequestedBy, stoppedMessage } from './runStop'
import { retryAfterSignIn } from './sessionPause'
import { abortStaleRun, failRun, type RunFollowUpWriter } from './interruptedRun'
import type { PrivateSpaceSpec, SpaceEnvironments } from '../../shared/networkTypes'
import type { PlanItem, RunItemStatus } from '../../shared/workspaceTypes'

// Network Configurations Execute (NETWORK_MIGRATION_PLAN.md phase 2): a VPC's Private Space
// is created in the target (anypoint/privateSpaces.ts); every other step is manual or
// blocked (workspace/networkPlan.ts), so the run records it as skipped and raises it as a
// follow-up for the network team: Level 1 "create it", Level 2 "recreate and confirm",
// Level 3 "decide and do". A failed create is a failed step with a follow-up.
// Stop is checked before each create step, a lapsed session pauses the run for
// sign-in, and one run at a time per source org is held by a migration_lock lease.

const SCOPE_KEY = 'execute'
const LEASE_SECONDS = 30 * 60

type Lock = { sourceOrgId: string; module: string; scopeKey: string; holder: string }

let active: number | null = null

export function networkRunActive(): boolean {
  return active !== null
}

export async function startNetworkRun(args: {
  planId: number
  waveId: number
  items: PlanItem[]
  sourceOrgId: string
  actor: string
}): Promise<number> {
  if (active !== null) throw new Error('Execute is already running')
  active = -1
  const lock: Lock = { sourceOrgId: args.sourceOrgId, module: NETWORK_MODULE, scopeKey: SCOPE_KEY, holder: `${args.actor} ${randomUUID()}`.slice(0, 255) }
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
    executeLogMeta(NETWORK_MODULE, runId, args),
    () =>
      execute(runId, args, lock).catch(async (err) => {
        logError(`Execute run #${runId} stopped: ${(err as Error).message}`)
        await failRun(runId, writeSettledFollowUps)
      }),
    () => executeLogStatus(runId)
  ).finally(async () => {
    active = null
    clearStop(runId)
    await locks.releaseLock(lock).catch(() => undefined)
  })
  return runId
}

async function execute(runId: number, run: { planId: number; waveId: number; items: PlanItem[]; actor: string }, lock: Lock): Promise<void> {
  const outcomes = new Map<number, { status: RunItemStatus; message?: string }>()
  const record = async (it: PlanItem, status: RunItemStatus, message?: string, targetObjectId?: string): Promise<void> => {
    outcomes.set(it.seq, { status, message })
    await runs.recordRunItem({ runId, seq: it.seq, status, targetObjectId, message })
    await logStepOutcome(runId, it, status, message)
  }
  const keepAlive = (): Promise<unknown> => locks.renewLock({ ...lock, leaseSeconds: LEASE_SECONDS })
  // A step's call to the target. If a session lapsed, the run waits for sign-in and tries it once more. A space
  // created but left unfinished (its error carries targetObjectId) isn't retried: the retry would find it and skip it.
  const call = async <T>(it: PlanItem, fn: () => Promise<T>): Promise<T> => {
    const r = await retryAfterSignIn(runId, keepAlive, () =>
      withLogStep({ seq: it.seq, category: it.category, objectId: it.sourceObjectId }, fn).then(
        (value): { value: T } | { err: unknown } => ({ value }),
        (err: unknown) => {
          if ((err as { targetObjectId?: string }).targetObjectId) return { err }
          throw err
        }
      )
    )
    if ('err' in r) throw r.err
    return r.value
  }
  let created = 0
  let failed = 0
  let stopped = 0
  // The space each VPC step created (or found), for the TLS contexts that follow it in category order.
  const spaces = new Map<string, { orgId: string; spaceId: string }>()

  for (const it of run.items) {
    const key = { waveId: run.waveId, module: NETWORK_MODULE, category: it.category, sourceObjectId: it.sourceObjectId }
    let follow: { reason: string; whatToDo: string } | null = null

    // Steps not run because of a stop keep their follow-ups as they were.
    if (it.action === 'create') {
      const stoppedBy = stopRequestedBy(runId)
      if (stoppedBy) {
        stopped++
        await record(it, 'skipped', stoppedMessage(stoppedBy))
        continue
      }
      await keepAlive()
    }

    if (it.action === 'create' && it.category === 'tls_and_certificates') {
      const space = spaces.get(String(it.params.vpcObjectId))
      const material = getTlsMaterial(run.waveId, it.sourceObjectId)
      const label = `${it.name ?? it.sourceObjectId}`
      if (!space) {
        await record(it, 'skipped', 'The Private Space was not created, so there is nowhere to add the TLS context')
        follow = { reason: 'manual', whatToDo: `${label}: create the TLS context on the Private Space once it exists (certificate and private key from the owner)` }
      } else if (!material) {
        await record(it, 'skipped', 'No certificate and private key were chosen for this context')
        follow = { reason: 'manual', whatToDo: `${label}: on the new Private Space add TLS context "${String(it.params.contextName)}" with the certificate and private key (choose the files in the Plan and run again, or add it in Runtime Manager)` }
      } else {
        await runs.recordRunItem({ runId, seq: it.seq, status: 'running' })
        try {
          const res = await call(it, () =>
            createTlsContext({ orgId: space.orgId, spaceId: space.spaceId, name: String(it.params.contextName), certPem: material.certPem, keyPem: material.keyPem, certFileName: material.certFileName, keyFileName: material.keyFileName })
          )
          if (res.existed) await record(it, 'skipped', 'Already in the target', res.id)
          else {
            await record(it, 'created', undefined, res.id)
            created++
          }
          follow = it.params.mutualTls ? { reason: 'manual', whatToDo: `${label}: mutual TLS in the source; set the client truststore and verification mode on TLS context "${String(it.params.contextName)}"` } : null
        } catch (err) {
          failed++
          const message = (err as Error).message
          await record(it, 'failed', message)
          follow = { reason: 'failed', whatToDo: `${label}: ${message}` }
        }
      }
    } else if (it.action === 'create' && it.category === 'network_vpn') {
      const space = spaces.get(String(it.params.vpcObjectId))
      const vpn = it.params.vpn as { localAsn: string; remoteIpAddress: string; staticRoutes: string[] } | undefined
      const label = `${it.name ?? it.sourceObjectId}`
      if (!space || !vpn) {
        await record(it, 'skipped', 'The Private Space was not created, so there is nowhere to add the VPN')
        follow = { reason: 'manual', whatToDo: `${label}: create the VPN on the Private Space once it exists` }
      } else {
        await runs.recordRunItem({ runId, seq: it.seq, status: 'running' })
        try {
          const res = await call(it, () =>
            createVpnConnection({ orgId: space.orgId, spaceId: space.spaceId, vpn: { name: label, ...vpn } })
          )
          if (res.existed) await record(it, 'skipped', 'Already in the target', res.id)
          else {
            await record(it, 'created', undefined, res.id)
            created++
          }
          follow = { reason: 'manual', whatToDo: `${label}: the target generated new tunnel keys; configure the remote device (${vpn.remoteIpAddress}) with them and confirm both tunnels are up` }
        } catch (err) {
          failed++
          const message = (err as Error).message
          await record(it, 'failed', message)
          follow = { reason: 'failed', whatToDo: `${label}: ${message} (the space's network can take up to 30 minutes to be ready; run again then)` }
        }
      }
    } else if (it.action === 'create') {
      const spec = it.params.privateSpace as PrivateSpaceSpec | undefined
      const targetBgId = typeof it.params.targetBgId === 'string' ? it.params.targetBgId : undefined
      await runs.recordRunItem({ runId, seq: it.seq, status: 'running' })
      try {
        if (!spec || !targetBgId) throw new Error('The step has no Private Space or target business group. Re-plan.')
        const res = await call(it, () =>
          createPrivateSpace({ orgId: targetBgId, spec, environments: it.params.environments as SpaceEnvironments | undefined, ingressAllowlist: it.params.ingressAllowlist as string[] | undefined, shareWith: it.params.shareWith as string[] | undefined })
        )
        spaces.set(it.sourceObjectId, { orgId: targetBgId, spaceId: res.id })
        if (res.existed) await record(it, 'skipped', 'Already in the target', res.id)
        else {
          await record(it, 'created', undefined, res.id)
          created++
        }
        // Region, CIDR, firewall rules and internal DNS are set; what's left in `unapplied` is for the operator, and the
        // network can take up to 30 minutes to become ready.
        follow = res.unapplied.length
          ? { reason: 'manual', whatToDo: `${it.name ?? it.sourceObjectId}: handle on the new Private Space: ${res.unapplied.join(', ')} (not set by this tool); the network can take up to 30 minutes to be ready` }
          : null
      } catch (err) {
        failed++
        const message = (err as Error).message
        await record(it, 'failed', message, (err as { targetObjectId?: string }).targetObjectId)
        follow = { reason: 'failed', whatToDo: `${it.name ?? it.sourceObjectId}: ${message}` }
      }
    } else if (it.action === 'skip') {
      await record(it, 'skipped', it.reason ?? 'Nothing to do')
      await followUps.resolveFollowUpsFor({ ...key, actor: run.actor }).catch(() => undefined)
      continue
    } else {
      const message = `${it.action === 'blocked' ? 'Blocked' : 'Follow-up recorded'}: ${it.reason ?? ''}`.trim()
      await record(it, 'skipped', message)
      follow = { reason: it.action === 'blocked' ? 'blocked' : 'manual', whatToDo: `${it.name ?? it.sourceObjectId}: ${it.reason ?? it.action}` }
    }

    try {
      await followUps.resolveFollowUpsFor({ ...key, actor: run.actor, keepReason: follow?.reason })
      if (follow) await followUps.upsertFollowUp({ ...key, ...follow, actor: run.actor })
    } catch (err) {
      logError(`Execute run #${runId}: follow-up for step #${it.seq} not written: ${(err as Error).message}`)
    }
  }
  const status = stopped ? 'stopped' : failed === 0 ? 'succeeded' : created === 0 ? 'failed' : 'partial'
  await runs.finishRun(runId, status)
  await plans.setPlanStatus(run.planId, 'executed')
  logRunFinished(runId, status, outcomes)
}

// A 'running' run nobody is executing (a quit or crash): no process holds its lock.
export async function abortNetworkRunIfStale(runId: number, sourceOrgId: string): Promise<boolean> {
  if (active === runId) return false
  if (await locks.isLocked(sourceOrgId, NETWORK_MODULE, SCOPE_KEY)) return false
  await abortNetworkRun(runId)
  return true
}

// F52: a run that ended early wrote the follow-ups of the steps it finished; these are the steps the settle recorded
// (the one in progress, failed; plan-only steps it never reached).
const writeSettledFollowUps: RunFollowUpWriter = async (run, outcomes, _notRun, settled) => {
  for (const it of run.items) {
    if (!settled.has(it.seq)) continue
    const key = { waveId: run.waveId, module: NETWORK_MODULE, category: it.category, sourceObjectId: it.sourceObjectId }
    const label = it.name ?? it.sourceObjectId
    const o = outcomes.get(it.seq)
    const follow =
      it.action === 'skip'
        ? null
        : o?.status === 'failed'
          ? { reason: 'failed', whatToDo: `${label}: ${o.message ?? 'Failed'}` }
          : { reason: it.action === 'blocked' ? 'blocked' : 'manual', whatToDo: `${label}: ${it.reason ?? it.action}` }
    await followUps.resolveFollowUpsFor({ ...key, actor: run.actor, keepReason: follow?.reason })
    if (follow) await followUps.upsertFollowUp({ ...key, ...follow, actor: run.actor })
  }
}

// Aborts a run nobody is executing and writes the follow-ups of the steps it didn't finish (F52).
export const abortNetworkRun = (runId: number): Promise<void> => abortStaleRun(runId, writeSettledFollowUps)
