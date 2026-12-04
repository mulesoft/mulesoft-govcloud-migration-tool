/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const auth = vi.hoisted(() => ({ expired: new Set<string>() }))
vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] } }))
vi.mock('../../logging/logger', () => ({ logInfo: vi.fn(), logError: vi.fn() }))
vi.mock('../../anypoint/authenticate', () => ({
  sessionExpired: (label: string) => auth.expired.has(label),
  reauthDetails: (label: string) => ({ authMethod: 'browser', orgId: `${label}-org`, clientSecret: 'kept' })
}))

import { RELOGIN_TIMEOUT_ACTOR, RELOGIN_WAIT_MS, retryAfterSignIn, setReloginNotifier, type ReloginRequest } from '../sessionPause'
import { clearStop, requestStop, stopRequestedBy } from '../runStop'

const RUN = 7
let notices: ReloginRequest[]

beforeEach(() => {
  vi.useFakeTimers()
  auth.expired.clear()
  notices = []
  setReloginNotifier((req) => notices.push(req))
})

afterEach(() => {
  clearStop(RUN)
  vi.useRealTimers()
})

describe('retryAfterSignIn', () => {
  it('passes a working step through without pausing', async () => {
    const step = vi.fn(async () => 'ok')
    await expect(retryAfterSignIn(RUN, async () => undefined, step)).resolves.toBe('ok')
    expect(step).toHaveBeenCalledTimes(1)
    expect(notices).toEqual([])
  })

  it('rethrows at once when no session has expired', async () => {
    const step = vi.fn(async () => {
      throw new Error('HTTP 500')
    })
    await expect(retryAfterSignIn(RUN, async () => undefined, step)).rejects.toThrow('HTTP 500')
    expect(step).toHaveBeenCalledTimes(1)
    expect(notices).toEqual([])
  })

  it('waits for the sign-in, keeps the lock alive and retries the step once', async () => {
    auth.expired.add('target')
    const keepAlive = vi.fn(async () => undefined)
    const step = vi.fn().mockRejectedValueOnce(new Error('HTTP 401')).mockResolvedValueOnce('created')
    const pending = retryAfterSignIn(RUN, keepAlive, step)

    await vi.advanceTimersByTimeAsync(3 * 60 * 1000)
    expect(notices).toEqual([{ runId: RUN, label: 'target', orgId: 'target-org', method: 'browser', needsSecret: false, ssoPortal: false, waiting: true }])
    expect(keepAlive.mock.calls.length).toBeGreaterThanOrEqual(2)
    expect(step).toHaveBeenCalledTimes(1)

    auth.expired.delete('target')
    await vi.advanceTimersByTimeAsync(1000)
    await expect(pending).resolves.toBe('created')
    expect(step).toHaveBeenCalledTimes(2)
    expect(notices.at(-1)).toMatchObject({ runId: RUN, waiting: false })
  })

  it('retries a step whose result is a failure', async () => {
    auth.expired.add('source')
    const step = vi.fn<() => Promise<{ failed: boolean }>>().mockResolvedValueOnce({ failed: true }).mockResolvedValueOnce({ failed: false })
    const pending = retryAfterSignIn(RUN, async () => undefined, step, (r) => r.failed)
    await vi.advanceTimersByTimeAsync(1000)
    auth.expired.delete('source')
    await vi.advanceTimersByTimeAsync(1000)
    await expect(pending).resolves.toEqual({ failed: false })
  })

  it('Stop ends the wait with the original error', async () => {
    auth.expired.add('source')
    const step = vi.fn(async () => {
      throw new Error('HTTP 401')
    })
    const pending = retryAfterSignIn(RUN, async () => undefined, step)
    const settled = expect(pending).rejects.toThrow('HTTP 401')
    await vi.advanceTimersByTimeAsync(5000)
    requestStop(RUN, 'jane')
    await vi.advanceTimersByTimeAsync(1000)
    await settled
    expect(step).toHaveBeenCalledTimes(1)
    expect(stopRequestedBy(RUN)).toBe('jane')
    expect(notices.at(-1)).toMatchObject({ waiting: false })
  })

  it('stops the run when nobody signs in within 45 minutes', async () => {
    auth.expired.add('source')
    const step = vi.fn(async () => {
      throw new Error('HTTP 401')
    })
    const pending = retryAfterSignIn(RUN, async () => undefined, step)
    const settled = expect(pending).rejects.toThrow('HTTP 401')
    await vi.advanceTimersByTimeAsync(RELOGIN_WAIT_MS - 5000)
    expect(stopRequestedBy(RUN)).toBeUndefined()
    await vi.advanceTimersByTimeAsync(10_000)
    await settled
    expect(stopRequestedBy(RUN)).toBe(RELOGIN_TIMEOUT_ACTOR)
    expect(notices.at(-1)).toMatchObject({ waiting: false })
  })
})
