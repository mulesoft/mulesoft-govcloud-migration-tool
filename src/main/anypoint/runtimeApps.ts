/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { authedGet, authedGetBinary, downloadExternalHttps, extractArray } from './httpClient'
import { logInfo } from '../logging/logger'

export type RuntimePlatform = 'cloudhub1' | 'cloudhub2' | 'hybrid'

export interface RuntimeApp {
  id: string
  name: string
  platform: RuntimePlatform
  status?: string
  runtimeVersion?: string
  artifactName?: string
  detail?: string
  orgId: string
  envId: string
  raw: Record<string, unknown>
}

export interface ListRuntimeAppsArgs {
  label: 'source' | 'target'
  orgId: string
  envId: string
  // CloudHub 2.0: one detail call per deployment (asset ref, replicas, vCores,
  // properties). Off for catalog syncs, which only need the list.
  detail?: boolean
}

export interface DownloadRuntimeAppArgs {
  label: 'source' | 'target'
  orgId: string
  envId: string
  appId: string
  platform: RuntimePlatform
}

export interface DownloadedArtifact {
  filename: string
  bytes: Buffer
  appName: string
  runtimeVersion?: string
}

const ENC = encodeURIComponent

function envHeaders(orgId: string, envId: string): Record<string, string> {
  return { 'X-ANYPNT-ENV-ID': envId, 'X-ANYPNT-ORG-ID': orgId }
}

async function tryGet(
  label: 'source' | 'target',
  path: string,
  headers?: Record<string, string>
): Promise<Record<string, unknown> | undefined> {
  try {
    return (await authedGet(label, path, undefined, headers)) as Record<string, unknown>
  } catch {
    return undefined
  }
}

// CloudHub 1.0 worker sizes in vCores, for the v1 shape that has only the name.
const CH1_WORKER_VCORES: Record<string, number> = {
  micro: 0.1,
  small: 0.2,
  medium: 1,
  large: 2,
  xlarge: 4,
  xxlarge: 8,
  '4xlarge': 16
}

interface Cloudhub1Detail {
  filename?: string
  runtimeVersion?: string
  replicas?: number
  vCores?: string
}

// The v1 detail has workers as a bare number, workerType as a name and muleVersion
// as a string; v2 has workers { amount, type { name, weight } } and
// muleVersion { version, … }. Both shapes are read.
function cloudhub1Detail(app: Record<string, unknown>): Cloudhub1Detail {
  const w = app.workers
  const workers = (w && typeof w === 'object' ? w : {}) as { amount?: unknown; type?: { name?: unknown; weight?: unknown } }
  const amount = typeof w === 'number' ? w : workers.amount
  const typeName = typeof workers.type?.name === 'string' ? workers.type.name : app.workerType
  const weight =
    typeof workers.type?.weight === 'number'
      ? workers.type.weight
      : typeof typeName === 'string'
        ? CH1_WORKER_VCORES[typeName.toLowerCase()]
        : undefined
  const mule = app.muleVersion as { version?: unknown } | string | undefined
  const version = typeof mule === 'string' ? mule : typeof mule?.version === 'string' ? mule.version : undefined
  const file = app.fileName ?? app.filename
  return {
    filename: typeof file === 'string' && file ? file : undefined,
    runtimeVersion: version,
    replicas: typeof amount === 'number' ? amount : undefined,
    vCores: weight !== undefined ? String(weight) : undefined
  }
}

// v2 first (full worker shape); v1 if v2 is not available on this control plane.
async function getCloudhub1App(
  label: 'source' | 'target',
  orgId: string,
  envId: string,
  appId: string
): Promise<Record<string, unknown>> {
  const v2 = await tryGet(label, `/cloudhub/api/v2/applications/${ENC(appId)}`, envHeaders(orgId, envId))
  if (v2) return v2
  return (await authedGet(label, `/cloudhub/api/applications/${ENC(appId)}`, undefined, envHeaders(orgId, envId))) as Record<
    string,
    unknown
  >
}

