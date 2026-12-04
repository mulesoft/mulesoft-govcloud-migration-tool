/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { BrowserWindow } from 'electron'
import { reauthDetails, sessionExpired, type AuthMethod } from '../anypoint/authenticate'
import { logInfo } from '../logging/logger'
import { requestStop, stopRequestedBy } from './runStop'

// Re-login pause for a running Execute (BROWSER_LOGIN_PLAN.md §4.3). When a
// step fails because a side's token lapsed and can't be refreshed, the run
// waits for that side to sign in again (to the same org), then retries the
// step once: every module re-checks the target and skips what is already
// there, so a retry can't create anything twice. Stop, or no sign-in within
// 45 minutes, stops the run through the usual stop path.

export const RELOGIN_WAIT_MS = 45 * 60 * 1000
const POLL_MS = 1000
// The run's lock lease is 30 min, shorter than the wait: keep renewing it.
const KEEP_ALIVE_MS = 60 * 1000
export const RELOGIN_TIMEOUT_ACTOR = 'the 45-minute sign-in wait'

export interface ReloginRequest {
  runId: number
  label: 'source' | 'target'
  orgId: string
  // How the side signed in; a password sign-in asks for the password again,
  // and for the client secret when main didn't keep it (needsSecret).
  method: AuthMethod
  needsSecret: boolean
  // Browser sign-in that starts from an SSO portal: the dialog offers Finish sign-in.
  ssoPortal: boolean
  // False once the pause has ended (signed in, stopped or timed out).
  waiting: boolean
}

let notify = (req: ReloginRequest): void => {
  for (const win of BrowserWindow.getAllWindows()) win.webContents.send('auth:relogin', req)
}

// Tests only.
export function setReloginNotifier(fn: (req: ReloginRequest) => void): void {
  notify = fn
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

// After a step failed. True when a side had expired and has signed in again,
// so the step is worth one retry; false when no session had expired, or the
// run is stopping.
export async function waitForSignIn(runId: number, keepAlive: () => Promise<unknown>): Promise<boolean> {
  const label = (['source', 'target'] as const).find((l) => sessionExpired(l))
  if (!label) return false
  const s = reauthDetails(label)
  const req = {
    runId,
    label,
    orgId: s?.orgId ?? '',
    method: s?.authMethod ?? 'browser',
    needsSecret: !s?.clientSecret,
    ssoPortal: Boolean(s?.ssoPortalUrl)
  }
  logInfo(`Execute run #${runId} paused: waiting for ${label} sign-in — the ${label} session has expired`, label)
  notify({ ...req, waiting: true })
  const deadline = Date.now() + RELOGIN_WAIT_MS
  let renewedAt = Date.now()
  try {
    for (;;) {
      if (stopRequestedBy(runId)) return false
      if (!sessionExpired(label)) {
        logInfo(`Execute run #${runId} resumed: signed in to ${label} again — retrying the step`, label)
        return true
      }
      if (Date.now() >= deadline) {
        logInfo(`Execute run #${runId} stopped: no ${label} sign-in within 45 minutes`, label)
        requestStop(runId, RELOGIN_TIMEOUT_ACTOR)
        return false
      }
      if (Date.now() - renewedAt >= KEEP_ALIVE_MS) {
        await keepAlive()
        renewedAt = Date.now()
      }
      await sleep(POLL_MS)
    }
  } finally {
    notify({ ...req, waiting: false })
  }
}

// Runs a step; if it fails (throws, or `failed` says its result is a failure)
// while a session has expired, waits for sign-in and runs it once more. The
// original error or result stands when there is no retry.
export async function retryAfterSignIn<T>(
  runId: number,
  keepAlive: () => Promise<unknown>,
  step: () => Promise<T>,
  failed?: (result: T) => boolean
): Promise<T> {
  let result: T
  try {
    result = await step()
  } catch (err) {
    if (await waitForSignIn(runId, keepAlive)) return step()
    throw err
  }
  if (failed?.(result) && (await waitForSignIn(runId, keepAlive))) return step()
  return result
}
