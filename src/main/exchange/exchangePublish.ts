/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

// Exchange Execute (EXCHANGE_PLAN.md E-3): publishes ONE source version into
// its mapped target business group. The renderer calls this per Plan item in
// Plan order (dependencies first) and stops dependents of a failed version,
// so nothing here recurses. Everything is re-checked live rather than trusted
// from the renderer: the business group mapping, whether the target already
// has the version, and that every dependency is in the target.
//
// Steps: target check → fetch_detail → dependencies → download → verify →
// prepare (packageRewrite) → upload (multipart, x-sync-publication) →
// metadata (tags PUT / deprecated PATCH) → cleanup. Each step logs; failures
// carry the request id. Signed links are never logged with their query
// string and never sent with the bearer token (exchangeHttp.ts).

import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { logError, logInfo } from '../logging/logger'
import { TooLargeError } from '../anypoint/httpClient'
import { EXCHANGE_TYPE_SET, exchangeVersionKey, type ExchangeVersionRef } from '../../shared/exchangeTypes'
import { businessGroupMapping, str, type BusinessGroupMapping } from './exchangeDiscover'
import { validRef } from './exchangePlan'
import { downloadToFile, errorMessageOf, exchangeGetJson, exchangeSendJson, HttpError, postMultipart } from './exchangeHttp'
import { publishProfile, type PublishFile } from './publishProfiles'
import { packageRewriter, rewriteText } from './packageRewrite'
import { rewriteZip } from './zipRewrite'
import { leftoverMessage, NOTE_SEPARATOR, removeWithRetry, type RemoveResult } from './tempFiles'

export const EXCHANGE_TEMP_ROOT = join(tmpdir(), 'govcloud-migration', 'exchange')

const ENC = encodeURIComponent
// Publish form field -> root exchange.json key Exchange checks it against.
const EXCHANGE_JSON_KEYS: Record<string, string> = {
  name: 'name',
  'properties.mainFile': 'main',
  'properties.apiVersion': 'apiVersion'
}
// After a 502/503/504 on upload: how often / how long to look for the version.
const GATEWAY_CHECKS = 6
const GATEWAY_CHECK_MS = 10 * 1000

export interface ExchangePublishResult {
  status: 'created' | 'skipped'
  detail: string
}

// Called on app start: removes files left behind by a crashed run.
export async function sweepExchangeTemp(): Promise<void> {
  const res = await removeWithRetry(EXCHANGE_TEMP_ROOT, { recursive: true })
  if (!res.ok) logError(`Exchange temp cleanup failed (${res.code}). ${leftoverMessage(EXCHANGE_TEMP_ROOT, process.platform)}`)
}

// A failure of one step; the message names the step and the request id.
function stepError(step: string, err: unknown): Error {
  if (err instanceof HttpError) {
    const msg = errorMessageOf(err.trace.body)
    const id = err.trace.requestId ? ` [request id ${err.trace.requestId}]` : ''
    return new Error(`${step}: HTTP ${err.trace.status ?? '—'}${msg ? ` — ${msg}` : ''}${id}`)
  }
  return new Error(`${step}: ${(err as Error).message}`)
}

async function inTarget(groupId: string, assetId: string, version: string): Promise<boolean> {
  try {
    await exchangeGetJson('target', `/exchange/api/v2/assets/${ENC(groupId)}/${ENC(assetId)}/${ENC(version)}`, { expect404: true })
    return true
  } catch (err) {
    if (err instanceof HttpError && err.trace.status === 404) return false
    throw err
  }
}

async function hashFile(path: string, algorithm: 'sha1' | 'md5'): Promise<string> {
  const hash = createHash(algorithm)
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer)
  return hash.digest('hex')
}

// Text labels of a version (strings or { value } objects).
function labelsOf(detail: Record<string, unknown>): string[] {
  const list = Array.isArray(detail.labels) ? detail.labels : []
  return list
    .map((l) => (typeof l === 'string' ? l : l && typeof l === 'object' ? String((l as Record<string, unknown>).value ?? '') : ''))
    .filter(Boolean)
}

function fileLabel(f: PublishFile): string {
  return `${f.classifier ?? 'pom'}.${f.packaging}`
}

