/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { getRuntimeAppProperties, type RuntimePlatform } from '../anypoint/runtimeApps'
import { getObjectMigrationMapping } from '../db/repositories/objectMigrationMapping'
import { listRuntimeAppArtifacts } from '../db/repositories/runtimeAppArtifacts'
import type { JarAnalysis } from './analyzeJar'
import type { RuntimeApiBinding, RuntimeAppLive, RuntimeAppProperty } from '../../shared/workspaceTypes'

// The Runtime Manager drawer's live panel (MIGRATION_WORKSPACE_PLAN.md §9.1
// W-7b1b): the source app's properties, read when the drawer opens and never
// stored, and its API autodiscovery bindings with their API Manager
// counterpart in the target (D3). Protected values are never read; a plain
// property whose name looks secret is withheld too.

const MAX_PROPERTIES = 300
const MAX_VALUE = 2000
export const SECRETISH = /(secret|password|passwd|pwd|token|credential|private[._-]?key|api[._-]?key|passphrase)/i
const DEFAULT_API_PROP = 'api.id'

export interface RuntimeAppRef {
  sourceOrgId: string
  targetOrgId: string
  bgId: string
  envId: string
  platform: RuntimePlatform
  appId: string
}

// "bgId/envId/platform/appId" → its parts.
export function runtimeRef(objectId: string): { bgId: string; envId: string; platform: RuntimePlatform; appId: string } {
  const [bgId, envId, platform, ...rest] = objectId.split('/')
  const appId = rest.join('/')
  if (!bgId || !envId || !appId || (platform !== 'cloudhub1' && platform !== 'cloudhub2' && platform !== 'hybrid')) throw new Error('Not a Runtime Manager application id')
  return { bgId, envId, platform, appId }
}

export async function latestAnalysis(ref: Pick<RuntimeAppRef, 'bgId' | 'envId' | 'platform' | 'appId'>): Promise<JarAnalysis | undefined> {
  try {
    const rows = (await listRuntimeAppArtifacts(ref.bgId, ref.envId)).filter((r) => r.appId === ref.appId && r.platform === ref.platform)
    rows.sort((a, b) => String(b.downloadedAt).localeCompare(String(a.downloadedAt)))
    return rows[0]?.analysis as JarAnalysis | undefined
  } catch {
    return undefined
  }
}

async function binding(ref: RuntimeAppRef, property: string | null, sourceApiId: string | null, raw: string): Promise<RuntimeApiBinding> {
  const base = { property, sourceApiId, migrated: false, target: null }
  if (!sourceApiId) {
    return { ...base, note: property ? `${property} isn't set on the deployment.` : `Autodiscovery id ${raw} isn't a property: change it in the app.` }
  }
  if (!/^\d+$/.test(sourceApiId)) return { ...base, note: `${raw} = ${sourceApiId} isn't an API instance id.` }
  const m = await getObjectMigrationMapping(ref.sourceOrgId, ref.targetOrgId, 'instances', `${ref.bgId}/${ref.envId}/${sourceApiId}`)
  if (!m) return { ...base, note: `API instance ${sourceApiId} isn't in the API Manager catalog of this environment. Sync API Manager.` }
  const status = m.reconcileStatus
  if (m.targetObjectId && (status === 'exists' || status === 'created' || status === 'differs' || status === 'differs_acknowledged')) {
    return {
      ...base,
      migrated: true,
      target: `${m.targetObjectName ?? ''} ${m.targetObjectId}`.trim(),
      targetApiId: m.targetObjectId.split('/').pop(),
      note: property
        ? `${m.sourceObjectName ?? sourceApiId} is in the target; Execute sets ${property} to its id.`
        : `${m.sourceObjectName ?? sourceApiId} is in the target, but the id is written in the app: change it to the target's id.`
    }
  }
  return { ...base, note: `${m.sourceObjectName ?? `API instance ${sourceApiId}`} isn't migrated yet. Migrate it in API Manager first.` }
}

// The app's API autodiscovery bindings: the JAR's autodiscovery ids once
// analyzed, else the usual api.id property. Also used by the Plan (W-7b2).
export function apiBindings(ref: RuntimeAppRef, plain: Record<string, string>, analysis: JarAnalysis | undefined): Promise<RuntimeApiBinding[]> {
  const ids = analysis ? analysis.usage.autodiscoveryApiIds : plain[DEFAULT_API_PROP] ? [`\${${DEFAULT_API_PROP}}`] : []
  return Promise.all(
    ids.map((raw) => {
      const property = raw.match(/^\$\{([^}]+)\}$/)?.[1] ?? null
      return binding(ref, property, property ? (plain[property] ?? null) : /^\d+$/.test(raw) ? raw : null, raw)
    })
  )
}

export async function runtimeAppLive(ref: RuntimeAppRef): Promise<RuntimeAppLive> {
  const [{ plain, protectedKeys }, analysis] = await Promise.all([
    getRuntimeAppProperties({ label: 'source', orgId: ref.bgId, envId: ref.envId, appId: ref.appId, platform: ref.platform }),
    latestAnalysis(ref)
  ])
  const all: RuntimeAppProperty[] = [
    ...Object.entries(plain).map(([name, value]): RuntimeAppProperty =>
      SECRETISH.test(name)
        ? { name, value: null, protected: true, note: 'Name looks secret: not shown' }
        : { name, value: value.length > MAX_VALUE ? `${value.slice(0, MAX_VALUE)}…` : value, protected: false }
    ),
    ...protectedKeys.map((name): RuntimeAppProperty => ({ name, value: null, protected: true, note: 'Protected in Runtime Manager' }))
  ].sort((a, b) => a.name.localeCompare(b.name))

  const apis = await apiBindings(ref, plain, analysis)
  return { properties: all.slice(0, MAX_PROPERTIES), more: Math.max(0, all.length - MAX_PROPERTIES), apis, analyzed: !!analysis }
}