async function listCloudhub1(args: ListRuntimeAppsArgs): Promise<RuntimeApp[]> {
  const body = await authedGet(args.label, '/cloudhub/api/applications', undefined, envHeaders(args.orgId, args.envId))
  return extractArray(body).map((app) => {
    const d = cloudhub1Detail(app)
    const domain = String(app.domain ?? '')
    return {
      id: domain,
      name: domain,
      platform: 'cloudhub1' as const,
      status: app.status ? String(app.status) : undefined,
      runtimeVersion: d.runtimeVersion,
      artifactName: d.filename,
      detail: [app.region, app.workers != null ? `${app.workers} worker(s)` : undefined, app.workerType]
        .filter(Boolean)
        .join(' · '),
      orgId: args.orgId,
      envId: args.envId,
      raw: app
    }
  })
}

function ch2Path(orgId: string, envId: string, suffix = ''): string {
  return `/amc/application-manager/api/v2/organizations/${ENC(orgId)}/environments/${ENC(envId)}/deployments${suffix}`
}

async function listCloudhub2(args: ListRuntimeAppsArgs): Promise<RuntimeApp[]> {
  const body = (await authedGet(args.label, ch2Path(args.orgId, args.envId))) as Record<string, unknown>
  const items = Array.isArray(body.items) ? (body.items as Record<string, unknown>[]) : extractArray(body)

  return Promise.all(
    items.map(async (item) => {
      const id = String(item.id ?? '')
      // The list response is thin; the detail call carries the Exchange
      // asset reference and the target (shared space / RTF) info.
      const detail = args.detail === false ? {} : ((await tryGet(args.label, ch2Path(args.orgId, args.envId, `/${ENC(id)}`))) ?? {})
      const merged: Record<string, unknown> = { ...item, ...detail }
      const ref = (merged.application as { ref?: Record<string, string> } | undefined)?.ref
      const target = merged.target as Record<string, unknown> | undefined
      const settings = target?.deploymentSettings as { runtimeVersion?: string } | undefined
      return {
        id,
        name: String(merged.name ?? id),
        platform: 'cloudhub2' as const,
        // `status` is the deployment state (always APPLIED when settled);
        // application.status is what Runtime Manager shows: RUNNING / NOT_RUNNING.
        status: (merged.application as { status?: string } | undefined)?.status ?? (merged.status ? String(merged.status) : undefined),
        runtimeVersion:
          settings?.runtimeVersion ??
          (target?.runtimeVersion ? String(target.runtimeVersion) : undefined) ??
          (merged.currentRuntimeVersion ? String(merged.currentRuntimeVersion) : undefined),
        artifactName: ref ? `${ref.artifactId}-${ref.version}` : undefined,
        detail: [target?.provider, target?.targetId].filter(Boolean).join(' · '),
        orgId: args.orgId,
        envId: args.envId,
        raw: merged
      }
    })
  )
}

// ARM Hybrid: component 206 = mule.agent.application.properties.service.
// GET /hybrid/api/v1/targets/{targetId}/components/206 returns per-app plain
// properties keyed by applicationName in data.configuration.applicationPropertiesConfigurations.
// Protected (secure) properties are not surfaced — only their names appear as
// keys in a separate secureProperties block when the agent exposes it.
const HYBRID_PROPS_COMPONENT = 206

async function fetchHybridTargetProps(
  label: 'source' | 'target',
  targetId: string | number,
  orgId: string,
  envId: string
): Promise<Map<string, { properties: Record<string, string>; secureKeys: string[] }>> {
  const url = `/hybrid/api/v1/targets/${ENC(String(targetId))}/components/${HYBRID_PROPS_COMPONENT}`
  const body = (await authedGet(label, url, undefined, envHeaders(orgId, envId))) as Record<string, unknown>
  const data = (body?.data ?? body) as Record<string, unknown> | undefined
  const configuration = data?.configuration as Record<string, unknown> | undefined
  const rawConfigs = configuration && typeof configuration === 'object'
    ? (configuration as Record<string, unknown>).applicationPropertiesConfigurations
    : undefined
  const configs = Array.isArray(rawConfigs) ? rawConfigs : []
  const out = new Map<string, { properties: Record<string, string>; secureKeys: string[] }>()
  for (const entry of configs) {
    if (!entry || typeof entry !== 'object') continue
    const e = entry as Record<string, unknown>
    const name = typeof e.applicationName === 'string' ? e.applicationName : undefined
    if (!name) continue
    const plain: Record<string, string> = {}
    const props = e.properties
    if (props !== null && typeof props === 'object' && !Array.isArray(props)) {
      for (const [k, v] of Object.entries(props as Record<string, unknown>)) {
        if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') plain[k] = String(v)
      }
    }
    const secureProps = e.secureProperties
    const secureKeys =
      secureProps !== null && typeof secureProps === 'object' && !Array.isArray(secureProps)
        ? Object.keys(secureProps as Record<string, unknown>)
        : []
    out.set(name, { properties: plain, secureKeys })
  }
  return out
}

