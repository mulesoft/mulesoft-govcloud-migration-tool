/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { getSession } from '../anypoint/authenticate'
import { requireSession } from '../anypoint/httpClient'
import { bgMap, envMap, structure } from '../catalog/structure'
import { getCatalogObject, replaceCatalogUnit, type CatalogObjectRow } from '../db/repositories/catalog'
import { getObjectMigrationMappingsForCategory, upsertObjectMigrationMapping } from '../db/repositories/objectMigrationMapping'
import { logInfo } from '../logging/logger'
import { str } from '../exchange/exchangeDiscover'
import { API_FAMILY, am, idOf, listAll, obj, strings, xam } from './apimDiscover'
import { APIM_APPS_UNIT, APIM_ENV_CATEGORIES, APIM_WORKSPACE_CATEGORIES } from '../../shared/apimTypes'
import { NO_TARGET_BG, NO_TARGET_ENV, type WaveScopeEntry } from '../../shared/workspaceTypes'

// API Manager sync units (MIGRATION_WORKSPACE_PLAN.md §6.4, W-6a). One source
// environment: its API instances, automated policies and API group instances,
// and the mapped target environment's, read as lists only (decision A) into
// catalog_objects (module 'api_manager', object id 'bgId/envId/id'). Client
// apps are one org-level unit (the source root). Each source object gets a
// mapping row: migrated when its target counterpart exists, else pending.
// Policies, tiers and contracts are read at plan time. Read-only against
// both orgs; client secrets are never read out of the app lists.

type Json = Record<string, unknown>

const MODULE = 'api_manager'
// The D3 instance map apimPlan.ts writes (source instance id → target id, env).
const D3_CATEGORY = 'api_instances'
const ENC = encodeURIComponent

interface Item {
  category: string
  id: string
  name: string
  key: string
  summary: Record<string, unknown>
}

export interface ApimEnvUnit {
  bgId: string
  envId: string
  bgName: string
  envName: string
}

export const envUnitKey = (u: { bgId: string; envId: string }): string => `${u.bgId}/${u.envId}`

function instanceItem(i: Json): Item {
  const asset = obj(i.asset)
  const assetId = str(i.assetId) ?? str(asset.assetId) ?? ''
  const version = str(i.assetVersion) ?? ''
  const label = str(i.instanceLabel)
  return {
    category: 'instances',
    id: idOf(i.id) ?? '',
    name: `${str(asset.exchangeAssetName) ?? str(asset.name) ?? assetId} ${version}`.trim() + (label ? ` (${label})` : ''),
    key: `${assetId}|${version}|${label ?? ''}`.toLowerCase(),
    summary: { asset: assetId, version, label: label ?? null, technology: str(i.technology) ?? null }
  }
}

function automatedItem(p: Json): Item {
  const assetId = str(p.assetId) ?? ''
  const label = str(p.label)
  return {
    category: 'automated_policies',
    id: idOf(p.id) ?? '',
    name: `${assetId}${label ? ` (${label})` : ''}`,
    key: `${assetId}|${label ?? ''}`.toLowerCase(),
    summary: { version: str(p.assetVersion) ?? null, label: label ?? null }
  }
}

function groupInstanceItem(g: Json): Item {
  const group = str(g.groupName) ?? '(unnamed group)'
  const label = str(g.groupInstanceLabel)
  const apis = Array.isArray(g.apiInstances) ? g.apiInstances.length : 0
  return {
    category: 'group_instances',
    id: idOf(g.id) ?? '',
    name: `${group} ${str(g.groupVersionName) ?? ''}`.trim() + (label ? ` (${label})` : ''),
    key: `${group}|${label ?? ''}`.toLowerCase(),
    summary: { version: str(g.groupVersionName) ?? null, apis }
  }
}

// Only these fields are taken from an app: never its clientSecret.
function appItem(a: Json): Item {
  const name = str(a.name) ?? '(unnamed app)'
  return { category: 'client_apps', id: idOf(a.id) ?? '', name, key: name.toLowerCase(), summary: { grant_types: strings(a.grantTypes) } }
}

