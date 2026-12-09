/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import AdmZip from 'adm-zip'
import { authedGet, authedPost, authorizedFetch, joinUrl, requireSession } from './httpClient'
import { logError, logInfo } from '../logging/logger'

// NOTE: the endpoints below follow the public MuleSoft docs (Application
// Manager deployments API, Exchange Maven facade) but have NOT been exercised
// against a live target org yet. Target discovery and the RTF resource
// settings in particular are best-effort — see the per-function comments.

export type DeployTargetKind = 'cloudhub2' | 'rtf' | 'hybrid'

export interface DeployTarget {
  id: string
  name: string
  kind: DeployTargetKind
  detail?: string
  runtimeVersions: string[]
}

export interface ListDeployTargetsArgs {
  orgId: string
  // Required for the ARM Hybrid targets endpoint (/armui/api/v1/targets),
  // which is env-scoped. If omitted, the hybrid fetch is skipped.
  envId?: string
}

export interface DeployArgs {
  targetOrgId: string
  targetEnvId: string
  kind: DeployTargetKind
  targetId: string
  appName: string
  version: string
  runtimeVersion?: string
  replicas: number
  vCores?: string
  cpuReserved?: string
  cpuLimit?: string
  memoryReserved?: string
  properties: Record<string, string>
  secureProperties?: Record<string, string>
}

