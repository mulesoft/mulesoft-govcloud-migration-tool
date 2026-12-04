/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

// HTTP helpers for the Exchange publish pipeline (EXCHANGE_PLAN.md E-3).
// Unlike httpClient.ts's one-line errors, every failure here carries the
// method, path, HTTP status, Anypoint request id and (redacted) response body
// so a failed publish can be traced from the log. Anypoint calls go through
// authorizedFetch (token refresh, per-org concurrency cap, 429/503 retry). Bearer tokens and
// signed download URLs never reach the log or the renderer.

import { createWriteStream, openAsBlob } from 'node:fs'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { ReadableStream as NodeReadableStream } from 'node:stream/web'
import { authorizedFetch, joinUrl, MAX_ARTIFACT_BYTES, requireSession, TooLargeError } from '../anypoint/httpClient'
import { networkReason } from '../anypoint/rateLimit'
import { logError, logInfo } from '../logging/logger'

const MAX_BODY = 64 * 1024

export interface HttpTrace {
  method: string
  path: string
  status?: number
  requestId?: string | null
  body?: string
}

export class HttpError extends Error {
  constructor(
    message: string,
    public readonly trace: HttpTrace
  ) {
    super(message)
  }
}

// Strips anything credential-like from text before it is logged or returned.
export function redact(text: string): string {
  return text
    .replace(/(Bearer\s+)[\w.~+/=-]+/gi, '$1[redacted]')
    .replace(/((?:X-Amz-(?:Signature|Credential|Security-Token)|Signature|AWSAccessKeyId|Expires)=)[^&\s"'<]+/gi, '$1[redacted]')
    .replace(
      /(<(StringToSign|StringToSignBytes|CanonicalRequest|CanonicalRequestBytes|SignatureProvided|AWSAccessKeyId)>)[\s\S]*?(<\/\2>)/gi,
      '$1[redacted]$3'
    )
    .replace(/("(?:access_token|accessToken|client_secret|token)"\s*:\s*")[^"]*/gi, '$1[redacted]')
}

// Headers can repeat (proxies add the same id again) — keep unique values.
function requestIdOf(res: Response): string | null {
  const raw = res.headers.get('x-request-id') ?? res.headers.get('x-anypnt-trx-id') ?? res.headers.get('x-amz-request-id')
  return raw ? [...new Set(raw.split(',').map((v) => v.trim()).filter(Boolean))].join(', ') : null
}

async function bodyText(res: Response): Promise<string> {
  const text = await res.text().catch(() => '')
  return redact(text.slice(0, MAX_BODY))
}

// Exchange errors are JSON ({ message, details } / { status, message }); S3
// errors are XML (<Message>). Falls back to the start of the body.
export function errorMessageOf(body: string | undefined): string {
  if (!body) return ''
  try {
    const parsed = JSON.parse(body) as Record<string, unknown>
    const parts = [parsed.message, parsed.details, parsed.error, parsed.description]
      .map((p) => (typeof p === 'string' ? p : p ? JSON.stringify(p) : ''))
      .filter(Boolean)
    if (parts.length > 0) return parts.join(' — ').slice(0, 1000)
  } catch {
    // not JSON
  }
  const xml = body.match(/<Message>([\s\S]*?)<\/Message>/i)
  return (xml ? xml[1] : body).slice(0, 300)
}

async function failure(
  method: string,
  path: string,
  res: Response,
  label: 'source' | 'target',
  quiet404 = false
): Promise<HttpError> {
  const body = await bodyText(res)
  const requestId = requestIdOf(res)
  const message = `${method} ${path} failed (HTTP ${res.status})${errorMessageOf(body) ? ` — ${errorMessageOf(body)}` : ''}`
  if (quiet404 && res.status === 404) logInfo(`GET ${path} — not found (HTTP 404)`, label)
  else logError(`${message}${requestId ? ` [request id ${requestId}]` : ''}`, label)
  return new HttpError(message, { method, path, status: res.status, requestId, body })
}

function networkFailure(method: string, path: string, err: unknown, label: 'source' | 'target'): HttpError {
  const message = `${method} ${path} — network error: ${networkReason(err)}`
  logError(message, label)
  return new HttpError(message, { method, path })
}

// `expect404`: a 404 is an expected answer (existence check), logged as info.
export async function exchangeGetJson(
  label: 'source' | 'target',
  path: string,
  opts: { expect404?: boolean } = {}
): Promise<{ json: Record<string, unknown>; trace: HttpTrace }> {
  const session = requireSession(label)
  logInfo(`GET ${path}`, label)
  let res: Response
  try {
    res = await authorizedFetch(label, `GET ${path}`, joinUrl(session.baseUrl, path), {
      headers: { Accept: 'application/json' }
    })
  } catch (err) {
    throw networkFailure('GET', path, err, label)
  }
  if (!res.ok) throw await failure('GET', path, res, label, opts.expect404)
  const json = (await res.json()) as Record<string, unknown>
  return { json, trace: { method: 'GET', path, status: res.status, requestId: requestIdOf(res) } }
}

// Streams a source file to disk. `link` is normally a pre-signed storage URL:
// fetched without any auth header. Only if it points at the source Anypoint
// host itself is the source bearer token sent. Only host + path are ever
// logged — never the query string (it carries the signature).
export async function downloadToFile(link: string, destination: string): Promise<{ bytes: number; trace: HttpTrace }> {
  const session = requireSession('source')
  const url = new URL(link, session.baseUrl)
  if (url.protocol !== 'https:') throw new Error('refusing a non-HTTPS download link')
  const path = `${url.host}${url.pathname}`
  const sameHost = url.host === new URL(session.baseUrl).host
  logInfo(`GET ${path} (download${sameHost ? '' : ', signed link, no credentials sent'})`, 'source')

  let res: Response
  try {
    res = sameHost
      ? await authorizedFetch('source', `GET ${path}`, url.toString(), {})
      : await fetch(url.toString())
  } catch (err) {
    throw networkFailure('GET', path, err, 'source')
  }
  if (!res.ok || !res.body) throw await failure('GET', path, res, 'source')
  const declared = Number(res.headers.get('content-length') ?? 0)
  if (declared > MAX_ARTIFACT_BYTES) {
    await res.body.cancel().catch(() => undefined)
    logError(`GET ${path} — ${declared} bytes, over the ${MAX_ARTIFACT_BYTES} byte limit: not downloaded`, 'source')
    throw new TooLargeError('the file', declared)
  }

  let bytes = 0
  const counter = new Transform({
    transform(chunk: Buffer, _enc, done) {
      bytes += chunk.length
      if (bytes > MAX_ARTIFACT_BYTES) {
        logError(`GET ${path} — over the ${MAX_ARTIFACT_BYTES} byte limit: download stopped`, 'source')
        done(new TooLargeError('the file'))
      } else done(null, chunk)
    }
  })
  await pipeline(Readable.fromWeb(res.body as unknown as NodeReadableStream<Uint8Array>), counter, createWriteStream(destination))
  return { bytes, trace: { method: 'GET', path, status: res.status, requestId: requestIdOf(res) } }
}

// Multipart publish (x-sync-publication: true makes Exchange answer with the
// final result instead of a publication-status URL to poll).
export async function postMultipart(
  label: 'source' | 'target',
  path: string,
  fields: Record<string, string>,
  files: { field: string; path: string; fileName: string }[]
): Promise<{ body: string; trace: HttpTrace }> {
  const session = requireSession(label)
  const form = new FormData()
  for (const [key, value] of Object.entries(fields)) form.append(key, value)
  for (const file of files) form.append(file.field, (await openAsBlob(file.path)) as Blob, file.fileName)

  logInfo(
    `POST ${path} form fields: ${JSON.stringify(fields)}; files ${files.map((f) => `${f.field}=${f.fileName}`).join(', ')}`,
    label
  )

  let res: Response
  try {
    res = await authorizedFetch(label, `POST ${path}`, joinUrl(session.baseUrl, path), {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'x-sync-publication': 'true'
      },
      body: form
    })
  } catch (err) {
    throw networkFailure('POST', path, err, label)
  }
  if (!res.ok) throw await failure('POST', path, res, label)
  const body = await bodyText(res)
  logInfo(`POST ${path} succeeded (HTTP ${res.status})`, label)
  return { body, trace: { method: 'POST', path, status: res.status, requestId: requestIdOf(res), body } }
}

// JSON PUT / PATCH (asset metadata after publish: tags, status).
export async function exchangeSendJson(
  label: 'source' | 'target',
  method: 'PUT' | 'PATCH',
  path: string,
  payload: unknown
): Promise<{ body: string; trace: HttpTrace }> {
  const session = requireSession(label)
  logInfo(`${method} ${path} request body: ${JSON.stringify(payload)}`, label)
  let res: Response
  try {
    res = await authorizedFetch(label, `${method} ${path}`, joinUrl(session.baseUrl, path), {
      method,
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(payload)
    })
  } catch (err) {
    throw networkFailure(method, path, err, label)
  }
  if (!res.ok) throw await failure(method, path, res, label)
  const body = await bodyText(res)
  logInfo(`${method} ${path} succeeded (HTTP ${res.status})`, label)
  return { body, trace: { method, path, status: res.status, requestId: requestIdOf(res), body } }
}