async function readEnv(label: 'source' | 'target', orgId: string, envId: string): Promise<Item[]> {
  const [instances, automated, groupInstances] = await Promise.all([
    listAll(`${xam(orgId, envId)}/apis`, 'instances', API_FAMILY, label),
    listAll(`${xam(orgId)}/automated-policies`, 'automatedPolicies', { environmentId: envId }, label),
    listAll(`${am(orgId, envId)}/groupInstances`, 'instances', {}, label)
  ])
  return [...instances.map(instanceItem), ...automated.map(automatedItem), ...groupInstances.map(groupInstanceItem)].filter((i) => i.id)
}

async function readApps(label: 'source' | 'target', rootId: string): Promise<Item[]> {
  const raw = await listAll(`/apiplatform/repository/v2/organizations/${ENC(rootId)}/applications`, 'applications', {
    targetAdminSite: true,
    filter: 'all',
    ascending: true,
    sort: 'name'
  }, label)
  return raw.map(appItem).filter((i) => i.id)
}

function catalogRow(orgRole: 'source' | 'target', orgId: string, bgId: string, envId: string | null, i: Item, at: Date): CatalogObjectRow {
  return {
    orgRole,
    orgId,
    module: MODULE,
    category: i.category,
    objectId: envId ? `${bgId}/${envId}/${i.id}` : i.id,
    bgId,
    envId,
    name: i.name,
    naturalKey: i.key,
    summary: i.summary,
    fetchedAt: at
  }
}

async function writeMappings(args: {
  sourceBgId: string
  sourceEnvId: string | null
  sources: Item[]
  // null: the env (or org) has no target counterpart
  targets: Item[] | null
  noTarget: string
  // source item → the target item it already maps to (D3), if any
  pinned?: Map<string, Item>
}): Promise<{ migrated: number; pending: number }> {
  const sourceOrgId = requireSession('source').orgId
  const targetOrgId = requireSession('target').orgId
  const byKey = new Map((args.targets ?? []).map((t) => [`${t.category}:${t.key}`, t]))
  const at = new Date()
  const result = { migrated: 0, pending: 0 }
  for (const s of args.sources) {
    const hit = args.targets ? (args.pinned?.get(s.id) ?? byKey.get(`${s.category}:${s.key}`)) : undefined
    await upsertObjectMigrationMapping({
      sourceOrgId,
      targetOrgId,
      phase: MODULE,
      module: MODULE,
      category: s.category,
      sourceObjectId: args.sourceEnvId ? `${args.sourceBgId}/${args.sourceEnvId}/${s.id}` : s.id,
      sourceObjectName: s.name,
      matchKey: s.key,
      targetObjectId: hit?.id ?? null,
      targetObjectName: hit?.name ?? null,
      reconcileStatus: hit ? 'exists' : 'pending',
      detail: hit ? null : args.targets ? 'Not in the target yet.' : args.noTarget,
      diff: null,
      sourceBgId: args.sourceBgId,
      sourceEnvId: args.sourceEnvId,
      updatedBy: getSession('source')?.username || getSession('target')?.username || null,
      lastReconciledAt: at
    })
    result[hit ? 'migrated' : 'pending']++
  }
  return result
}

// The wave scope's environments, from the stored structure. API Manager has no
// design environments, so they're left out unless includeDesign (Anypoint MQ).
export async function apimEnvUnits(scope: WaveScopeEntry[], includeDesign = false): Promise<ApimEnvUnit[]> {
  const s = await structure('source')
  const whole = new Set(scope.filter((e) => !e.envId).map((e) => e.bgId))
  const envIds = new Set(scope.filter((e) => e.envId).map((e) => e.envId as string))
  const bgName = new Map(s.businessGroups.map((b) => [b.id, b.name]))
  return s.environments
    .filter((e) => (includeDesign || e.type?.toLowerCase() !== 'design') && (whole.has(e.bgId) || envIds.has(e.id)))
    .map((e) => ({ bgId: e.bgId, envId: e.id, bgName: bgName.get(e.bgId) ?? e.bgId, envName: e.name }))
}