// ARM Hybrid API: GET /hybrid/api/v1/applications (env-scoped via headers).
// Each entry carries the server/cluster target it is deployed to.
async function listHybrid(args: ListRuntimeAppsArgs): Promise<RuntimeApp[]> {
  const body = await authedGet(args.label, '/hybrid/api/v1/applications', undefined, envHeaders(args.orgId, args.envId))
  const items = extractArray(body)

  // Group apps by targetId so we make one component fetch per target, not one per app.
  const byTarget = new Map<string, Record<string, unknown>[]>()
  for (const app of items) {
    const target = app.target as Record<string, unknown> | undefined
    const targetId = target?.id != null ? String(target.id) : '__none__'
    const list = byTarget.get(targetId) ?? []
    list.push(app)
    byTarget.set(targetId, list)
  }

  // Fetch properties for all targets in parallel (skip the sentinel).
  const propsByTarget = new Map<string, Map<string, { properties: Record<string, string>; secureKeys: string[] }>>()
  await Promise.all(
    Array.from(byTarget.keys())
      .filter((tid) => tid !== '__none__')
      .map(async (tid) => {
        try {
          propsByTarget.set(tid, await fetchHybridTargetProps(args.label, tid, args.orgId, args.envId))
        } catch (err) {
          // A property fetch failure should not suppress the app listing; apps
          // will appear without properties and the Plan will prompt for them.
          logInfo(`Could not fetch properties for hybrid target ${tid}: ${(err as Error).message}`, args.label)
        }
      })
  )

  return items.map((app) => {
    const id = String(app.id ?? '')
    const artifact = app.artifact as Record<string, unknown> | undefined
    const target = app.target as Record<string, unknown> | undefined
    const targetId = target?.id != null ? String(target.id) : '__none__'
    const muleVersion = artifact?.muleVersion as Record<string, unknown> | string | undefined
    const runtimeVersion = muleVersion
      ? typeof muleVersion === 'object'
        ? String(muleVersion.version ?? '') || undefined
        : String(muleVersion) || undefined
      : undefined
    const serverName = target?.name ? String(target.name) : undefined
    const serverType = target?.type ? String(target.type) : undefined
    const appName = String(app.name ?? id)

    // Inject the properties in the shape sourceProperties() / getRuntimeAppProperties() reads.
    const targetPropsMap = propsByTarget.get(targetId)
    const appProps = targetPropsMap?.get(appName)
    const configuration: Record<string, unknown> = appProps
      ? {
          'mule.agent.application.properties.service': {
            properties: appProps.properties,
            secureProperties: Object.fromEntries(appProps.secureKeys.map((k) => [k, '']))
          }
        }
      : {}

    return {
      id,
      name: appName,
      platform: 'hybrid' as const,
      status: app.lastReportedStatus ? String(app.lastReportedStatus) : undefined,
      runtimeVersion,
      artifactName: artifact?.name ? String(artifact.name) : undefined,
      detail: [serverName, serverType].filter(Boolean).join(' · ') || undefined,
      orgId: args.orgId,
      envId: args.envId,
      raw: { ...app, configuration }
    }
  })
}

export async function listRuntimeApps(args: ListRuntimeAppsArgs): Promise<RuntimeApp[]> {
  logInfo(`Listing runtime deployments for env ${args.envId}`, args.label)
  const [ch1, ch2, hybrid] = await Promise.allSettled([listCloudhub1(args), listCloudhub2(args), listHybrid(args)])

  // Each platform's entitlement is independent: a 403/404 from one is normal
  // and must not hide the others. Only fail when all three fail.
  if (ch1.status === 'rejected' && ch2.status === 'rejected' && hybrid.status === 'rejected') {
    throw new AggregateError(
      [ch1.reason, ch2.reason, hybrid.reason],
      `${ch1.reason?.message ?? ch1.reason}; ${ch2.reason?.message ?? ch2.reason}; ${hybrid.reason?.message ?? hybrid.reason}`
    )
  }
  const apps = [
    ...(ch1.status === 'fulfilled' ? ch1.value : []),
    ...(ch2.status === 'fulfilled' ? ch2.value : []),
    ...(hybrid.status === 'fulfilled' ? hybrid.value : [])
  ]
  logInfo(`Found ${apps.length} runtime deployment(s)`, args.label)
  return apps
}