export interface DeployResult {
  skipped?: boolean
  deploymentId?: string
  status?: string
  exchange?: { groupId: string; artifactId: string; version: string }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const APP_NAME = /^[a-z0-9][a-z0-9-]{1,41}$/
const VERSION = /^\d+\.\d+\.\d+(-[A-Za-z0-9.]+)?$/
const RUNTIME_VERSION = /^[0-9A-Za-z.:_-]{1,40}$/
const QUANTITY = /^\d+(\.\d+)?m?$|^\d+(\.\d+)?(Mi|Gi)?$/

function str(v: unknown): string | undefined {
  return typeof v === 'string' && v ? v : undefined
}

export function validateDeployArgs(a: DeployArgs): void {
  if (a.kind !== 'cloudhub2' && a.kind !== 'rtf' && a.kind !== 'hybrid') throw new Error(`Unsupported deployment target "${a.kind}"`)
  if (!UUID.test(a.targetOrgId)) throw new Error('Target business group id is invalid')
  if (!UUID.test(a.targetEnvId)) throw new Error('Target environment id is invalid')
  if (!a.targetId || !/^[0-9A-Za-z._-]{1,80}$/.test(a.targetId)) throw new Error('Deployment target id is invalid')
  if (!APP_NAME.test(a.appName)) {
    throw new Error('Application name must be 2–42 characters: lowercase letters, digits and hyphens, starting with a letter or digit')
  }
  if (!VERSION.test(a.version)) throw new Error('Version must look like 1.0.0')
  if (a.runtimeVersion && !RUNTIME_VERSION.test(a.runtimeVersion)) throw new Error('Runtime version is invalid')
  if (!Number.isInteger(a.replicas) || a.replicas < 1 || a.replicas > 8) throw new Error('Replicas must be between 1 and 8')
  for (const q of [a.vCores, a.cpuReserved, a.cpuLimit, a.memoryReserved]) {
    if (q && !QUANTITY.test(q)) throw new Error(`Invalid resource quantity "${q}"`)
  }
  for (const [k, v] of Object.entries({ ...(a.properties ?? {}), ...(a.secureProperties ?? {}) })) {
    if (!/^[A-Za-z0-9._-]{1,200}$/.test(k)) throw new Error(`Invalid property name "${k}"`)
    if (typeof v !== 'string' || v.length > 4000) throw new Error(`Invalid value for property "${k}"`)
  }
}

// Lists the places the target user can deploy to. The Runtime Fabric API's
// /targets endpoint returns shared spaces, private spaces and fabrics together
// (with their supported runtime versions); the /privatespaces and /fabrics
// listings are merged in as a fallback in case /targets omits any.
export async function listDeployTargets(args: ListDeployTargetsArgs): Promise<DeployTarget[]> {
  if (!UUID.test(args.orgId)) throw new Error('Target business group id is invalid')
  const base = `/runtimefabric/api/organizations/${args.orgId}`
  const armHeaders = args.envId ? { 'X-ANYPNT-ORG-ID': args.orgId, 'X-ANYPNT-ENV-ID': args.envId } : undefined
  const [targets, spaces, fabrics, armTargets] = await Promise.allSettled([
    authedGet('target', `${base}/targets`),
    authedGet('target', `${base}/privatespaces`),
    authedGet('target', `${base}/fabrics`),
    armHeaders
      ? authedGet('target', '/armui/api/v1/targets', undefined, armHeaders)
      : Promise.reject(new Error('envId required for ARM targets'))
  ])
  const byId = new Map<string, DeployTarget>()

  if (targets.status === 'fulfilled') {
    for (const t of asArray(targets.value)) {
      const id = str(t.id)
      if (!id || t.isAvailableForDeployments === false) continue
      const type = (str(t.type) ?? '').toLowerCase()
      const label = type.includes('shared') ? 'Shared space' : type.includes('private') ? 'Private space' : undefined
      byId.set(id, {
        id,
        name: str(t.name) ?? id,
        kind: type.includes('fabric') || type === 'rtf' ? 'rtf' : 'cloudhub2',
        detail: [label, str(t.region)].filter(Boolean).join(' · ') || undefined,
        runtimeVersions: runtimeVersionsOf(t)
      })
    }
  } else {
    logError(`Could not list targets: ${(targets.reason as Error).message}`, 'target')
  }
  if (spaces.status === 'fulfilled') {
    for (const s of asArray(spaces.value)) {
      const id = str(s.id)
      if (id && !byId.has(id)) byId.set(id, { id, name: str(s.name) ?? id, kind: 'cloudhub2', detail: 'Private space', runtimeVersions: [] })
    }
  }
  if (fabrics.status === 'fulfilled') {
    for (const f of asArray(fabrics.value)) {
      const id = str(f.id)
      if (id && !byId.has(id)) byId.set(id, { id, name: str(f.name) ?? id, kind: 'rtf', detail: str(f.status), runtimeVersions: [] })
    }
  }
  // ARM Hybrid servers: /armui/api/v1/targets returns { data: [...] }.
  // Only SERVER-type entries with a numeric id are deployable.
  if (armTargets.status === 'fulfilled') {
    const rows = asArray((armTargets.value as Record<string, unknown>).data ?? armTargets.value)
    for (const t of rows) {
      if ((str(t.type) ?? '').toUpperCase() !== 'SERVER') continue
      const id = t.id != null ? String(t.id) : undefined
      if (!id || byId.has(id)) continue
      const details = t.details as Record<string, unknown> | undefined
      const runtimeVersion = str(details?.runtimeVersion)
      byId.set(id, {
        id,
        name: str(t.name) ?? id,
        kind: 'hybrid',
        detail: [str(t.status), runtimeVersion].filter(Boolean).join(' · ') || undefined,
        runtimeVersions: runtimeVersion ? [runtimeVersion] : []
      })
    }
  } else {
    logError(`Could not list ARM targets: ${(armTargets.reason as Error).message}`, 'target')
  }
  if (byId.size === 0 && targets.status === 'rejected' && spaces.status === 'rejected' && fabrics.status === 'rejected' && armTargets.status === 'rejected') {
    throw new Error(`target: could not list deployment targets — ${(targets.reason as Error).message}`)
  }
  logInfo(`Found ${byId.size} deployment target(s)`, 'target')
  return [...byId.values()]
}

// Application Manager expects "<baseVersion>:<tag>", e.g. "4.13.0:16e-java17".
function runtimeVersionsOf(t: Record<string, unknown>): string[] {
  const out: string[] = []
  for (const rt of asArray(t.runtimes)) {
    for (const v of asArray(rt.versions)) {
      const base = str(v.baseVersion)
      const tag = str(v.tag)
      if (base && tag) out.push(`${base}:${tag}`)
    }
  }
  return out
}

function asArray(body: unknown): Record<string, unknown>[] {
  if (Array.isArray(body)) return body as Record<string, unknown>[]
  const o = body as { items?: unknown; data?: unknown; content?: unknown } | null
  const items = o?.items ?? o?.data ?? o?.content
  return Array.isArray(items) ? (items as Record<string, unknown>[]) : []
}

// Returns the JAR's embedded pom with project coordinates rewritten to the
// target org/asset, or undefined if there is none or it can't be rewritten safely.
function rekeyedPom(jar: Buffer, groupId: string, artifactId: string, version: string): string | undefined {
  try {
    const entry = new AdmZip(jar).getEntries().find((e) => /^META-INF\/maven\/[^/]+\/[^/]+\/pom\.xml$/.test(e.entryName))
    if (!entry) return undefined
    const xml = entry.getData().toString('utf8')
    // A <parent> block carries its own groupId/version, so first-match rewriting would hit the wrong ones.
    if (/<parent>/.test(xml)) return undefined
    const tags = [
      ['groupId', groupId],
      ['artifactId', artifactId],
      ['version', version]
    ] as const
    let out = xml
    for (const [tag, value] of tags) {
      const re = new RegExp(`<${tag}>[^<]*</${tag}>`)
      if (!re.test(out)) return undefined
      out = out.replace(re, `<${tag}>${value}</${tag}>`)
    }
    return out
  } catch {
    return undefined
  }
}

// Publishes the JAR into the TARGET org's Exchange as a mule-application asset
// owned by the target business group — CH2/RTF deployments reference Exchange.
// Uses the Exchange REST API on the login host (the Maven facade rejects
// uploads with a 412 "runId parameter is missing" precondition error).
export async function publishToTargetExchange(
  orgId: string,
  artifactId: string,
  version: string,
  jar: Buffer
): Promise<{ groupId: string; artifactId: string; version: string }> {
  // The app's Exchange id defaults to its name, but an API Manager asset created for
  // autodiscovery can already own that id (type http-api, pom only). Never reuse a
  // non-application asset: publish the app under "<name>-app" instead.
  const assetPath = (id: string): string => `/exchange/api/v2/assets/${orgId}/${id}/${version}`
  const lookup = async (id: string): Promise<'missing' | 'app' | 'other'> => {
    try {
      const a = (await authedGet('target', assetPath(id))) as { files?: { classifier?: string }[] }
      return a.files?.some((f) => f.classifier === 'mule-application') ? 'app' : 'other'
    } catch (err) {
      if (/HTTP 404/.test((err as Error).message)) return 'missing'
      throw err
    }
  }
  let existing = await lookup(artifactId)
  if (existing === 'other') {
    artifactId = `${artifactId}-app`.slice(0, 60)
    logInfo(`Exchange id is taken by a non-application asset — publishing the app as ${artifactId}`, 'target')
    existing = await lookup(artifactId)
  }
  if (existing === 'app') {
    logInfo(`${artifactId}:${version} already exists in target Exchange — reusing it`, 'target')
    return { groupId: orgId, artifactId, version }
  }
  const session = requireSession('target')
  const apiPath = `/exchange/api/v2/organizations/${orgId}/assets/${orgId}/${artifactId}/${version}`
  logInfo(`POST ${apiPath} (${jar.length} bytes)`, 'target')

  const form = new FormData()
  // Prefer the app's own pom (re-keyed to the target org) so Exchange records
  // its real dependencies; a bare generated pom made the CH2 agent fail with
  // a ResourceRef NPE. Exchange rejects name/type fields alongside a pom.
  const pom = rekeyedPom(jar, orgId, artifactId, version)
  if (pom) {
    form.set('files.pom', new Blob([pom], { type: 'application/xml' }), 'pom.xml')
  } else {
    form.set('name', artifactId)
    form.set('type', 'app')
  }
  form.set('files.mule-application.jar', new Blob([jar as Uint8Array<ArrayBuffer>], { type: 'application/java-archive' }), `${artifactId}-${version}-mule-application.jar`)

  let res: Response
  try {
    res = await authorizedFetch(
      'target',
      `POST ${apiPath}`,
      joinUrl(session.baseUrl, apiPath),
      { method: 'POST', headers: { 'x-sync-publication': 'true', Accept: 'application/json' }, body: form },
      { rateLimited: false }
    )
  } catch (err) {
    logError(`POST ${apiPath} — network error: ${(err as Error).message}`, 'target')
    throw err
  }
  if (res.status === 409) {
    // A previous attempt (or an earlier deployment of the same name/version) already published
    // this asset. Exchange versions are immutable, so reuse it; bump the version to publish new bytes.
    const text = (await res.text().catch(() => '')).slice(0, 300)
    if (/ASSET_PRE_CONDITIONS_FAILED|already exists/i.test(text)) {
      logInfo(`${artifactId}:${version} already exists in target Exchange — reusing it`, 'target')
      return { groupId: orgId, artifactId, version }
    }
    logError(`POST ${apiPath} failed (HTTP 409) — ${text}`, 'target')
    throw new Error(`target: publishing to Exchange failed (HTTP 409) — ${text}`)
  }
  if (!res.ok) {
    const text = (await res.text().catch(() => '')).slice(0, 300)
    logError(`POST ${apiPath} failed (HTTP ${res.status})${text ? ` — ${text}` : ''}`, 'target')
    throw new Error(`target: publishing to Exchange failed (HTTP ${res.status})${text ? ` — ${text}` : ''}`)
  }
  await res.body?.cancel().catch(() => undefined) // body unused: free the connection now
  logInfo(`Published ${artifactId}:${version} to target Exchange`, 'target')
  return { groupId: orgId, artifactId, version }
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

// Exchange publishes asynchronously, and deploying a GAV it can't resolve yet fails
// with "No application with the provided GAV could be retrieved from Exchange".
// Wait until the asset is published and its mule-application file is listed.
export async function waitForExchangeAsset(
  ref: { groupId: string; artifactId: string; version: string },
  timeoutMs = 240_000
): Promise<void> {
  const path = `/exchange/api/v2/assets/${ref.groupId}/${ref.artifactId}/${ref.version}`
  const deadline = Date.now() + timeoutMs
  let delay = 1500
  for (;;) {
    try {
      const asset = (await authedGet('target', path)) as { status?: string; files?: { classifier?: string }[] }
      const published = !asset.status || asset.status === 'published'
      if (published && asset.files?.some((f) => f.classifier === 'mule-application')) {
        logInfo(`Exchange asset ${ref.artifactId}:${ref.version} is available`, 'target')
        return
      }
    } catch (err) {
      if (!/HTTP (404|409)/.test((err as Error).message)) throw err
    }
    if (Date.now() + delay > deadline) {
      throw new Error(`target: Exchange asset ${ref.artifactId}:${ref.version} was not available after ${Math.round(timeoutMs / 1000)}s`)
    }
    await sleep(delay)
    delay = Math.min(delay * 1.5, 8000)
  }
}

// True if a deployment with this name already exists in the target environment.
export async function deploymentExists(orgId: string, envId: string, name: string): Promise<boolean> {
  const body = await authedGet('target', `/amc/application-manager/api/v2/organizations/${orgId}/environments/${envId}/deployments`)
  return asArray(body).some((d) => str(d.name) === name)
}

export async function createDeployment(
  args: DeployArgs,
  ref: { groupId: string; artifactId: string; version: string }
): Promise<{ deploymentId?: string; status?: string }> {
  // Mirrors the payload the Runtime Manager UI sends. Leaving out
  // `configuration` (or sending it empty) makes the CloudHub agent crash with
  // a ResourceRef NPE and the replica never starts.
  const deploymentSettings: Record<string, unknown> = {
    clustered: false,
    enforceDeployingReplicasAcrossNodes: true,
    http: { inbound: { publicUrl: null, pathRewrite: null, lastMileSecurity: false, forwardSslSession: false } },
    jvm: {},
    outbound: {},
    updateStrategy: 'rolling',
    disableAmLogForwarding: false,
    persistentObjectStore: false,
    generateDefaultPublicUrl: args.kind === 'cloudhub2'
  }
  if (args.runtimeVersion) deploymentSettings.runtimeVersion = args.runtimeVersion

  const application: Record<string, unknown> = {
    ref: { ...ref, packaging: 'jar' },
    assets: [],
    desiredState: 'STARTED',
    configuration: {
      'mule.agent.application.properties.service': {
        applicationName: args.appName,
        properties: args.properties,
        ...(args.secureProperties && Object.keys(args.secureProperties).length > 0
          ? { secureProperties: args.secureProperties }
          : {})
      },
      'mule.agent.logging.service': { scopeLoggingConfigurations: [] }
    },
    integrations: { services: { objectStoreV2: { enabled: false } } }
  }
  const target: Record<string, unknown> = { provider: 'MC', targetId: args.targetId, replicas: args.replicas, deploymentSettings }

  if (args.kind === 'hybrid') {
    // ARM Hybrid deploy: POST /hybrid/api/v1/applications with the JAR
    // reference and properties. The server id comes from args.targetId.
    const envHeaders = { 'X-ANYPNT-ENV-ID': args.targetEnvId, 'X-ANYPNT-ORG-ID': args.targetOrgId }
    const body = {
      artifactName: ref.artifactId,
      applicationSource: { source: 'EXCHANGE', groupId: ref.groupId, artifactId: ref.artifactId, version: ref.version, packaging: 'jar' },
      targetId: Number(args.targetId),
      configuration: {
        'mule.agent.application.properties.service': {
          applicationName: args.appName,
          properties: args.properties,
          ...(args.secureProperties && Object.keys(args.secureProperties).length > 0
            ? { secureProperties: args.secureProperties }
            : {})
        }
      },
      desiredStatus: 'STARTED'
    }
    const res = (await authedPost('target', '/hybrid/api/v1/applications', body, { logBody: false, extraHeaders: envHeaders })) as Record<string, unknown>
    const data = (res.data ?? res) as Record<string, unknown>
    return { deploymentId: str(data.id), status: str(data.lastReportedStatus) ?? str(data.desiredStatus) }
  }

  if (args.kind === 'cloudhub2') {
    application.vCores = args.vCores || '0.1'
  } else {
    // RTF sizes pods by CPU/memory rather than vCores.
    deploymentSettings.resources = {
      cpu: { reserved: args.cpuReserved || '500m', limit: args.cpuLimit || '1000m' },
      memory: { reserved: args.memoryReserved || '1000Mi' }
    }
  }

  const path = `/amc/application-manager/api/v2/organizations/${args.targetOrgId}/environments/${args.targetEnvId}/deployments`
  let res: Record<string, unknown> | undefined
  for (let attempt = 0; ; attempt++) {
    try {
      res = (await authedPost('target', path, { name: args.appName, target, application }, { logBody: false })) as Record<string, unknown>
      break
    } catch (err) {
      // Exchange can list the asset a moment before the deployment service can resolve it.
      if (attempt >= 5 || !/No application with the provided GAV/.test((err as Error).message)) throw err
      logInfo(`Deployment service cannot resolve the Exchange asset yet — retrying (${attempt + 1}/5)`, 'target')
      await sleep(5000)
    }
  }
  return { deploymentId: str(res.id), status: str(res.status) ?? str(res.desiredState) }
}
