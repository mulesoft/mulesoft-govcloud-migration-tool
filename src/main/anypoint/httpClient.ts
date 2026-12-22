/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { accessTokenFor, getSession, refreshAfterUnauthorized, sessionExpired, type SessionInfo } from './authenticate'
import { logError, logInfo, type LogHttp } from '../logging/logger'
import { fetchWithRetry, retriesOf } from './rateLimit'

export function joinUrl(baseUrl: string, path: string, params?: Record<string, string | number | boolean>): string {
  const url = new URL(path, baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`)
  if (params) {
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v))
  }
  return url.toString()
}

// Extracts the item array from an Anypoint Accounts API response, which
// varies between a bare array and an envelope ({ data: [...] } / { members: [...] }).
export function extractArray(body: unknown): Record<string, unknown>[] {
  if (Array.isArray(body)) return body as Record<string, unknown>[]
  if (body && typeof body === 'object') {
    const obj = body as Record<string, unknown>
    for (const key of ['data', 'members', 'teams', 'organizations', 'environments', 'content']) {
      if (Array.isArray(obj[key])) return obj[key] as Record<string, unknown>[]
    }
  }
  return []
}

export function requireSession(label: 'source' | 'target'): SessionInfo {
  const session = getSession(label)
  if (!session) {
    throw new Error(`${label}: not logged in — connect this org before fetching or replicating inventory`)
  }
  return session
}

// Every call that carries the org's bearer token goes through here. It sends
// the current (refreshed if due) token, and on a 401 refreshes once and
// retries once: a 401 means the request wasn't processed, so that is safe
// for every method. `rateLimited: false` sends a single plain fetch.
export async function authorizedFetch(
  label: 'source' | 'target',
  what: string,
  url: string,
  init: RequestInit,
  opts: { rateLimited?: boolean } = {}
): Promise<Response> {
  const send = async (token: string): Promise<Response> => {
    const headers = new Headers(init.headers)
    headers.set('Authorization', `Bearer ${token}`)
    const req = { ...init, headers }
    return opts.rateLimited === false ? fetch(url, req) : fetchWithRetry(label, what, url, req)
  }
  const token = await accessTokenFor(label)
  const res = await send(token)
  if (res.status !== 401) return res
  if (await refreshAfterUnauthorized(label, token)) {
    await res.body?.cancel().catch(() => undefined)
    logInfo(`${what} got HTTP 401 — retrying once with the refreshed token`, label)
    return send(await accessTokenFor(label))
  }
  if (sessionExpired(label)) logError(`${label} session has expired — sign in to this org again to continue`, label)
  return res
}

export async function authedGet(
  label: 'source' | 'target',
  path: string,
  params?: Record<string, string | number | boolean>,
  extraHeaders?: Record<string, string>
): Promise<unknown> {
  const session = requireSession(label)
  const started = Date.now()

  // Live as the call starts; the run log gets the outcome line below, with its timing.
  logInfo(`GET ${path}`, label)

  let res: Response
  try {
    res = await authorizedFetch(label, `GET ${path}`, joinUrl(session.baseUrl, path, params), {
      headers: { Accept: 'application/json', ...extraHeaders }
    })
  } catch (err) {
    logError(`GET ${path} — network error: ${(err as Error).message}`, label, callInfo('GET', path, started))
    throw err
  }

  if (!res.ok) {
    const text = await res.text().catch(() => '')
    logError(`GET ${path} failed (HTTP ${res.status})`, label, callInfo('GET', path, started, res), { detail: text || undefined })
    throw Object.assign(new Error(`${label}: GET ${path} failed (HTTP ${res.status})`), { status: res.status })
  }

  logInfo(`GET ${path} (HTTP ${res.status})`, label, callInfo('GET', path, started, res))
  return res.json()
}

// The HTTP fields of a run-log entry for one call.
function callInfo(method: string, path: string, started: number, res?: Response): LogHttp {
  return { method, path, status: res?.status, durationMs: Date.now() - started, retries: res ? retriesOf(res) : undefined }
}

// HTTP status of an error thrown by authedGet, if it was an HTTP failure.
export function httpStatusOf(err: unknown): number | undefined {
  const status = (err as { status?: unknown } | null)?.status
  return typeof status === 'number' ? status : undefined
}

export const MAX_ARTIFACT_BYTES = 500 * 1024 * 1024

const mb = (bytes: number): string => `${Math.ceil(bytes / 1024 / 1024)} MB`

// A file over MAX_ARTIFACT_BYTES (F92): its size when known, and the limit.
// `size`: "612 MB, larger than …" for callers that name the file themselves.
export class TooLargeError extends Error {
  readonly size: string
  constructor(what: string, bytes?: number) {
    const size = `${bytes ? mb(bytes) : `over ${mb(MAX_ARTIFACT_BYTES)}`}, larger than this tool's ${mb(MAX_ARTIFACT_BYTES)} limit for one file`
    super(`${what} is ${size}`)
    this.size = size
  }
}

