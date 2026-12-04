/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { logInfo } from '../logging/logger'

const MAX_RETRIES = 4
const MAX_CONCURRENT = 3

// Discover/Plan fan out many lookups at once, which is what trips the 429s.
// Cap in-flight requests per org so bursts queue instead of being throttled.
const inFlight: Record<'source' | 'target', number> = { source: 0, target: 0 }
const waiters: Record<'source' | 'target', Array<() => void>> = { source: [], target: [] }

async function withSlot<T>(label: 'source' | 'target', fn: () => Promise<T>): Promise<T> {
  if (inFlight[label] >= MAX_CONCURRENT) await new Promise<void>((r) => waiters[label].push(r))
  else inFlight[label]++
  try {
    return await fn()
  } finally {
    const next = waiters[label].shift()
    if (next) next() // hand the slot straight to the next waiter
    else inFlight[label]--
  }
}

// Anypoint rate-limits (429) bursts of calls; a 429/503 means the request was
// not processed, so waiting and retrying is safe for every method.
export async function fetchWithRetry(
  label: 'source' | 'target',
  what: string,
  url: string,
  init: RequestInit
): Promise<Response> {
  return withSlot(label, () => attempt(label, what, url, init))
}

// How many times the call behind a response was retried (for the run log).
const retryCount = new WeakMap<Response, number>()
export function retriesOf(res: Response): number {
  return retryCount.get(res) ?? 0
}

// Node's fetch reports the real reason (ECONNRESET, UND_ERR_SOCKET, ...) on `cause`.
export function networkReason(err: unknown): string {
  const cause = (err as { cause?: { code?: string; message?: string } } | null)?.cause
  const detail = cause?.code ?? cause?.message
  return detail ? `${(err as Error).message} (${detail})` : (err as Error).message
}

// Some endpoints have a per-window budget (e.g. /accounts/api/cs/.../limits: 50 calls,
// x-ratelimit-reset = epoch seconds of the next 10-minute window). Once it's spent,
// retrying can't succeed before the reset, so calls to that route fail fast until then.
const MAX_WAIT_FOR_RESET_MS = 20000
const blockedUntil = new Map<string, number>()

// Route key: label + path with ids replaced, so every BG's /limits shares one budget entry.
function routeKey(label: string, url: string): string {
  const path = new URL(url).pathname
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '{id}')
    .replace(/\/\d+(?=\/|$)/g, '/{n}')
  return `${label} ${path}`
}

// Milliseconds until x-ratelimit-reset, which is epoch seconds (or a delta in seconds).
function msUntilReset(res: Response): number | undefined {
  const reset = Number(res.headers.get('x-ratelimit-reset'))
  if (!Number.isFinite(reset) || reset <= 0) return undefined
  return Math.max(0, reset > 1e9 ? reset * 1000 - Date.now() : reset * 1000)
}

// Exchange answers a burst of asset reads with HTTP 403 XAPI_ASSET_SEARCH for a minute or so, while the same reads
// work before and after (found live: 72 in one Exchange run, all fine two minutes later). Waited out like a 429.
const SEARCH_403_WAITS_MS = [5000, 10000, 20000, 30000]
async function isExchangeSearch403(url: string, res: Response): Promise<boolean> {
  if (res.status !== 403 || !new URL(url).pathname.startsWith('/exchange/')) return false
  return (await res.clone().text().catch(() => '')).includes('XAPI_ASSET_SEARCH')
}

async function attempt(label: 'source' | 'target', what: string, url: string, init: RequestInit): Promise<Response> {
  const key = routeKey(label, url)
  const until = blockedUntil.get(key)
  if (until && Date.now() < until) return new Response(null, { status: 429, statusText: 'rate limit window used up' })
  // A dropped connection on a GET is safe to repeat; other methods might have reached the server.
  const idempotent = !init.method || init.method === 'GET'
  let search403 = 0
  for (let attempt = 0; ; attempt++) {
    let res: Response
    try {
      res = await fetch(url, init)
    } catch (err) {
      if (!idempotent || attempt >= MAX_RETRIES) throw err
      const waitMs = 1000 * 2 ** attempt
      logInfo(`${what} network error (${networkReason(err)}) — retrying in ${Math.round(waitMs / 1000)}s (${attempt + 1}/${MAX_RETRIES})`, label)
      await new Promise((r) => setTimeout(r, waitMs))
      continue
    }
    retryCount.set(res, attempt)
    if (idempotent && search403 < SEARCH_403_WAITS_MS.length && (await isExchangeSearch403(url, res))) {
      const waitMs = SEARCH_403_WAITS_MS[search403++]
      logInfo(`${what} got HTTP 403 XAPI_ASSET_SEARCH (Exchange throttling) — retrying in ${waitMs / 1000}s (${search403}/${SEARCH_403_WAITS_MS.length})`, label)
      await new Promise((r) => setTimeout(r, waitMs))
      continue
    }
    if ((res.status !== 429 && res.status !== 503) || attempt >= MAX_RETRIES) return res
    const resetMs = res.status === 429 ? msUntilReset(res) : undefined
    if (resetMs !== undefined && resetMs > MAX_WAIT_FOR_RESET_MS) {
      blockedUntil.set(key, Date.now() + resetMs)
      const at = new Date(Date.now() + resetMs).toLocaleTimeString()
      logInfo(`${what} rate limit used up until ${at} — skipping calls to this endpoint until then`, label)
      return res
    }
    const retryAfter = Number(res.headers.get('retry-after'))
    const waitMs =
      resetMs !== undefined
        ? resetMs + 500
        : Math.min(Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 1000 * 2 ** attempt, 15000)
    logInfo(`${what} rate-limited (HTTP ${res.status}) — retrying in ${Math.round(waitMs / 1000)}s (${attempt + 1}/${MAX_RETRIES})`, label)
    await new Promise((r) => setTimeout(r, waitMs))
  }
}