export async function downloadRuntimeApp(args: DownloadRuntimeAppArgs): Promise<DownloadedArtifact> {
  const { label, orgId, envId, appId, platform } = args
  if (platform === 'hybrid') {
    const hdrs = envHeaders(orgId, envId)
    const [rawApp, bytes] = await Promise.all([
      authedGet(label, `/hybrid/api/v1/applications/${ENC(appId)}`, undefined, hdrs) as Promise<Record<string, unknown>>,
      authedGetBinary(label, `/hybrid/api/v1/applications/${ENC(appId)}/artifact`, hdrs)
    ])
    const app = (rawApp.data ?? rawApp) as Record<string, unknown>
    const appName = String(app.name ?? appId)
    const artifact = app.artifact as Record<string, unknown> | undefined
    const filename = artifact?.fileName ? String(artifact.fileName) : `${appName}.jar`
    const muleVersion = artifact?.muleVersion as Record<string, unknown> | string | undefined
    const runtimeVersion = muleVersion
      ? typeof muleVersion === 'object'
        ? String(muleVersion.version ?? '') || undefined
        : String(muleVersion) || undefined
      : undefined
    return { filename, bytes, appName, runtimeVersion }
  }
  if (platform === 'cloudhub1') {
    const d = cloudhub1Detail(await getCloudhub1App(label, orgId, envId, appId))
    const filename = d.filename
    if (!filename) throw new Error(`${label}: CloudHub 1.0 app "${appId}" has no deployed filename`)
    const bytes = await authedGetBinary(
      label,
      `/cloudhub/api/applications/${ENC(appId)}/download/${ENC(filename)}`,
      envHeaders(orgId, envId)
    )
    return { filename, bytes, appName: appId, runtimeVersion: d.runtimeVersion }
  }

  const dep = (await authedGet(label, ch2Path(orgId, envId, `/${ENC(appId)}`))) as Record<string, unknown>
  const ref = (dep.application as { ref?: { groupId?: string; artifactId?: string; version?: string } } | undefined)?.ref
  if (!ref?.groupId || !ref.artifactId || !ref.version) {
    throw new Error(`${label}: CloudHub 2.0 deployment "${appId}" has no Exchange asset reference`)
  }
  const asset = (await authedGet(
    label,
    `/exchange/api/v2/assets/${ENC(ref.groupId)}/${ENC(ref.artifactId)}/${ENC(ref.version)}`
  )) as { files?: { classifier?: string; packaging?: string; externalLink?: string }[] }
  // Template/example assets (e.g. org.mule.examples:api-gateway-sample-http-proxy)
  // ship the runnable jar as `mule-application-template`. The pom is not fetched:
  // publishing re-keys the pom embedded in the jar.
  const files = asset.files ?? []
  const file =
    files.find((f) => f.classifier === 'mule-application' && f.packaging === 'jar') ??
    files.find((f) => f.classifier === 'mule-application') ??
    files.find((f) => f.classifier === 'mule-application-template' && f.packaging === 'jar') ??
    files.find((f) => f.classifier === 'mule-application-template')
  if (!file?.externalLink) {
    throw new Error(
      `${label}: Exchange asset ${ref.artifactId}:${ref.version} has no downloadable mule-application or mule-application-template file`
    )
  }
  const bytes = await downloadExternalHttps(label, file.externalLink)
  const target = dep.target as { deploymentSettings?: { runtimeVersion?: string } } | undefined
  return {
    filename: `${ref.artifactId}-${ref.version}-mule-application.jar`,
    bytes,
    appName: String(dep.name ?? appId),
    runtimeVersion: target?.deploymentSettings?.runtimeVersion
  }
}