async function readCapped(res: Response, what: string): Promise<Buffer> {
  const declared = Number(res.headers.get('content-length') ?? 0)
  if (declared > MAX_ARTIFACT_BYTES) throw new TooLargeError(what, declared)
  const buf = Buffer.from(await res.arrayBuffer())
  if (buf.length > MAX_ARTIFACT_BYTES) throw new TooLargeError(what, buf.length)
  return buf
}

export async function authedGetBinary(
  label: 'source' | 'target',
  path: string,
  extraHeaders?: Record<string, string>
): Promise<Buffer> {
  const session = requireSession(label)
  const started = Date.now()

  logInfo(`GET ${path} (binary)`, label)

  let res: Response
  try {
    res = await authorizedFetch(label, `GET ${path}`, joinUrl(session.baseUrl, path), {
      headers: { Accept: 'application/octet-stream', ...extraHeaders }
    })
  } catch (err) {
    logError(`GET ${path} — network error: ${(err as Error).message}`, label, callInfo('GET', path, started))
    throw err
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    logError(`GET ${path} failed (HTTP ${res.status})`, label, callInfo('GET', path, started, res), { detail: text || undefined })
    throw new Error(`${label}: GET ${path} failed (HTTP ${res.status})`)
  }
  logInfo(`GET ${path} (binary, HTTP ${res.status})`, label, callInfo('GET', path, started, res))
  return readCapped(res, path)
}

// For pre-signed storage links returned by Exchange. The bearer token is
// deliberately NOT sent: the link points at a different host than the
// approved Anypoint ones, so credentials must never travel with it.
export async function downloadExternalHttps(label: 'source' | 'target', url: string): Promise<Buffer> {
  const parsed = new URL(url)
  if (parsed.protocol !== 'https:') throw new Error(`${label}: refusing non-HTTPS artifact link`)
  logInfo(`GET ${parsed.host}${parsed.pathname} (external artifact link, no credentials sent)`, label)
  const res = await fetch(parsed.toString())
  if (!res.ok) {
    logError(`External artifact download failed (HTTP ${res.status})`, label)
    throw new Error(`${label}: external artifact download failed (HTTP ${res.status})`)
  }
  return readCapped(res, 'artifact')
}

export async function authedPost(
  label: 'source' | 'target',
  path: string,
  body: unknown,
  opts?: { logBody?: boolean; extraHeaders?: Record<string, string> }
): Promise<unknown> {
  return authedSend('POST', label, path, body, opts?.logBody ?? true, opts?.extraHeaders)
}

export async function authedPut(
  label: 'source' | 'target',
  path: string,
  body: unknown,
  opts?: { logBody?: boolean }
): Promise<unknown> {
  return authedSend('PUT', label, path, body, opts?.logBody ?? true)
}

export async function authedPatch(label: 'source' | 'target', path: string, body: unknown, opts?: { logBody?: boolean }): Promise<unknown> {
  return authedSend('PATCH', label, path, body, opts?.logBody ?? true)
}

async function authedSend(
  method: 'POST' | 'PATCH' | 'PUT',
  label: 'source' | 'target',
  path: string,
  body: unknown,
  logBody = true,
  extraHeaders?: Record<string, string>
): Promise<unknown> {
  const session = requireSession(label)
  const started = Date.now()

  logInfo(`${method} ${path}`, label)
  // Callers pass logBody=false when the payload may carry secrets (e.g. app properties).
  // Bodies that are logged are redacted (logger.ts) before they're shown or stored.
  if (logBody) logInfo(`${method} ${path} request body: ${JSON.stringify(body)}`, label)

  let res: Response
  try {
    res = await authorizedFetch(label, `${method} ${path}`, joinUrl(session.baseUrl, path), {
      method,
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        ...extraHeaders
      },
      body: JSON.stringify(body)
    })
  } catch (err) {
    logError(`${method} ${path} — network error: ${(err as Error).message}`, label, callInfo(method, path, started))
    throw err
  }

  if (!res.ok) {
    const text = await res.text().catch(() => '')
    // Shown live cut to 300 chars as before; stored in full (in parts).
    logError(`${method} ${path} failed (HTTP ${res.status})`, label, callInfo(method, path, started, res), { detail: text || undefined })
    throw new Error(`${label}: ${method} ${path} failed (HTTP ${res.status})${text ? ` — ${text.slice(0, 300)}` : ''}`)
  }

  const text = await res.text()
  logInfo(`${method} ${path} succeeded (HTTP ${res.status})`, label, callInfo(method, path, started, res))
  return text ? JSON.parse(text) : {}
}

// Paginates a limit/offset endpoint until a short page is returned.
export async function paginate(
  label: 'source' | 'target',
  path: string,
  extraParams: Record<string, string | number | boolean>,
  pageSize: number
): Promise<Record<string, unknown>[]> {
  const all: Record<string, unknown>[] = []
  let offset = 0

  while (true) {
    const body = await authedGet(label, path, { ...extraParams, limit: pageSize, offset })
    const page = extractArray(body)
    all.push(...page)
    if (page.length < pageSize) break
    offset += pageSize
    if (offset > 5000) break // safety cap against a runaway loop on an unexpected response shape
  }

  logInfo(`${path} — ${all.length} record(s) across ${Math.ceil(all.length / pageSize) || 1} page(s)`, label)

  return all
}