// Syncs one source environment and its mapped target environment.
export async function syncApimEnvironment(bgId: string, envId: string): Promise<{ migrated: number; pending: number }> {
  const sourceOrgId = requireSession('source').orgId
  const targetOrgId = requireSession('target').orgId
  const s = await structure('source')
  const env = s.environments.find((e) => e.id === envId && e.bgId === bgId)
  if (!env) throw new Error('Environment not found in the source. Refresh the structure (↻) and try again.')
  const targetBg = (await bgMap()).targetFor.get(bgId)
  const targetEnvId = targetBg ? (await envMap()).get(`${bgId}:${envId}`) : undefined
  const at = new Date()

  const sources = await readEnv('source', bgId, envId)
  const targets = targetBg && targetEnvId ? await readEnv('target', targetBg.id, targetEnvId) : null

  // D3: an instance the tool created keeps its target id, even if relabelled since.
  const pinned = new Map<string, Item>()
  if (targets && targetBg && targetEnvId) {
    const targetInstances = new Map(targets.filter((t) => t.category === 'instances').map((t) => [t.id, t]))
    for (const r of await getObjectMigrationMappingsForCategory(sourceOrgId, targetOrgId, D3_CATEGORY)) {
      const t = r.targetObjectId ? targetInstances.get(r.targetObjectId) : undefined
      if (t && r.targetObjectName === `${targetBg.id}/${targetEnvId}`) pinned.set(r.sourceObjectId, t)
    }
  }

  await replaceCatalogUnit(
    { orgRole: 'source', orgId: sourceOrgId, module: MODULE, unitKey: envUnitKey({ bgId, envId }), categories: APIM_ENV_CATEGORIES, bgId, envId },
    sources.map((i) => catalogRow('source', sourceOrgId, bgId, envId, i, at)),
    at
  )
  if (targets && targetBg && targetEnvId) {
    await replaceCatalogUnit(
      {
        orgRole: 'target',
        orgId: targetOrgId,
        module: MODULE,
        unitKey: envUnitKey({ bgId: targetBg.id, envId: targetEnvId }),
        categories: APIM_ENV_CATEGORIES,
        bgId: targetBg.id,
        envId: targetEnvId
      },
      targets.map((i) => catalogRow('target', targetOrgId, targetBg.id, targetEnvId, i, at)),
      at
    )
  }

  const result = await writeMappings({
    sourceBgId: bgId,
    sourceEnvId: envId,
    sources,
    targets,
    noTarget: targetBg ? NO_TARGET_ENV : NO_TARGET_BG,
    pinned
  })
  const bgName = s.businessGroups.find((b) => b.id === bgId)?.name ?? bgId
  logInfo(`API Manager sync ${bgName} / ${env.name}: ${sources.length} object(s) — ${result.migrated} migrated, ${result.pending} not migrated`, 'source')
  return result
}

// Syncs the client apps of both root orgs (one org-level unit).
export async function syncApimClientApps(): Promise<{ migrated: number; pending: number }> {
  const sourceOrgId = requireSession('source').orgId
  const targetOrgId = requireSession('target').orgId
  const at = new Date()
  const [sources, targets] = await Promise.all([readApps('source', sourceOrgId), readApps('target', targetOrgId)])
  const unit = { module: MODULE, unitKey: APIM_APPS_UNIT, categories: ['client_apps'] }
  await replaceCatalogUnit({ ...unit, orgRole: 'source', orgId: sourceOrgId }, sources.map((i) => catalogRow('source', sourceOrgId, sourceOrgId, null, i, at)), at)
  await replaceCatalogUnit({ ...unit, orgRole: 'target', orgId: targetOrgId }, targets.map((i) => catalogRow('target', targetOrgId, targetOrgId, null, i, at)), at)
  const result = await writeMappings({ sourceBgId: sourceOrgId, sourceEnvId: null, sources, targets, noTarget: '' })
  logInfo(`API Manager sync client apps: ${sources.length} app(s) — ${result.migrated} migrated, ${result.pending} not migrated`, 'source')
  return result
}

// Recheck (§6.4): lists are cheap, so the object's whole unit is read again.
export async function recheckApimObject(category: string, objectId: string): Promise<void> {
  if (!APIM_WORKSPACE_CATEGORIES.includes(category)) throw new Error('Not an API Manager object type')
  const row = await getCatalogObject({ orgRole: 'source', orgId: requireSession('source').orgId, module: MODULE, category, objectId })
  if (!row) throw new Error('Object not in the catalog. Sync its environment first.')
  if (category === 'client_apps') await syncApimClientApps()
  else if (row.bgId && row.envId) await syncApimEnvironment(row.bgId, row.envId)
  else throw new Error('Object has no environment in the catalog. Sync its environment again.')
}