export interface RuntimeAppDeployment {
  plain: Record<string, string>
  protectedKeys: string[]
  // From the same response, for the Plan's defaults (W-7b2).
  runtimeVersion?: string
  replicas?: number
  vCores?: string
  // CloudHub 2.0: the deployed Exchange asset's version.
  assetVersion?: string
}

// An app's deployed properties, read live (W-7b1b). Protected values are never
// taken: CloudHub 1.0 marks them in propertiesOptions, CloudHub 2.0 keeps them
// in secureProperties, and only their names are returned. The response stays here.
export async function getRuntimeAppProperties(args: DownloadRuntimeAppArgs): Promise<RuntimeAppDeployment> {
  const { label, orgId, envId, appId, platform } = args
  const plain: Record<string, string> = {}
  const keep = (props: unknown, skip: Set<string>): void => {
    if (!props || typeof props !== 'object') return
    for (const [k, v] of Object.entries(props as Record<string, unknown>)) {
      if (skip.has(k)) continue
      if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') plain[k] = String(v)
    }
  }
  if (platform === 'hybrid') {
    // Fetch the app to discover its target (server/cluster) id and name.
    const raw = (await authedGet(
      label,
      `/hybrid/api/v1/applications/${ENC(appId)}`,
      undefined,
      envHeaders(orgId, envId)
    )) as Record<string, unknown>
    // The endpoint wraps the response: { data: { name, target, artifact, ... } }
    const app = (raw.data ?? raw) as Record<string, unknown>
    const appName = String(app.name ?? appId)
    const target = app.target as Record<string, unknown> | undefined
    const targetId = target?.id != null ? String(target.id) : undefined
    if (!targetId) return { plain, protectedKeys: [] }
    const propsMap = await fetchHybridTargetProps(label, targetId, orgId, envId)
    const appProps = propsMap.get(appName)
    const protectedKeys: string[] = []
    if (appProps) {
      Object.assign(plain, appProps.properties)
      protectedKeys.push(...appProps.secureKeys)
    }
    const artifact = app.artifact as Record<string, unknown> | undefined
    const muleVersion = artifact?.muleVersion as Record<string, unknown> | string | undefined
    const runtimeVersion = muleVersion
      ? typeof muleVersion === 'object'
        ? String(muleVersion.version ?? '') || undefined
        : String(muleVersion) || undefined
      : undefined
    return { plain, protectedKeys, runtimeVersion }
  }
  if (platform === 'cloudhub1') {
    const app = await getCloudhub1App(label, orgId, envId, appId)
    const options = (app.propertiesOptions ?? {}) as Record<string, { secure?: boolean } | undefined>
    const protectedKeys = Object.keys(options).filter((k) => options[k]?.secure === true)
    keep(app.properties, new Set(protectedKeys))
    const d = cloudhub1Detail(app)
    return { plain, protectedKeys, runtimeVersion: d.runtimeVersion, replicas: d.replicas, vCores: d.vCores }
  }
  const dep = (await authedGet(label, ch2Path(orgId, envId, `/${ENC(appId)}`))) as Record<string, unknown>
  const config = (dep.application as { configuration?: Record<string, unknown> } | undefined)?.configuration
  const svc = config?.['mule.agent.application.properties.service'] as
    | { properties?: unknown; secureProperties?: unknown }
    | undefined
  const secure = svc?.secureProperties
  const protectedKeys = secure && typeof secure === 'object' ? Object.keys(secure) : []
  keep(svc?.properties, new Set(protectedKeys))
  const target = (dep.target ?? {}) as { replicas?: unknown; deploymentSettings?: { runtimeVersion?: unknown } }
  const application = (dep.application ?? {}) as { vCores?: unknown; ref?: { version?: unknown } }
  const runtimeVersion = target.deploymentSettings?.runtimeVersion
  return {
    plain,
    protectedKeys,
    runtimeVersion: typeof runtimeVersion === 'string' ? runtimeVersion : undefined,
    replicas: typeof target.replicas === 'number' ? target.replicas : undefined,
    vCores: typeof application.vCores === 'number' || typeof application.vCores === 'string' ? String(application.vCores) : undefined,
    assetVersion: typeof application.ref?.version === 'string' ? application.ref.version : undefined
  }
}
