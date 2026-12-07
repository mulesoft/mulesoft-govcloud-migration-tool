/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const log = vi.hoisted(() => ({ logInfo: vi.fn() }))
vi.mock('../../logging/logger', () => ({ logInfo: log.logInfo }))

import { fetchWithRetry, networkReason, retriesOf } from '../rateLimit'

const fetchMock = vi.fn<typeof fetch>()

const res = (status: number, headers: Record<string, string> = {}): Response => new Response(status === 204 ? null : 'body', { status, headers })

// Each test uses its own path: the per-route rate-limit block is module-level state.
let n = 0
const url = (path = `/test-${++n}`): string => `https://anypoint.mulesoft.com${path}`

beforeEach(() => {
  vi.useFakeTimers()
  fetchMock.mockReset()
  log.logInfo.mockReset()
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('fetchWithRetry: passthrough', () => {
  it('returns a successful response straight away with no retries', async () => {
    fetchMock.mockResolvedValue(res(200))
    const r = await fetchWithRetry('source', 'GET /x', url(), {})
    expect(r.status).toBe(200)
    expect(retriesOf(r)).toBe(0)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(log.logInfo).not.toHaveBeenCalled()
  })

  it('does not retry an ordinary error status', async () => {
    fetchMock.mockResolvedValue(res(500))
    const r = await fetchWithRetry('source', 'GET /x', url(), {})
    expect(r.status).toBe(500)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('passes the url and init to fetch', async () => {
    fetchMock.mockResolvedValue(res(200))
    const u = url()
    const init = { method: 'POST', body: '{}' }
    await fetchWithRetry('target', 'POST /x', u, init)
    expect(fetchMock).toHaveBeenCalledWith(u, init)
  })

  it('retriesOf is 0 for a response it has not seen', () => {
    expect(retriesOf(new Response(null, { status: 200 }))).toBe(0)
  })
})

describe('fetchWithRetry: 429 / 503', () => {
  it('retries a 503 using Retry-After and reports the retry count', async () => {
    fetchMock.mockResolvedValueOnce(res(503, { 'retry-after': '2' })).mockResolvedValueOnce(res(200))
    const pending = fetchWithRetry('source', 'GET /x', url(), {})
    await vi.advanceTimersByTimeAsync(1999)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    const r = await pending
    expect(r.status).toBe(200)
    expect(retriesOf(r)).toBe(1)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(log.logInfo).toHaveBeenCalledWith(expect.stringContaining('rate-limited (HTTP 503) — retrying in 2s (1/4)'), 'source')
  })

  it('backs off exponentially (1s, 2s, 4s, 8s) when there is no Retry-After, then gives up', async () => {
    fetchMock.mockImplementation(async () => res(429))
    const pending = fetchWithRetry('target', 'GET /x', url(), {})
    await vi.advanceTimersByTimeAsync(1000)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(2000)
    expect(fetchMock).toHaveBeenCalledTimes(3)
    await vi.advanceTimersByTimeAsync(4000)
    expect(fetchMock).toHaveBeenCalledTimes(4)
    await vi.advanceTimersByTimeAsync(8000)
    const r = await pending
    // initial try + 4 retries, then the last 429 is handed back to the caller
    expect(fetchMock).toHaveBeenCalledTimes(5)
    expect(r.status).toBe(429)
    expect(retriesOf(r)).toBe(4)
  })

  it('caps a long Retry-After at 15 seconds', async () => {
    fetchMock.mockResolvedValueOnce(res(503, { 'retry-after': '600' })).mockResolvedValueOnce(res(200))
    const pending = fetchWithRetry('source', 'GET /x', url(), {})
    await vi.advanceTimersByTimeAsync(14999)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect((await pending).status).toBe(200)
  })

  it('retries a POST on 429 too, since the request was not processed', async () => {
    fetchMock.mockResolvedValueOnce(res(429, { 'retry-after': '1' })).mockResolvedValueOnce(res(201))
    const pending = fetchWithRetry('target', 'POST /x', url(), { method: 'POST' })
    await vi.advanceTimersByTimeAsync(1000)
    expect((await pending).status).toBe(201)
  })

  it('waits for a short x-ratelimit-reset (a delta in seconds) plus half a second', async () => {
    fetchMock.mockResolvedValueOnce(res(429, { 'x-ratelimit-reset': '3' })).mockResolvedValueOnce(res(200))
    const pending = fetchWithRetry('source', 'GET /x', url(), {})
    await vi.advanceTimersByTimeAsync(3499)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect((await pending).status).toBe(200)
  })

  it('accepts x-ratelimit-reset as epoch seconds', async () => {
    const resetAt = Math.floor(Date.now() / 1000) + 5
    fetchMock.mockResolvedValueOnce(res(429, { 'x-ratelimit-reset': String(resetAt) })).mockResolvedValueOnce(res(200))
    const pending = fetchWithRetry('source', 'GET /x', url(), {})
    await vi.advanceTimersByTimeAsync(6000)
    expect((await pending).status).toBe(200)
  })
})

describe('fetchWithRetry: exhausted rate-limit window', () => {
  it('returns the 429 at once and then fails fast for the whole route until the reset', async () => {
    const orgA = '11111111-1111-1111-1111-111111111111'
    const orgB = '22222222-2222-2222-2222-222222222222'
    const reset = Math.floor(Date.now() / 1000) + 600
    fetchMock.mockResolvedValue(res(429, { 'x-ratelimit-reset': String(reset) }))

    const first = await fetchWithRetry('source', 'GET limits', url(`/accounts/api/cs/organizations/${orgA}/limits`), {})
    expect(first.status).toBe(429)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(log.logInfo).toHaveBeenCalledWith(expect.stringContaining('rate limit used up until'), 'source')

    // a different org id is the same route, so it shares the spent budget
    const second = await fetchWithRetry('source', 'GET limits', url(`/accounts/api/cs/organizations/${orgB}/limits`), {})
    expect(second.status).toBe(429)
    expect(second.statusText).toBe('rate limit window used up')
    expect(fetchMock).toHaveBeenCalledTimes(1)

    // the other side (target) has its own budget
    fetchMock.mockResolvedValue(res(200))
    expect((await fetchWithRetry('target', 'GET limits', url(`/accounts/api/cs/organizations/${orgA}/limits`), {})).status).toBe(200)

    // once the window has reset the route works again
    await vi.advanceTimersByTimeAsync(601 * 1000)
    expect((await fetchWithRetry('source', 'GET limits', url(`/accounts/api/cs/organizations/${orgA}/limits`), {})).status).toBe(200)
  })

  it('treats numeric path segments as ids when building the route key', async () => {
    const reset = Math.floor(Date.now() / 1000) + 600
    fetchMock.mockResolvedValue(res(429, { 'x-ratelimit-reset': String(reset) }))
    await fetchWithRetry('source', 'GET', url('/numeric-route/101/items'), {})
    await fetchWithRetry('source', 'GET', url('/numeric-route/202/items'), {})
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})

describe('fetchWithRetry: network errors', () => {
  it('retries a GET after a dropped connection', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('fetch failed')).mockResolvedValueOnce(res(200))
    const pending = fetchWithRetry('source', 'GET /x', url(), {})
    await vi.advanceTimersByTimeAsync(1000)
    const r = await pending
    expect(r.status).toBe(200)
    expect(retriesOf(r)).toBe(1)
    expect(log.logInfo).toHaveBeenCalledWith(expect.stringContaining('network error (fetch failed) — retrying in 1s (1/4)'), 'source')
  })

  it('treats a missing method as GET', async () => {
    fetchMock.mockRejectedValueOnce(new Error('boom')).mockResolvedValueOnce(res(200))
    const pending = fetchWithRetry('source', 'x', url(), { headers: {} })
    await vi.advanceTimersByTimeAsync(1000)
    expect((await pending).status).toBe(200)
  })

  it('does not retry a POST: it might have reached the server', async () => {
    fetchMock.mockRejectedValue(new TypeError('fetch failed'))
    await expect(fetchWithRetry('target', 'POST /x', url(), { method: 'POST' })).rejects.toThrow('fetch failed')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('gives up on a GET after the retry limit and throws the last error', async () => {
    fetchMock.mockImplementation(async () => {
      throw new Error('ECONNRESET')
    })
    const pending = fetchWithRetry('source', 'GET /x', url(), {})
    const assertion = expect(pending).rejects.toThrow('ECONNRESET')
    await vi.advanceTimersByTimeAsync(1000 + 2000 + 4000 + 8000)
    await assertion
    expect(fetchMock).toHaveBeenCalledTimes(5)
  })
})

describe('fetchWithRetry: concurrency', () => {
  it('runs at most 3 requests per org at once and starts the next as one finishes', async () => {
    const gates: Array<(r: Response) => void> = []
    fetchMock.mockImplementation(() => new Promise<Response>((resolve) => gates.push(resolve)))

    const calls = Array.from({ length: 5 }, () => fetchWithRetry('source', 'GET', url(), {}))
    await vi.advanceTimersByTimeAsync(0)
    expect(fetchMock).toHaveBeenCalledTimes(3)

    gates[0](res(200))
    await vi.advanceTimersByTimeAsync(0)
    expect(fetchMock).toHaveBeenCalledTimes(4)

    gates[1](res(200))
    await vi.advanceTimersByTimeAsync(0)
    expect(fetchMock).toHaveBeenCalledTimes(5)

    for (const g of gates.slice(2)) g(res(200))
    expect((await Promise.all(calls)).map((r) => r.status)).toEqual([200, 200, 200, 200, 200])
  })

  it('releases the slot when a request throws', async () => {
    fetchMock.mockImplementation(async () => {
      throw new Error('nope')
    })
    for (let i = 0; i < 4; i++) await expect(fetchWithRetry('target', 'POST', url(), { method: 'POST' })).rejects.toThrow('nope')
    fetchMock.mockResolvedValue(res(200))
    expect((await fetchWithRetry('target', 'POST', url(), { method: 'POST' })).status).toBe(200)
  })
})

describe('networkReason', () => {
  it('appends the underlying cause code', () => {
    expect(networkReason(Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } }))).toBe('fetch failed (ECONNRESET)')
  })

  it('falls back to the cause message', () => {
    expect(networkReason(Object.assign(new TypeError('fetch failed'), { cause: { message: 'socket hang up' } }))).toBe('fetch failed (socket hang up)')
  })

  it('returns just the message when there is no cause', () => {
    expect(networkReason(new Error('plain'))).toBe('plain')
  })
})