// A temp file nobody needs any more. If it stays locked it is only logged: the
// version's folder is deleted (and reported) as a whole when the step ends.
async function dropTemp(name: string, path: string): Promise<void> {
  const res = await removeWithRetry(path)
  if (!res.ok) logError(`${name}: couldn't delete ${path} (${res.code}) — the folder is cleaned up at the end`)
}

// download → verify → prepare one file of the publish profile.
async function prepareFile(
  name: string,
  ref: ExchangeVersionRef,
  dir: string,
  file: PublishFile,
  targetGroupId: string,
  fields: Record<string, string>,
  mapping: BusinessGroupMapping
): Promise<{ field: string; path: string; fileName: string }> {
  const label = fileLabel(file)
  const fileName = `${ref.assetId}-${ref.version}${file.classifier ? `-${file.classifier}` : ''}.${file.packaging}`
  const downloaded = join(dir, fileName)

  const link = str(file.entry.externalLink) ?? str(file.entry.downloadURL)
  if (!link) throw new Error(`download: ${label} has no download link`)
  let bytes: number
  try {
    bytes = (await downloadToFile(link, downloaded)).bytes
  } catch (err) {
    // F92: the limit stays; the message says what to do instead.
    if (err instanceof TooLargeError) {
      throw new Error(
        `download ${label}: ${err.message}. Publish ${ref.assetId} ${ref.version} in the target's Exchange by hand ` +
          "(download it from the source's Exchange, then upload it), then resolve its follow-up on the Report tab"
      )
    }
    throw stepError(`download ${label}`, err)
  }

  // verify — against Exchange's sha1 (or md5) when it gives one.
  const algorithm = typeof file.entry.sha1 === 'string' ? 'sha1' : typeof file.entry.md5 === 'string' ? 'md5' : null
  if (algorithm) {
    const hash = await hashFile(downloaded, algorithm)
    const expected = String(file.entry[algorithm]).toLowerCase()
    if (hash !== expected) throw new Error(`verify ${label}: ${algorithm} mismatch (expected ${expected}, got ${hash})`)
  }
  logInfo(`${name}: ${label} downloaded (${bytes} bytes${algorithm ? `, ${algorithm} ok` : ', no checksum to verify'})`, 'source')

  // prepare — zips / jars: every exchange.json, mapped path segment and text
  // file; single text files (pom, yaml, wsdl…): mapped ids replaced.
  const prepared = join(dir, `prepared-${fileName}`)
  try {
    if (file.packaging === 'zip' || file.packaging === 'jar') {
      const rootFields = Object.fromEntries(
        Object.entries(fields)
          .filter(([field]) => EXCHANGE_JSON_KEYS[field])
          .map(([field, value]) => [EXCHANGE_JSON_KEYS[field], value])
      )
      // One pass, file to file, one entry in memory at a time.
      const rewriter = packageRewriter(targetGroupId, mapping.orgIdMapping, mapping.sourceOrgIds, rootFields)
      await rewriteZip(downloaded, prepared, rewriter.edit)
      const rewrite = rewriter.result()
      // Dependencies named only inside the zip: an unmapped source group can't
      // be published; anything else (MuleSoft-provided) must be in the target as-is.
      for (const dep of rewrite.unmappedDependencies) {
        const depKey = exchangeVersionKey(dep.groupId, dep.assetId, dep.version)
        if (mapping.sourceOrgIds.has(dep.groupId)) throw new Error(`${depKey} (in ${dep.file}) is in an unmapped business group`)
        if (!(await inTarget(dep.groupId, dep.assetId, dep.version))) {
          throw new Error(`${depKey} (in ${dep.file}) is not available in the target`)
        }
      }
      for (const w of rewrite.warnings) logInfo(`${name}: ${w}`, 'target')
      if (!rewrite.changed) {
        await dropTemp(name, prepared)
        logInfo(`${name}: ${label} has no source ids — uploaded as-is`, 'target')
        return { field: file.field, path: downloaded, fileName }
      }
      // The download's use is done once its rewritten copy exists.
      await dropTemp(name, downloaded)
      const lines = rewrite.changes.reduce((n, c) => n + c.changes.length + (c.renamedTo ? 1 : 0), 0)
      logInfo(`${name}: ${label} rewritten — ${rewrite.changes.length} file(s), ${lines} change(s)`, 'target')
    } else {
      const rewrite = rewriteText(await readFile(downloaded), mapping.orgIdMapping, mapping.sourceOrgIds, label)
      for (const w of rewrite.warnings) logInfo(`${name}: ${w}`, 'target')
      if (!rewrite.changed) return { field: file.field, path: downloaded, fileName }
      await writeFile(prepared, rewrite.content)
      await dropTemp(name, downloaded)
      logInfo(`${name}: ${label} rewritten — ${rewrite.changes.join('; ')}`, 'target')
    }
  } catch (err) {
    throw stepError(`prepare ${label}`, err)
  }
  return { field: file.field, path: prepared, fileName }
}

// Tags and a deprecated status, after the publish. A failure here doesn't
// undo the publish — it comes back as a note on the created result.
async function applyMetadata(name: string, base: string, detail: Record<string, unknown>): Promise<string[]> {
  const notes: string[] = []
  const labels = labelsOf(detail)
  if (labels.length > 0) {
    try {
      await exchangeSendJson('target', 'PUT', `${base}/tags`, labels.map((value) => ({ value })))
      notes.push(`${labels.length} tag(s) applied`)
    } catch (err) {
      notes.push(`tags not applied — ${stepError('metadata', err).message}`)
    }
  }
  if (String(detail.status ?? '').toLowerCase() === 'deprecated') {
    try {
      await exchangeSendJson('target', 'PATCH', `${base}/status`, { status: 'deprecated' })
      notes.push('marked deprecated')
    } catch (err) {
      notes.push(`deprecated status not applied — ${stepError('metadata', err).message}`)
    }
  }
  if (notes.some((n) => n.includes('not applied'))) logError(`${name}: ${notes.join('; ')}`, 'target')
  return notes
}

export async function publishExchangeVersion(args: unknown): Promise<ExchangePublishResult> {
  if (!validRef(args)) throw new Error('Exchange version is invalid')
  const ref: ExchangeVersionRef = { groupId: args.groupId, assetId: args.assetId, version: args.version }
  const key = exchangeVersionKey(ref.groupId, ref.assetId, ref.version)

  // Served by the catalog's session memory after the first read.
  const mapping = await businessGroupMapping()
  if (!mapping.sourceOrgIds.has(ref.groupId)) throw new Error(`${key} is not owned by a source business group`)
  const target = mapping.targetFor.get(ref.groupId)
  if (!target) throw new Error(`${key}: its business group has no business group with the same name in the target`)
  const base = `/exchange/api/v2/assets/${ENC(target.id)}/${ENC(ref.assetId)}/${ENC(ref.version)}`

  try {
    if (await inTarget(target.id, ref.assetId, ref.version)) {
      logInfo(`${key}: already in the target (${target.name}) — skipped`, 'target')
      return { status: 'skipped', detail: `already in ${target.name}` }
    }
  } catch (err) {
    throw stepError('target check', err)
  }

  // fetch_detail — files[] (with the short-lived download links), type, deps.
  let detail: Record<string, unknown>
  try {
    detail = (await exchangeGetJson('source', `/exchange/api/v2/assets/${ENC(ref.groupId)}/${ENC(ref.assetId)}/${ENC(ref.version)}`)).json
  } catch (err) {
    throw stepError('fetch_detail', err)
  }
  const type = str(detail.type) ?? ''
  const name = `${str(detail.name) ?? ref.assetId} ${ref.version}`
  if (!EXCHANGE_TYPE_SET.has(type)) throw new Error(`fetch_detail: asset type ${type || 'unknown'} is not migrated by this tool`)

  // dependencies — Plan publishes them first; confirm each is in the target now.
  const deps = (Array.isArray(detail.dependencies) ? (detail.dependencies as Record<string, unknown>[]) : [])
    .map((d) => ({ groupId: str(d.groupId) ?? '', assetId: str(d.assetId) ?? '', version: str(d.version) ?? '' }))
  for (const d of deps) {
    const depKey = exchangeVersionKey(d.groupId, d.assetId, d.version)
    if (!validRef(d)) throw new Error(`dependencies: malformed dependency ${depKey}`)
    const mapped = mapping.orgIdMapping.get(d.groupId)
    if (!mapped && mapping.sourceOrgIds.has(d.groupId)) throw new Error(`dependencies: ${depKey} is in an unmapped business group`)
    let found: boolean
    try {
      found = await inTarget(mapped ?? d.groupId, d.assetId, d.version)
    } catch (err) {
      throw stepError(`dependencies (${depKey})`, err)
    }
    if (!found) throw new Error(`dependencies: ${depKey} is not in the target yet — it must be published first`)
  }
  if (deps.length > 0) logInfo(`${name}: ${deps.length} dependency(ies) present in the target`, 'target')

  let profile: ReturnType<typeof publishProfile>
  try {
    profile = publishProfile(type, detail, mapping.orgIdMapping)
  } catch (err) {
    throw stepError('download', err)
  }

  await mkdir(EXCHANGE_TEMP_ROOT, { recursive: true })
  const dir = await mkdtemp(join(EXCHANGE_TEMP_ROOT, `${ref.assetId}-${ref.version}-`.replace(/[^A-Za-z0-9._-]/g, '_')))
  // cleanup — this version's files, as soon as the upload has answered (not
  // after the metadata calls or the gateway checks); again in `finally`.
  // Runs once; later calls get the same answer, so a locked folder isn't retried twice.
  let cleaned: Promise<RemoveResult> | undefined
  const cleanup = (): Promise<RemoveResult> =>
    (cleaned ??= removeWithRetry(dir, { recursive: true }).then((res) => {
      if (!res.ok) logError(`${name}: couldn't delete ${dir} (${res.code}) — left behind`, 'target')
      return res
    }))
  try {
    const files: { field: string; path: string; fileName: string }[] = []
    for (const file of profile.files) files.push(await prepareFile(name, ref, dir, file, target.id, profile.fields, mapping))

    // upload — one multipart publish into the mapped target business group.
    try {
      const res = await postMultipart(
        'target',
        `/exchange/api/v2/organizations/${ENC(target.id)}/assets/${ENC(target.id)}/${ENC(ref.assetId)}/${ENC(ref.version)}`,
        profile.fields,
        files
      ).finally(cleanup)
      // A synchronous publication can still report a failed status in the body.
      let parsed: Record<string, unknown> = {}
      try {
        parsed = JSON.parse(res.body) as Record<string, unknown>
      } catch {
        // empty / non-JSON success body
      }
      if (String(parsed.status ?? '').toLowerCase() === 'failed') {
        const id = res.trace.requestId ? ` [request id ${res.trace.requestId}]` : ''
        throw new Error(`upload: publication failed — ${errorMessageOf(res.body)}${id}`)
      }
    } catch (err) {
      const message = err instanceof HttpError ? errorMessageOf(err.trace.body) : ''
      if (err instanceof HttpError && (err.trace.status === 409 || /already exists/i.test(message))) {
        logInfo(`${name}: publish answered already exists — skipped`, 'target')
        return { status: 'skipped', detail: `already in ${target.name} (${message || `HTTP ${err.trace.status}`})` }
      }
      // A gateway error on a long upload (large jars) can come back while
      // Exchange still finishes the publication — check before calling it failed.
      if (!(err instanceof HttpError) || ![502, 503, 504].includes(err.trace.status ?? 0)) {
        throw err instanceof HttpError ? stepError('upload', err) : err
      }
      let found = false
      for (let i = 1; i <= GATEWAY_CHECKS && !found; i++) {
        logInfo(`${name}: upload answered HTTP ${err.trace.status} — checking the target (${i}/${GATEWAY_CHECKS})`, 'target')
        await new Promise((r) => setTimeout(r, GATEWAY_CHECK_MS))
        found = await inTarget(target.id, ref.assetId, ref.version).catch(() => false)
      }
      if (!found) throw stepError('upload', err)
      logInfo(`${name}: found in the target after HTTP ${err.trace.status} — publication went through`, 'target')
    }

    const notes = await applyMetadata(name, base, detail)
    // The publish went through; a folder that can't be deleted is a note and a follow-up, not a failure.
    const left = await cleanup()
    if (!left.ok) notes.push(leftoverMessage(dir, process.platform))
    logInfo(`${name}: published to ${target.name}`, 'target')
    return {
      status: 'created',
      detail: [`published to ${target.name}`, deps.length > 0 ? `${deps.length} dependency(ies)` : '', ...notes].filter(Boolean).join(NOTE_SEPARATOR)
    }
  } finally {
    // Always (a failed download / prepare never reaches the upload); its own errors don't change the result.
    await cleanup()
  }
}
