/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { authedGet, authedPatch, authedPost, authedPut, httpStatusOf, paginate, requireSession } from '../anypoint/httpClient'
import { logError, logInfo } from '../logging/logger'
import { businessGroupMapping, str, type BusinessGroupMapping } from '../exchange/exchangeDiscover'
import { listDeployTargets } from '../anypoint/runtimeDeploy'
import { getObjectMigrationMappingsForCategory, upsertObjectMigrationMapping } from '../db/repositories/objectMigrationMapping'
import { SENSITIVE_FIELDS } from './policyTemplates/sensitiveFields'
import { API_FAMILY, UUID, am, contractOf, idOf, listAll, listApimClientApps, message, obj, strings, xam } from './apimDiscover'
import type {
  ApimClientApp,
  ApimExecuteResult,
  ApimItemKind,
  ApimManualRow,
  ApimPlanItem,
  ApimPlanResult,
  ApimProxyEnv,
  ApimSelectionRefs
} from '../../shared/apimTypes'

// API Manager Plan + Execute (API_MANAGER_PLAN.md AP-2 … AP-4). Plan re-reads
// the ticked source objects in main, checks them against the target and keeps
// one closure per item; Execute runs an item by key, in Plan order. Policy
// config values, app responses (clientSecret) and contract responses never
// leave main and are never logged.
//
// Item keys:
//   ap:{org}/{env}/{id}            automated policy
//   inst:{org}/{env}/{id}          API instance          tier:{org}/{env}/{inst}/{tier}   pol:{org}/{env}/{inst}/{pol}
//   grp:{org}/{groupId}            API group             gi:{org}/{env}/{gi} (target id only)   gtier:{org}/{env}/{gi}/{tier}
//   app:{id}                       client app            ctr:{org}/{env}/{api|group}/{parent}/{contract}

type Json = Record<string, unknown>
type Run = () => Promise<ApimExecuteResult>

const ENC = encodeURIComponent
const PHASE = 'api_management'
// D3: source → target instance ids, read by Runtime for api.id.
const INSTANCE_CATEGORY = 'api_instances'
const MASKED = /^\*{3,}$/

interface Internal {
  item: ApimPlanItem
  run?: Run
}

// Last Plan. Execute only runs items from it.
let current = new Map<string, Internal>()
// Item key → target object id, for items that exist in the target (skipped at
// Plan or created by Execute). Dependents read their parent's id from here.
const targetIds = new Map<string, string>()

interface Env {
  o: string
  e: string
  where: string
  t?: string
  tName?: string
  te?: string
  teName?: string
  why?: string
}

function memo(): <T>(key: string, load: () => Promise<T>) => Promise<T> {
  const m = new Map<string, Promise<unknown>>()
  return <T>(key: string, load: () => Promise<T>): Promise<T> => {
    let p = m.get(key)
    if (!p) {
      p = load()
      m.set(key, p)
    }
    return p as Promise<T>
  }
}

function sameName(a?: string, b?: string): boolean {
  return (a ?? '').trim().toLowerCase() === (b ?? '').trim().toLowerCase()
}

function row(object: string, where: string, reason: ApimManualRow['reason'], detail: string, todo: string): ApimManualRow {
  return { object, where, reason, detail, todo }
}

function done(status: ApimExecuteResult['status'], detail: string, manual: ApimManualRow[] = []): ApimExecuteResult {
  return { status, detail, manual }
}

function numeric(id: string): number | string {
  return /^\d+$/.test(id) ? Number(id) : id
}

async function targetAssetExists(groupId: string, assetId: string, version: string): Promise<boolean> {
  try {
    await authedGet('target', `/exchange/api/v2/assets/${ENC(groupId)}/${ENC(assetId)}/${ENC(version)}`)
    return true
  } catch (err) {
    if (httpStatusOf(err) === 404) return false
    throw err
  }
}

// ---- Policy config (D5 / D6) -------------------------------------------------

function parseSchema(v: unknown): Json {
  if (typeof v === 'string') {
    try {
      return obj(JSON.parse(v))
    } catch {
      return {}
    }
  }
  return obj(v)
}

function hasMasked(v: unknown): boolean {
  if (typeof v === 'string') return MASKED.test(v)
  if (Array.isArray(v)) return v.some(hasMasked)
  if (v && typeof v === 'object') return Object.values(v as Json).some(hasMasked)
  return false
}

// Required keys that only appear in if/then/else branches take the matching
// branch's const/default (400 PolicyValidationError otherwise).
function fillRequired(cfg: Json, schema: Json): void {
  const matches = (cond: unknown): boolean =>
    Object.entries(obj(obj(cond).properties)).every(([k, p]) => !('const' in obj(p)) || cfg[k] === obj(p).const)
  const allOf = Array.isArray(schema.allOf) ? schema.allOf : []
  const branches = [schema, ...allOf]
    .map(obj)
    .filter((b) => 'if' in b)
    .map((b) => obj(matches(b.if) ? b.then : b.else))
  for (const key of strings(schema.required)) {
    if (key in cfg) continue
    for (const b of branches) {
      const p = obj(obj(b.properties)[key])
      if ('const' in p || 'default' in p) {
        cfg[key] = 'const' in p ? p.const : p.default
        break
      }
    }
  }
}

const tagged = (p: unknown): boolean => strings(obj(obj(p)['@context'])['@characteristics']).includes('security:sensitive')

// Config fields tagged security:sensitive (secrets: the source never returns
// their values) that this policy uses: set in the source, or required with no
// fixed value in the if/then/else branch that applies. The target schema's
// tags first, else the saved catalog (policyTemplates/).
function sensitiveInUse(src: Json, cfg: Json, schema: Json, assetId: string): string[] {
  const tags = new Set<string>()
  const fixed = new Set<string>()
  const scan = (props: Json, prefix: string): void => {
    for (const [k, p] of Object.entries(props)) {
      if (tagged(p)) tags.add(prefix + k)
      if (obj(p).properties) scan(obj(obj(p).properties), `${prefix}${k}.`)
    }
  }
  const matches = (cond: unknown): boolean =>
    Object.entries(obj(obj(cond).properties)).every(([k, p]) => !('const' in obj(p)) || cfg[k] === obj(p).const)
  const active = (Array.isArray(schema.allOf) ? schema.allOf : [])
    .map(obj)
    .filter((b) => 'if' in b)
    .map((b) => obj(matches(b.if) ? b.then : b.else))
  scan(obj(schema.properties), '')
  for (const b of active) {
    for (const [k, p] of Object.entries(obj(b.properties))) {
      if ('const' in obj(p)) fixed.add(k)
      else scan({ [k]: p }, '')
    }
  }
  const fields = tags.size > 0 ? [...tags] : (SENSITIVE_FIELDS[assetId] ?? [])
  const required = new Set([...strings(schema.required), ...active.flatMap((b) => strings(b.required))])
  return fields.filter((f) => {
    const top = f.split('.')[0]
    return !fixed.has(top) && (top in src || required.has(top))
  })
}

interface Sanitised {
  config: Json
  rows: ApimManualRow[]
  masked: string[]
  // Required by the target template, with no value from the source (e.g. a
  // password the source doesn't return): the create would be refused (400).
  missing: string[]
  // Secret fields in use (sensitiveInUse): the policy is applied by hand.
  sensitive: string[]
}

function sanitiseConfig(
  src: Json,
  schema: Json,
  ctx: { object: string; where: string; assetId: string; orgIds: Map<string, string>; sourceHost: string }
): Sanitised {
  const props = obj(schema.properties)
  // Keys defined only in if/then/else branches (top-level or allOf) are part of the template too.
  const branchKeys = [schema, ...(Array.isArray(schema.allOf) ? schema.allOf : [])]
    .map(obj)
    .flatMap((b) => [b.then, b.else].flatMap((x) => Object.keys(obj(obj(x).properties))))
  const known = [...new Set([...Object.keys(props), ...branchKeys])]
  // Keys the template doesn't define are copied as-is unless the template refuses extra keys.
  const closed = schema.additionalProperties === false || schema.unevaluatedProperties === false
  const rows: ApimManualRow[] = []
  const masked: string[] = []
  const cfg: Json = {}
  for (const [k, p] of Object.entries(props)) if ('default' in obj(p)) cfg[k] = obj(p).default
  for (const [k, v] of Object.entries(src)) {
    if (/tls/i.test(k)) {
      rows.push(row(ctx.object, ctx.where, 'D5', `TLS setting "${k}" not copied`, `Set "${k}" on the target policy by hand`))
      continue
    }
    if (closed && known.length > 0 && !known.includes(k)) {
      rows.push(
        row(ctx.object, ctx.where, 'D5', `"${k}" is not in the latest template version`, 'Check if the new version needs an equivalent setting')
      )
      continue
    }
    if (hasMasked(v)) {
      masked.push(k)
      continue
    }
    const notes = new Set<string>()
    cfg[k] = remap(v, ctx, notes)
    for (const n of notes) rows.push(row(ctx.object, ctx.where, 'D5', `"${k}" ${n}`, `Check "${k}" on the target policy`))
  }
  fillRequired(cfg, schema)
  const missing = strings(schema.required).filter((k) => !(k in cfg) && !masked.includes(k))
  return { config: cfg, rows, masked, missing, sensitive: sensitiveInUse(src, cfg, schema, ctx.assetId) }
}

function remap(v: unknown, ctx: { orgIds: Map<string, string>; sourceHost: string }, notes: Set<string>): unknown {
  if (typeof v === 'string') {
    let out = v
    for (const [s, t] of ctx.orgIds) {
      if (out.includes(s)) {
        out = out.split(s).join(t)
        notes.add('had a source business group id — replaced with the target one')
      }
    }
    if (ctx.sourceHost && out.includes(ctx.sourceHost)) notes.add(`points at the source control plane (${ctx.sourceHost}) — copied unchanged`)
    return out
  }
  if (Array.isArray(v)) return v.map((x) => remap(x, ctx, notes))
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v as Json).map(([k, x]) => [k, remap(x, ctx, notes)]))
  return v
}

// Policy POST with the two known 409s: same-characteristic policies need
// allowDuplicated; labels are unique per org, so a clash drops the label.
async function postPolicy(path: string, body: Json, rows: ApimManualRow[], object: string, where: string): Promise<Json> {
  let url = path
  let b = body
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return obj(await authedPost('target', url, b, { logBody: false }))
    } catch (err) {
      const m = message(err)
      if (!/HTTP 409/.test(m)) throw err
      if (/DuplicatedPolicy/i.test(m) && !url.includes('allowDuplicated')) {
        url = `${path}${path.includes('?') ? '&' : '?'}allowDuplicated=true`
        continue
      }
      if (typeof b.label === 'string' && !/DuplicatedPolicy/i.test(m)) {
        const { label, ...rest } = b
        b = rest
        rows.push(row(object, where, 'other', `Label "${String(label)}" is already used in the target org`, 'Set a label by hand if needed'))
        continue
      }
      throw err
    }
  }
  throw new Error(`target: ${object} — policy create kept failing with HTTP 409`)
}

// ---- Proxy (D4) --------------------------------------------------------------

function versionCompare(a: string, b: string): number {
  const pa = a.split(/[.-]/).map((x) => Number(x) || 0)
  const pb = b.split(/[.-]/).map((x) => Number(x) || 0)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) - (pb[i] ?? 0)
  return 0
}

function proxyAppName(detail: Json, assetId: string): string {
  const raw = str(obj(detail.deployment).applicationName) ?? `${assetId}-proxy`
  const name = raw
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 42)
    .replace(/-$/, '')
  return name.length >= 3 ? name : `${name}-proxy`.slice(0, 42)
}

async function proxyDeployment(t: string, te: string, target: { id: string; name: string }, appName: string): Promise<Json> {
  const body = await authedGet('target', `/proxies/xapi/v1/organizations/${ENC(t)}/targets/${ENC(target.id)}/runtimes/mule/versions`, {
    operation: 'newdeployment'
  })
  const all = (Array.isArray(body) ? body : []) as Json[]
  const lts = all.filter((v) => str(v.channel)?.toUpperCase() === 'LTS')
  const pick = (lts.length ? lts : all)
    .filter((v) => str(v.baseVersion))
    .sort((a, b) => versionCompare(str(b.baseVersion)!, str(a.baseVersion)!))[0]
  if (!pick) throw new Error(`target: no Mule runtime versions offered for proxy deploys on ${target.name}`)
  const version = str(pick.baseVersion)!
  const javas = (Array.isArray(pick.javaVersions) ? pick.javaVersions : [])
    .map((j) => (typeof j === 'string' ? j : (str(obj(j).version) ?? '')))
    .filter(Boolean)
  const java = javas.includes('17') ? '17' : (javas[javas.length - 1] ?? '17')
  return {
    environmentId: te,
    type: 'CH2',
    expectedStatus: 'deployed',
    overwrite: false,
    gatewayVersion: version,
    applicationName: appName,
    targetId: target.id,
    targetName: target.name,
    targetType: 'MC',
    target: {
      targetId: target.id,
      deploymentSettings: { runtimeVersion: version, runtime: { version, releaseChannel: str(pick.channel) ?? 'LTS', java } }
    }
  }
}

// ---- D3 instance map ---------------------------------------------------------

async function recordInstance(env: Env, sourceId: string, name: string, targetId: string, status: 'created' | 'exists'): Promise<void> {
  try {
    await upsertObjectMigrationMapping({
      sourceOrgId: requireSession('source').orgId,
      targetOrgId: requireSession('target').orgId,
      phase: PHASE,
      category: INSTANCE_CATEGORY,
      sourceObjectId: sourceId,
      sourceObjectName: name,
      matchKey: `${env.o}/${env.e}`,
      targetObjectId: targetId,
      targetObjectName: `${env.t}/${env.te}`,
      reconcileStatus: status,
      detail: null,
      lastReconciledAt: new Date()
    })
  } catch (err) {
    logError(`API Manager: could not store the instance id map for API ${sourceId} — ${message(err)}`, 'target')
  }
}

async function instanceMap(): Promise<Map<string, { targetId: string; env: string }>> {
  const out = new Map<string, { targetId: string; env: string }>()
  try {
    const rows = await getObjectMigrationMappingsForCategory(
      requireSession('source').orgId,
      requireSession('target').orgId,
      INSTANCE_CATEGORY
    )
    for (const r of rows) if (r.targetObjectId) out.set(r.sourceObjectId, { targetId: r.targetObjectId, env: r.targetObjectName ?? '' })
  } catch (err) {
    logError(`API Manager: instance id map unreadable (database) — ${message(err)}`, 'target')
  }
  return out
}

// Instances Discover's last sync matched in the target ("bgId/envId/id" → target id); the plan
// may never have recorded them (the instance map above only has what a plan created or matched).
async function syncedMatches(): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  try {
    const rows = await getObjectMigrationMappingsForCategory(requireSession('source').orgId, requireSession('target').orgId, 'instances')
    for (const r of rows) if (r.phase === 'api_manager' && r.targetObjectId) out.set(r.sourceObjectId, r.targetObjectId)
  } catch (err) {
    logError(`API Manager: Discover's instance matches unreadable (database) — ${message(err)}`, 'target')
  }
  return out
}

// CloudHub 2.0 / Runtime Fabric: an HTTP proxy listens on 8081 (400
// InvalidOperationError otherwise). The source's other port → 8081.
function rtfProxyUri(deploymentType: string, uri: string | undefined): { uri: string | null; fromPort?: string } {
  if (!uri || (deploymentType !== 'CH2' && deploymentType !== 'RF')) return { uri: uri ?? null }
  try {
    const u = new URL(uri)
    if (u.protocol !== 'http:' || u.port === '8081') return { uri }
    const fromPort = u.port || '80'
    u.port = '8081'
    return { uri: u.toString(), fromPort }
  } catch {
    return { uri }
  }
}

function instanceAssetId(i: Json): string | undefined {
  return str(i.assetId) ?? str(obj(i.asset).assetId)
}

// `taken`: target instances already matched to another source instance. One
// target instance stands for one source instance only: the source can have
// several instances of the same asset, version and label in an env.
function findInstance(
  list: Json[],
  spec: { assetId: string; version: string },
  label?: string,
  taken: Set<string> = new Set()
): string | undefined {
  const hit = list.find(
    (i) =>
      instanceAssetId(i) === spec.assetId &&
      str(i.assetVersion) === spec.version &&
      (str(i.instanceLabel) ?? '') === (label ?? '') &&
      !taken.has(idOf(i.id) ?? '')
  )
  return idOf(hit?.id)
}

// ---- Plan ----------------------------------------------------------------------

export async function planApim(refs: ApimSelectionRefs): Promise<ApimPlanResult> {
  const sRoot = requireSession('source').orgId
  const tRoot = requireSession('target').orgId
  const sourceHost = new URL(requireSession('source').baseUrl).host
  const sel: ApimSelectionRefs = {
    instances: Array.isArray(refs?.instances) ? refs.instances : [],
    automatedPolicies: Array.isArray(refs?.automatedPolicies) ? refs.automatedPolicies : [],
    groupInstances: Array.isArray(refs?.groupInstances) ? refs.groupInstances : [],
    clientAppIds: strings(refs?.clientAppIds),
    proxyTargets: obj(refs?.proxyTargets) as Record<string, string>
  }
  for (const r of [...sel.instances, ...sel.automatedPolicies, ...sel.groupInstances]) {
    if (!UUID.test(r.orgId) || !UUID.test(r.envId) || !/^\d{1,12}$/.test(String(r.id))) throw new Error('Selection holds an invalid id')
  }

  const next = new Map<string, Internal>()
  targetIds.clear()
  const manual: ApimManualRow[] = []
  const unmapped = new Set<string>()
  const proxyEnvs = new Map<string, ApimProxyEnv>()
  const cache = memo()
  const list = (label: 'source' | 'target', path: string, key: string, params: Record<string, string | number | boolean> = {}): Promise<Json[]> =>
    cache(`${label} ${path} ${JSON.stringify(params)}`, () => listAll(path, key, params, label))

  const mapping: BusinessGroupMapping = await businessGroupMapping()
  const bgName = new Map(mapping.sourceGroups.map((g) => [g.id, g.name]))
  const instMap = await instanceMap()
  const synced = await syncedMatches()

  const add = (item: Omit<ApimPlanItem, 'dependsOn'> & { dependsOn?: string[] }, run?: Run): void => {
    next.set(item.key, { item: { ...item, dependsOn: item.dependsOn ?? [] }, run })
  }

  const envsOf = (label: 'source' | 'target', orgId: string): Promise<Json[]> =>
    cache(`envs ${label} ${orgId}`, () => paginate(label, `/accounts/api/organizations/${ENC(orgId)}/environments`, {}, 100))

  const envCtx = (o: string, e: string): Promise<Env> =>
    cache(`env ${o}/${e}`, async () => {
      const srcEnv = (await envsOf('source', o)).find((x) => str(x.id) === e)
      const envName = str(srcEnv?.name) ?? e
      const where = `${bgName.get(o) ?? o} / ${envName}`
      const t = mapping.targetFor.get(o)
      if (!t) {
        const why = `Business group "${bgName.get(o) ?? o}" has no target business group of the same name`
        unmapped.add(why)
        return { o, e, where, why }
      }
      const te = (await envsOf('target', t.id)).find((x) => sameName(str(x.name), envName))
      if (!te) {
        const why = `Environment "${envName}" is missing in target business group "${t.name}"`
        unmapped.add(why)
        return { o, e, where, t: t.id, tName: t.name, why }
      }
      return { o, e, where, t: t.id, tName: t.name, te: str(te.id), teName: str(te.name) }
    })

  const templates = (t: string, te: string): Promise<Json[]> =>
    cache(`tpl ${t}/${te}`, async () => {
      const body = await authedGet('target', `${xam(t)}/exchange-policy-templates`, { environmentId: te, latest: true, splitModel: true })
      return (Array.isArray(body) ? body : []) as Json[]
    })

  interface Template {
    id: string
    groupId: string
    assetId: string
    version: string
    schema: Json
  }
  // Latest template version visible in the target env (D6). Custom policies
  // must sit under the mapped business group (or their original group).
  const resolveTemplate = async (env: Env, asset: { groupId: string; assetId: string }): Promise<Template | undefined> => {
    const custom = mapping.sourceOrgIds.has(asset.groupId)
    const mapped = mapping.orgIdMapping.get(asset.groupId)
    const same = (await templates(env.t!, env.te!)).filter((x) => str(x.assetId) === asset.assetId)
    const hit =
      (mapped ? same.find((x) => str(x.groupId) === mapped) : undefined) ??
      same.find((x) => str(x.groupId) === asset.groupId) ??
      (custom ? undefined : same[0])
    const g = str(hit?.groupId)
    const v = str(hit?.version)
    if (!hit || !g || !v) return undefined
    const detail = obj(
      await cache(`tpld ${env.t}/${g}/${asset.assetId}/${v}`, () =>
        authedGet('target', `${xam(env.t!)}/exchange-policy-templates/${ENC(g)}/${ENC(asset.assetId)}/${ENC(v)}`, {
          includeAllVersions: true,
          splitModel: true
        })
      )
    )
    return {
      id: idOf(detail.id) ?? idOf(hit.id) ?? '',
      groupId: g,
      assetId: asset.assetId,
      version: str(detail.version) ?? v,
      schema: parseSchema(detail.configuration)
    }
  }

  const blockedEnv = (env: Env, key: string, kind: ApimItemKind, label: string): boolean => {
    if (!env.why) return false
    add({ key, kind, label, where: env.where, action: 'blocked', reason: env.why })
    return true
  }

  // Contracts are planned after the client apps; collected here.
  const contractJobs: (() => Promise<void>)[] = []

  // ---- 1. Automated policies --------------------------------------------------
  for (const ref of sel.automatedPolicies) {
    const key = `ap:${ref.orgId}/${ref.envId}/${ref.id}`
    const env = await envCtx(ref.orgId, ref.envId)
    try {
      const raw = (await list('source', `${xam(ref.orgId)}/automated-policies`, 'automatedPolicies', { environmentId: ref.envId })).find(
        (p) => idOf(p.id) === String(ref.id)
      )
      if (!raw) {
        add({ key, kind: 'automated_policy', label: `Automated policy ${ref.id}`, where: env.where, action: 'blocked', reason: 'Not found in the source any more' })
        continue
      }
      const asset = { groupId: str(raw.groupId) ?? '', assetId: str(raw.assetId) ?? '' }
      const label = str(raw.label)
      const name = `${asset.assetId}${label ? ` (${label})` : ''}`
      const base = { key, kind: 'automated_policy' as const, label: name, where: env.where, targetOrgName: env.tName }
      if (blockedEnv(env, key, 'automated_policy', name)) continue
      const tpl = await resolveTemplate(env, asset)
      if (!tpl) {
        add({ ...base, action: 'blocked', reason: `Policy ${asset.assetId} not available in the target — run Exchange first for custom policies` })
        continue
      }
      const existing = (
        await list('target', `${xam(env.t!)}/automated-policies`, 'automatedPolicies', { environmentId: env.te! })
      ).find((p) => str(p.assetId) === asset.assetId && (str(p.label) ?? '') === (label ?? ''))
      if (existing) {
        targetIds.set(key, idOf(existing.id) ?? 'exists')
        add({ ...base, action: 'skip', reason: 'Already in the target' })
        continue
      }
      const s = sanitiseConfig(obj(raw.configurationData), tpl.schema, {
        object: `Automated policy ${name}`,
        where: env.where,
        assetId: asset.assetId,
        orgIds: mapping.orgIdMapping,
        sourceHost
      })
      manual.push(...s.rows)
      if (s.sensitive.length) {
        manual.push(row(`Automated policy ${name}`, env.where, 'D5', `Secret value(s) the source doesn't return: ${s.sensitive.join(', ')}`, 'Create this automated policy by hand'))
        add({ ...base, action: 'manual', reason: `Secret value(s) the source doesn't return: ${s.sensitive.join(', ')}` })
        continue
      }
      if (s.masked.length) {
        manual.push(row(`Automated policy ${name}`, env.where, 'D5', `Masked value(s): ${s.masked.join(', ')}`, 'Create this automated policy by hand'))
        add({ ...base, action: 'manual', reason: 'Has masked (secret) config values' })
        continue
      }
      if (s.missing.length) {
        manual.push(row(`Automated policy ${name}`, env.where, 'D5', `Required value(s) not readable from the source: ${s.missing.join(', ')}`, 'Create this automated policy by hand'))
        add({ ...base, action: 'manual', reason: `Required value(s) not readable from the source: ${s.missing.join(', ')}` })
        continue
      }
      if (raw.disabled === true) {
        manual.push(row(`Automated policy ${name}`, env.where, 'other', 'Disabled in the source', 'Disable it in the target by hand'))
      }
      const reason = tpl.version !== str(raw.assetVersion) ? `${str(raw.assetVersion) ?? '?'} → ${tpl.version} (latest)` : undefined
      add({ ...base, action: 'create', reason }, async () => {
        const rows: ApimManualRow[] = []
        const again = (
          await listAll(`${xam(env.t!)}/automated-policies`, 'automatedPolicies', { environmentId: env.te! }, 'target')
        ).find((p) => str(p.assetId) === asset.assetId && (str(p.label) ?? '') === (label ?? ''))
        if (again) {
          targetIds.set(key, idOf(again.id) ?? 'exists')
          return done('skipped', 'Already in the target')
        }
        const created = await postPolicy(
          `${am(env.t!)}/automated-policies`,
          {
            configurationData: s.config,
            pointcutData: raw.pointcutData ?? null,
            ruleOfApplication: { ...obj(raw.ruleOfApplication), organizationId: env.t, environmentId: env.te },
            groupId: tpl.groupId,
            assetId: tpl.assetId,
            assetVersion: tpl.version,
            ...(label ? { label } : {})
          },
          rows,
          `Automated policy ${name}`,
          env.where
        )
        targetIds.set(key, idOf(created.id) ?? 'created')
        return done('created', `Automated policy ${idOf(created.id) ?? ''} (${tpl.version})`, rows)
      })
    } catch (err) {
      add({ key, kind: 'automated_policy', label: `Automated policy ${ref.id}`, where: env.where, action: 'blocked', reason: message(err) })
    }
  }

  // ---- 2. API instances → tiers → policies ------------------------------------
  const instanceSpec = new Map<string, { groupId: string; assetId: string; version: string; versionGroup: string; name: string }>()
  // Target instances the D3 map gives to source instances not in this plan.
  const planned = new Set(sel.instances.map((r) => String(r.id)))
  const reserved = new Set([...instMap].filter(([sid]) => !planned.has(sid)).map(([, m]) => m.targetId))
  // …plus those this plan matched or created for another source instance.
  const takenFor = (key: string): Set<string> => {
    const out = new Set(reserved)
    for (const [k, id] of targetIds) if (k.startsWith('inst:') && k !== key) out.add(id)
    return out
  }
  for (const ref of [...sel.instances].sort((a, b) => String(a.id).localeCompare(String(b.id), undefined, { numeric: true }))) {
    const key = `inst:${ref.orgId}/${ref.envId}/${ref.id}`
    const env = await envCtx(ref.orgId, ref.envId)
    try {
      const base = `${am(ref.orgId, ref.envId)}/apis/${ENC(String(ref.id))}`
      const detail = obj(await authedGet('source', base))
      const spec = { groupId: str(detail.groupId) ?? '', assetId: str(detail.assetId) ?? '', version: str(detail.assetVersion) ?? '' }
      const label = str(detail.instanceLabel)
      const name = `${spec.assetId} ${spec.version}${label ? ` · ${label}` : ''}`
      const technology = str(detail.technology) ?? 'mule4'
      const ep = obj(detail.endpoint)
      const proxy = !!str(ep.proxyUri)
      const item = { key, kind: 'instance' as const, label: name, where: env.where, targetOrgName: env.tName }
      if (technology === 'mule3') {
        manual.push(
          row(`API ${name}`, env.where, 'D11', `Mule 3 instance (${str(ep.deploymentType) ?? 'runtime unknown'})`, 'Migrate by hand or plan a Mule 4 upgrade')
        )
        add({ ...item, action: 'manual', reason: 'Mule 3 — not migrated' })
        continue
      }
      if (blockedEnv(env, key, 'instance', name)) continue
      const t = env.t!
      const te = env.te!
      const tGroup = mapping.orgIdMapping.get(spec.groupId) ?? spec.groupId
      if (!(await targetAssetExists(tGroup, spec.assetId, spec.version))) {
        add({ ...item, action: 'blocked', reason: `Exchange asset ${spec.assetId}:${spec.version} is not in the target — run Exchange first` })
        continue
      }
      const tSpec = { groupId: tGroup, assetId: spec.assetId, version: spec.version }
      instanceSpec.set(key, { ...tSpec, versionGroup: str(detail.productVersion) ?? 'v1', name })

      // D4 and D5 for the instance, raised once it's known whether it's in the target (Q3).
      const reminders: ApimManualRow[] = []
      let proxyTarget: { id: string; name: string } | undefined
      if (proxy) {
        const pkey = `${t}/${te}`
        const targets = await cache(`ch2 ${t}`, async () =>
          (await listDeployTargets({ orgId: t })).filter((x) => x.kind === 'cloudhub2').map((x) => ({ id: x.id, name: x.name, detail: x.detail }))
        )
        const pe = proxyEnvs.get(pkey) ?? { key: pkey, orgName: env.tName ?? t, envName: env.teName ?? te, instances: [], targets }
        pe.instances.push(name)
        proxyEnvs.set(pkey, pe)
        const choice = sel.proxyTargets[pkey]
        if (!choice) {
          add({ ...item, action: 'blocked', reason: `Pick a CloudHub 2.0 target for proxies in ${pe.orgName} / ${pe.envName}` })
          continue
        }
        if (choice === 'none') {
          reminders.push(row(`API ${name}`, env.where, 'D4', 'Proxy config copied, proxy not deployed', 'Deploy the proxy from API Manager'))
        } else {
          proxyTarget = targets.find((x) => x.id === choice)
          if (!proxyTarget) {
            add({ ...item, action: 'blocked', reason: 'The chosen CloudHub 2.0 target is not available any more' })
            continue
          }
        }
      }
      if (Array.isArray(ep.tlsContexts) ? ep.tlsContexts.length > 0 : !!ep.tlsContexts) {
        reminders.push(row(`API ${name}`, env.where, 'D5', 'Endpoint TLS contexts not copied', 'Set the TLS contexts on the target instance'))
      }

      const [policies, tiers, contracts] = await Promise.all([
        list('source', `${base}/policies`, 'policies', { fullInfo: false }),
        list('source', `${base}/tiers`, 'tiers'),
        list('source', `${xam(ref.orgId, ref.envId)}/apis/${ENC(String(ref.id))}/contracts`, 'contracts')
      ])

      const targetList = await list('target', `${xam(t, te)}/apis`, 'instances', API_FAMILY)
      const ids = new Set(targetList.map((i) => idOf(i.id)))
      const fromMap = instMap.get(String(ref.id))
      const taken = takenFor(key)
      const existing =
        fromMap && fromMap.env === `${t}/${te}` && ids.has(fromMap.targetId) && !taken.has(fromMap.targetId)
          ? fromMap.targetId
          : findInstance(targetList, spec, label, taken)
      manual.push(...reminders.map((r) => (existing ? { ...r, onlyIfNew: true } : r)))
      if (existing) {
        targetIds.set(key, existing)
        await recordInstance(env, String(ref.id), name, existing, 'exists')
        add({ ...item, action: 'skip', reason: `Already in the target (API ${existing})` })
      } else {
        if (technology === 'flexGateway') {
          manual.push(
            row(`API ${name}`, env.where, 'other', 'Flex Gateway instance created config only', 'Register a Flex Gateway in the target environment and deploy the API to it')
          )
        }
        const deploymentType = str(ep.deploymentType)
        const targetDeploymentType = !deploymentType || deploymentType === 'CH' ? 'CH2' : deploymentType
        const proxyUri = rtfProxyUri(targetDeploymentType, str(ep.proxyUri))
        if (proxyUri.fromPort) {
          manual.push(
            row(`API ${name}`, env.where, 'D4', `Proxy port ${proxyUri.fromPort} → 8081 (CloudHub 2.0 / Runtime Fabric take 8081 for HTTP)`, 'Check the proxy URI on the target instance')
          )
        }
        add({ ...item, action: 'create', reason: proxyTarget ? `Proxy → ${proxyTarget.name}` : undefined }, async () => {
          const again = findInstance(await listAll(`${xam(t, te)}/apis`, 'instances', API_FAMILY, 'target'), spec, label, takenFor(key))
          if (again) {
            targetIds.set(key, again)
            await recordInstance(env, String(ref.id), name, again, 'exists')
            return done('skipped', `Already in the target (API ${again})`)
          }
          const body: Json = {
            technology,
            approvalMethod: str(detail.approvalMethod) ?? null,
            providerId: null,
            endpointUri: str(detail.endpointUri) ?? null,
            endpoint: {
              deploymentType: targetDeploymentType,
              // Flex Gateway takes null only (400 InvalidArgumentError otherwise).
              muleVersion4OrAbove: technology === 'flexGateway' ? null : ep.muleVersion4OrAbove !== false,
              uri: str(ep.uri) ?? null,
              type: str(ep.type) ?? str(detail.endpointType) ?? 'http',
              isCloudHub: null,
              proxyUri: proxyUri.uri,
              // Flex Gateway takes null only, as muleVersion4OrAbove.
              referencesUserDomain: technology === 'flexGateway' ? null : false,
              responseTimeout: typeof ep.responseTimeout === 'number' ? ep.responseTimeout : null,
              tlsContexts: null,
              ...(ep.wsdlConfig ? { wsdlConfig: ep.wsdlConfig } : {}),
              ...(str(ep.validation) ? { validation: ep.validation } : {})
            },
            spec: { assetId: tSpec.assetId, groupId: tSpec.groupId, version: tSpec.version },
            ...(label ? { instanceLabel: label } : {})
          }
          if (proxyTarget) body.deployment = await proxyDeployment(t, te, proxyTarget, proxyAppName(detail, spec.assetId))
          const created = obj(await authedPost('target', `${xam(t, te)}/apis`, body, { logBody: false }))
          const apiId = idOf(created.id)
          if (!apiId) throw new Error('target: API Manager did not return the new API id')
          targetIds.set(key, apiId)
          await recordInstance(env, String(ref.id), name, apiId, 'created')
          logInfo(`API Manager: created API ${apiId} for ${name} (source ${ref.id})`, 'target')
          return done('created', `API ${apiId}${proxyTarget ? ` — proxy deploying to ${proxyTarget.name}` : ''}`)
        })
      }

      // Tiers
      const targetTiers = existing ? await list('target', `${am(t, te)}/apis/${ENC(existing)}/tiers`, 'tiers') : []
      const tierKeys = new Map<string, string>()
      for (const tier of tiers) {
        const tid = idOf(tier.id) ?? ''
        const tkey = `tier:${ref.orgId}/${ref.envId}/${ref.id}/${tid}`
        tierKeys.set(tid, tkey)
        const tname = str(tier.name) ?? '(unnamed tier)'
        const titem = { key: tkey, kind: 'tier' as const, label: `${tname} tier on ${name}`, where: env.where, targetOrgName: env.tName, dependsOn: [key] }
        const hit = targetTiers.find((x) => sameName(str(x.name), tname))
        if (hit) {
          targetIds.set(tkey, idOf(hit.id) ?? 'exists')
          add({ ...titem, action: 'skip', reason: 'Already in the target' })
          continue
        }
        add({ ...titem, action: 'create' }, async () => {
          const api = targetIds.get(key)!
          const again = (await listAll(`${am(t, te)}/apis/${ENC(api)}/tiers`, 'tiers', {}, 'target')).find((x) => sameName(str(x.name), tname))
          if (again) {
            targetIds.set(tkey, idOf(again.id) ?? 'exists')
            return done('skipped', 'Already in the target')
          }
          const limits = (Array.isArray(tier.limits) ? (tier.limits as Json[]) : []).map((l) => ({
            maximumRequests: Number(l.maximumRequests) || 0,
            timePeriodInMilliseconds: Number(l.timePeriodInMilliseconds) || 0,
            visible: l.visible !== false
          }))
          const created = obj(
            await authedPost('target', `${am(t, te)}/apis/${ENC(api)}/tiers`, {
              name: tname,
              description: str(tier.description) ?? '',
              autoApprove: tier.autoApprove === true,
              status: str(tier.status) ?? 'ACTIVE',
              apiVersionId: String(api),
              limits
            }, { logBody: false })
          )
          targetIds.set(tkey, idOf(created.id) ?? 'created')
          return done('created', `Tier ${idOf(created.id) ?? ''}`)
        })
      }

      // Policies, in source order
      const targetPolicies = existing ? await list('target', `${am(t, te)}/apis/${ENC(existing)}/policies`, 'policies', { fullInfo: false }) : []
      const sorted = [...policies].sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0))
      for (const p of sorted) {
        const pid = idOf(p.id) ?? ''
        const pkey = `pol:${ref.orgId}/${ref.envId}/${ref.id}/${pid}`
        const asset = { groupId: str(p.groupId) ?? '', assetId: str(p.assetId) ?? '' }
        const plabel = str(p.label)
        const pname = `${asset.assetId}${plabel ? ` (${plabel})` : ''} on ${name}`
        const pitem = { key: pkey, kind: 'policy' as const, label: pname, where: env.where, targetOrgName: env.tName, dependsOn: [key] }
        const tpl = await resolveTemplate(env, asset)
        if (!tpl) {
          add({ ...pitem, action: 'blocked', reason: `Policy ${asset.assetId} not available in the target — run Exchange first for custom policies` })
          continue
        }
        const hit = targetPolicies.find((x) => str(x.assetId) === asset.assetId && (str(x.label) ?? '') === (plabel ?? ''))
        if (hit) {
          targetIds.set(pkey, idOf(hit.id) ?? 'exists')
          add({ ...pitem, action: 'skip', reason: 'Already in the target' })
          continue
        }
        const s = sanitiseConfig(obj(p.configurationData), tpl.schema, {
          object: `Policy ${pname}`,
          where: env.where,
          assetId: asset.assetId,
          orgIds: mapping.orgIdMapping,
          sourceHost
        })
        manual.push(...s.rows)
        if (s.sensitive.length) {
          manual.push(row(`Policy ${pname}`, env.where, 'D5', `Secret value(s) the source doesn't return: ${s.sensitive.join(', ')}`, 'Apply this policy by hand'))
          add({ ...pitem, action: 'manual', reason: `Secret value(s) the source doesn't return: ${s.sensitive.join(', ')}` })
          continue
        }
        if (s.masked.length) {
          manual.push(row(`Policy ${pname}`, env.where, 'D5', `Masked value(s): ${s.masked.join(', ')}`, 'Apply this policy by hand'))
          add({ ...pitem, action: 'manual', reason: 'Has masked (secret) config values' })
          continue
        }
        if (s.missing.length) {
          manual.push(row(`Policy ${pname}`, env.where, 'D5', `Required value(s) not readable from the source: ${s.missing.join(', ')}`, 'Apply this policy by hand'))
          add({ ...pitem, action: 'manual', reason: `Required value(s) not readable from the source: ${s.missing.join(', ')}` })
          continue
        }
        const reason = [
          tpl.version !== str(p.assetVersion) ? `${str(p.assetVersion) ?? '?'} → ${tpl.version} (latest)` : undefined,
          p.disabled === true ? 'disabled' : undefined
        ]
          .filter(Boolean)
          .join(', ')
        add({ ...pitem, action: 'create', reason: reason || undefined }, async () => {
          const api = targetIds.get(key)!
          const rows: ApimManualRow[] = []
          const path = `${am(t, te)}/apis/${ENC(api)}/policies`
          const again = (await listAll(path, 'policies', { fullInfo: false }, 'target')).find(
            (x) => str(x.assetId) === asset.assetId && (str(x.label) ?? '') === (plabel ?? '')
          )
          if (again) {
            targetIds.set(pkey, idOf(again.id) ?? 'exists')
            return done('skipped', 'Already in the target')
          }
          const created = await postPolicy(
            path,
            {
              configurationData: s.config,
              apiVersionId: numeric(api),
              pointcutData: p.pointcutData ?? null,
              policyTemplateId: tpl.id,
              groupId: tpl.groupId,
              assetId: tpl.assetId,
              assetVersion: tpl.version,
              ...(plabel ? { label: plabel } : {})
            },
            rows,
            `Policy ${pname}`,
            env.where
          )
          const newId = idOf(created.id)
          targetIds.set(pkey, newId ?? 'created')
          if (p.disabled === true && newId) {
            try {
              await authedPatch('target', `${path}/${ENC(newId)}`, { disabled: true })
            } catch (err) {
              rows.push(row(`Policy ${pname}`, env.where, 'other', `Could not disable it: ${message(err)}`, 'Disable it in the target by hand'))
            }
          }
          return done('created', `Policy ${newId ?? ''} (${tpl.version}${p.disabled === true ? ', disabled' : ''})`, rows)
        })
      }

      // Contracts (planned after apps)
      contractJobs.push(() =>
        planContracts({
          env,
          kind: 'api',
          parentSourceId: String(ref.id),
          parentKey: key,
          parentIdKey: key,
          parentName: name,
          tierKeys,
          contracts,
          existingParent: existing,
          asset: instanceSpec.get(key)!
        })
      )
    } catch (err) {
      add({ key, kind: 'instance', label: `API ${ref.id}`, where: env.where, action: 'blocked', reason: message(err) })
    }
  }

  // ---- 3. API groups → group tiers -------------------------------------------
  const byGroup = new Map<string, { o: string; groupId: string; gis: { e: string; raw: Json }[] }>()
  for (const ref of sel.groupInstances) {
    const env = await envCtx(ref.orgId, ref.envId)
    const raw = (await list('source', `${am(ref.orgId, ref.envId)}/groupInstances`, 'instances')).find((g) => idOf(g.id) === String(ref.id))
    if (!raw) {
      add({ key: `grp:${ref.orgId}/gi-${ref.id}`, kind: 'api_group', label: `API group instance ${ref.id}`, where: env.where, action: 'blocked', reason: 'Not found in the source any more' })
      continue
    }
    const groupId = idOf(raw.groupId) ?? `gi-${ref.id}`
    const gkey = `${ref.orgId}/${groupId}`
    const g = byGroup.get(gkey) ?? { o: ref.orgId, groupId, gis: [] }
    g.gis.push({ e: ref.envId, raw })
    byGroup.set(gkey, g)
  }
  for (const g of byGroup.values()) {
    const key = `grp:${g.o}/${g.groupId}`
    const envs = await Promise.all(g.gis.map((gi) => envCtx(g.o, gi.e)))
    const src = (await list('source', `${am(g.o)}/groups`, 'groups')).find((x) => idOf(x.id) === g.groupId)
    const gname = str(src?.name) ?? str(g.gis[0].raw.groupName) ?? `group ${g.groupId}`
    const where = envs.map((e) => e.where).join(', ')
    const t = envs[0].t
    const item = {
      key,
      kind: 'api_group' as const,
      label: `API group ${gname}`,
      where,
      targetOrgName: envs[0].tName,
      envs: g.gis.map((gi) => `${g.o}/${gi.e}`)
    }
    const why = envs.find((e) => e.why)?.why
    if (why || !t) {
      add({ ...item, action: 'blocked', reason: why ?? 'Business group not mapped' })
      continue
    }
    try {
      const srcVersions = Array.isArray(src?.versions) ? (src!.versions as Json[]) : []
      const assetId =
        str(src?.assetId) ??
        gname
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '')
      // Members: ticked instances (dependencies) or ones already mapped / in the target.
      const deps: string[] = []
      const fixed = new Map<string, string>()
      const missing: string[] = []
      const notRun: string[] = []
      for (const [i, gi] of g.gis.entries()) {
        const env = envs[i]
        const members = Array.isArray(gi.raw.apiInstances) ? (gi.raw.apiInstances as Json[]) : []
        for (const m of members) {
          const aid = idOf(m.id) ?? ''
          const mkey = `inst:${g.o}/${gi.e}/${aid}`
          const planned = next.get(mkey)
          if (planned && (planned.item.action === 'create' || planned.item.action === 'skip')) {
            if (planned.item.action === 'create') deps.push(mkey)
            continue
          }
          if (planned) {
            notRun.push(`${str(m.assetId) ?? aid} (${planned.item.action === 'blocked' ? 'Blocked' : 'Manual'})`)
            continue
          }
          const mapped = instMap.get(aid)
          const matched = synced.get(`${g.o}/${gi.e}/${aid}`)
          if (mapped && mapped.env === `${env.t}/${env.te}`) fixed.set(mkey, mapped.targetId)
          else if (matched) fixed.set(mkey, matched)
          else missing.push(str(m.assetId) ?? aid)
        }
      }
      if (missing.length || notRun.length) {
        const reason = [
          notRun.length ? `Member API(s) ticked but not created by this plan: ${notRun.join(', ')}` : '',
          missing.length ? `Member API(s) not ticked and not in the target: ${missing.join(', ')}` : ''
        ]
          .filter(Boolean)
          .join('. ')
        add({ ...item, action: 'blocked', reason, dependsOn: deps })
        continue
      }
      for (const [k, v] of fixed) targetIds.set(k, v)
      const giKey = (e: string, raw: Json): string => `gi:${g.o}/${e}/${idOf(raw.id)}`
      // D10: a group instance is DRAFT (not in Exchange) until it is published;
      // every DRAFT target instance is published with the source version's asset version.
      const isDraft = async (env: Env, tgi: Json): Promise<boolean> => {
        const d = obj(await authedGet('target', `${am(t, env.te!)}/groupInstances/${ENC(idOf(tgi.id) ?? '')}`))
        return (str(d.status) ?? '').toUpperCase() === 'DRAFT' || !str(d.assetId)
      }
      const publishGroupInstance = async (env: Env, tgi: Json, raw: Json, rows: ApimManualRow[]): Promise<boolean> => {
        if (!(await isDraft(env, tgi))) return false
        const vname = str(raw.groupVersionName) ?? 'v1'
        const version = str(srcVersions.find((v) => str(v.name) === vname)?.assetVersion) ?? '1.0.0'
        try {
          await authedPost('target', `${xam(t, env.te!)}/groupInstances/${ENC(idOf(tgi.id) ?? '')}/publish`, { name: gname, version }, { logBody: false })
          return true
        } catch (err) {
          rows.push(row(`API group ${gname}`, env.where, 'D5', `Exchange publish failed: ${message(err)}`, 'Publish the group to Exchange by hand'))
          return false
        }
      }
      const drafts: { env: Env; tgi: Json; raw: Json }[] = []
      const existing = (await list('target', `${am(t)}/groups`, 'groups')).find((x) => sameName(str(x.name), gname))
      if (existing) {
        targetIds.set(key, idOf(existing.id) ?? 'exists')
        for (const [i, gi] of g.gis.entries()) {
          const env = envs[i]
          const tgi = (await list('target', `${am(t, env.te!)}/groupInstances`, 'instances')).find(
            (x) => (idOf(x.groupId) === idOf(existing.id) || sameName(str(x.groupName), gname)) && (str(x.groupInstanceLabel) ?? '') === (str(gi.raw.groupInstanceLabel) ?? '')
          )
          if (tgi) {
            targetIds.set(giKey(gi.e, gi.raw), idOf(tgi.id)!)
            if (await isDraft(env, tgi)) drafts.push({ env, tgi, raw: gi.raw })
          } else manual.push(row(`API group ${gname}`, env.where, 'other', 'Group exists in the target without this environment instance', 'Add the instance to the group by hand'))
        }
        if (drafts.length === 0) add({ ...item, action: 'skip', reason: 'Already in the target' })
        else {
          // Contracts on a group instance need it published (400 "This Group Instance is not published").
          add({ ...item, action: 'create', reason: 'In the target, not published to Exchange: publish it' }, async () => {
            const rows: ApimManualRow[] = []
            let n = 0
            for (const d of drafts) if (await publishGroupInstance(d.env, d.tgi, d.raw, rows)) n++
            return done(n > 0 ? 'created' : 'skipped', `API group ${idOf(existing.id) ?? ''}: ${n} instance(s) published to Exchange`, rows)
          })
        }
      } else {
        add({ ...item, action: 'create', dependsOn: deps }, async () => {
          const again = (await listAll(`${am(t)}/groups`, 'groups', {}, 'target')).find((x) => sameName(str(x.name), gname))
          let groupTargetId = idOf(again?.id)
          let status: ApimExecuteResult['status'] = 'skipped'
          if (!groupTargetId) {
            const versions = new Map<string, Json[]>()
            for (const [i, gi] of g.gis.entries()) {
              const env = envs[i]
              const members = (Array.isArray(gi.raw.apiInstances) ? (gi.raw.apiInstances as Json[]) : []).map((m) =>
                numeric(targetIds.get(`inst:${g.o}/${gi.e}/${idOf(m.id)}`) ?? '')
              )
              const vname = str(gi.raw.groupVersionName) ?? 'v1'
              versions.set(vname, [
                ...(versions.get(vname) ?? []),
                { environmentId: env.te, groupInstanceLabel: str(gi.raw.groupInstanceLabel) ?? null, apiInstances: members }
              ])
            }
            const created = obj(
              await authedPost('target', `${am(t)}/groups`, {
                name: gname,
                versions: [...versions].map(([name, instances]) => ({ name, instances }))
              }, { logBody: false })
            )
            groupTargetId = idOf(created.id)
            if (!groupTargetId) throw new Error('target: API Manager did not return the new group id')
            status = 'created'
          }
          targetIds.set(key, groupTargetId)
          const rows: ApimManualRow[] = []
          let published = false
          for (const [i, gi] of g.gis.entries()) {
            const env = envs[i]
            const tgi = (await listAll(`${am(t, env.te!)}/groupInstances`, 'instances', {}, 'target')).find(
              (x) => (idOf(x.groupId) === groupTargetId || sameName(str(x.groupName), gname)) && (str(x.groupInstanceLabel) ?? '') === (str(gi.raw.groupInstanceLabel) ?? '')
            )
            const tgiId = idOf(tgi?.id)
            if (!tgiId) {
              rows.push(row(`API group ${gname}`, env.where, 'other', 'Target group instance not found after create', 'Check the group in API Manager'))
              continue
            }
            targetIds.set(giKey(gi.e, gi.raw), tgiId)
            if (await publishGroupInstance(env, tgi!, gi.raw, rows)) published = true
          }
          return done(status, `API group ${groupTargetId}${published ? ', published to Exchange' : ''}`, rows)
        })
      }

      // Group tiers + contracts per group instance
      for (const [i, gi] of g.gis.entries()) {
        const env = envs[i]
        const sgi = idOf(gi.raw.id)!
        const gik = giKey(gi.e, gi.raw)
        const sbase = `${am(g.o, gi.e)}/groupInstances/${ENC(sgi)}`
        const [tiers, contracts] = await Promise.all([list('source', `${sbase}/tiers`, 'tiers'), list('source', `${sbase}/contracts`, 'contracts')])
        const tgiExisting = targetIds.get(gik)
        const targetTiers = tgiExisting ? await list('target', `${am(t, env.te!)}/groupInstances/${ENC(tgiExisting)}/tiers`, 'tiers') : []
        const tierKeys = new Map<string, string>()
        for (const tier of tiers) {
          const tid = idOf(tier.id) ?? ''
          const tkey = `gtier:${g.o}/${gi.e}/${sgi}/${tid}`
          tierKeys.set(tid, tkey)
          const tname = str(tier.name) ?? '(unnamed tier)'
          const titem = { key: tkey, kind: 'group_tier' as const, label: `${tname} tier on group ${gname}`, where: env.where, targetOrgName: env.tName, dependsOn: [key] }
          const hit = targetTiers.find((x) => sameName(str(x.name), tname))
          if (hit) {
            targetIds.set(tkey, idOf(hit.id) ?? 'exists')
            add({ ...titem, action: 'skip', reason: 'Already in the target' })
            continue
          }
          add({ ...titem, action: 'create' }, async () => {
            const tgi = targetIds.get(gik)
            if (!tgi) throw new Error(`Target instance of group ${gname} in ${env.where} not found`)
            const path = `${am(t, env.te!)}/groupInstances/${ENC(tgi)}/tiers`
            const again = (await listAll(path, 'tiers', {}, 'target')).find((x) => sameName(str(x.name), tname))
            if (again) {
              targetIds.set(tkey, idOf(again.id) ?? 'exists')
              return done('skipped', 'Already in the target')
            }
            const lim = (v: unknown): Json[] =>
              (Array.isArray(v) ? (v as Json[]) : []).map((l) => ({
                visible: l.visible !== false,
                maximumRequests: Number(l.maximumRequests) || 0,
                timePeriodInMilliseconds: Number(l.timePeriodInMilliseconds) || 0
              }))
            const body: Json = {
              status: str(tier.status) ?? 'ACTIVE',
              autoApprove: tier.autoApprove === true,
              name: tname,
              description: str(tier.description) ?? '',
              defaultLimits: lim(tier.defaultLimits ?? tier.limits)
            }
            const created = obj(await authedPost('target', path, body, { logBody: false }))
            const newId = idOf(created.id)
            targetIds.set(tkey, newId ?? 'created')
            const rows: ApimManualRow[] = []
            const byApi = Array.isArray(tier.limitsByApi) ? (tier.limitsByApi as Json[]) : []
            if (byApi.length && newId) {
              const mapped: Json[] = []
              for (const b of byApi) {
                const tapi = targetIds.get(`inst:${g.o}/${gi.e}/${idOf(b.apiId)}`)
                if (tapi) mapped.push({ apiId: numeric(tapi), limits: lim(b.limits) })
                else rows.push(row(`Tier ${tname} on group ${gname}`, env.where, 'other', `Per-API limit for API ${idOf(b.apiId)} not copied`, 'Set it by hand'))
              }
              if (mapped.length) {
                try {
                  await authedPut('target', `${path}/${ENC(newId)}`, { ...created, ...body, limitsByApi: mapped }, { logBody: false })
                } catch (err) {
                  rows.push(row(`Tier ${tname} on group ${gname}`, env.where, 'other', `Per-API limits not set: ${message(err)}`, 'Set them by hand'))
                }
              }
            }
            return done('created', `Group tier ${newId ?? ''}`, rows)
          })
        }
        const vname = str(gi.raw.groupVersionName) ?? 'v1'
        contractJobs.push(() =>
          planContracts({
            env,
            kind: 'group',
            parentSourceId: sgi,
            parentKey: key,
            parentIdKey: gik,
            parentName: `group ${gname}`,
            tierKeys,
            contracts,
            existingParent: tgiExisting,
            asset: {
              groupId: t,
              assetId,
              version: str(srcVersions.find((v) => str(v.name) === vname)?.assetVersion) ?? '1.0.0',
              versionGroup: vname,
              name: gname
            }
          })
        )
      }
    } catch (err) {
      add({ ...item, action: 'blocked', reason: message(err) })
    }
  }

  // ---- 4. Client apps ------------------------------------------------------------
  const selectedApps = new Map<string, ApimClientApp>()
  const targetApps = new Map<string, { id: string; clientId?: string }>()
  if (sel.clientAppIds.length || contractJobs.length) {
    try {
      for (const a of await list('target', `/apiplatform/repository/v2/organizations/${ENC(tRoot)}/applications`, 'applications', {
        targetAdminSite: true,
        filter: 'all'
      })) {
        const id = idOf(a.id)
        if (id && str(a.name)) targetApps.set(str(a.name)!.toLowerCase(), { id, clientId: str(a.clientId) })
      }
    } catch (err) {
      logError(`API Manager: target client apps unreadable — ${message(err)}`, 'target')
    }
  }
  if (sel.clientAppIds.length) {
    const wanted = new Set(sel.clientAppIds)
    for (const a of await listApimClientApps()) if (wanted.has(a.id)) selectedApps.set(a.id, a)
  }
  for (const a of selectedApps.values()) {
    const key = `app:${a.id}`
    const where = 'Root organization'
    const item = { key, kind: 'client_app' as const, label: `Client app ${a.name}`, where }
    const hit = targetApps.get(a.name.toLowerCase())
    // D2 and D7: for an app already in the target, only if the wave never had them (Q3).
    const once = hit ? { onlyIfNew: true } : {}
    if (a.providerName && !/anypoint/i.test(a.providerName)) {
      manual.push({ ...row(`Client app ${a.name}`, where, 'D2', `Source client provider: ${a.providerName}`, 'Created on the default (Anypoint) provider — move it if needed'), ...once })
    }
    const owners = a.owners.map((o) => o.email ?? o.username).filter(Boolean)
    if (owners.length) manual.push({ ...row(`Client app ${a.name}`, where, 'D7', `Source owner(s): ${owners.join(', ')}`, 'Add these owners in the target'), ...once })
    if (hit) {
      targetIds.set(key, hit.id)
      manual.push(row(`Client app ${a.name}`, where, 'D1', `client_id ${a.clientId ?? '?'} → ${hit.clientId ?? '?'}`, 'Give the consumer the new client_id / secret'))
      add({ ...item, action: 'skip', reason: 'Already in the target' })
      continue
    }
    add({ ...item, action: 'create' }, async () => {
      const again = (
        await listAll(`/apiplatform/repository/v2/organizations/${ENC(tRoot)}/applications`, 'applications', {
          targetAdminSite: true,
          filter: 'all',
          literalMatch: true,
          query: a.name
        }, 'target')
      ).find((x) => sameName(str(x.name), a.name))
      if (again && idOf(again.id)) {
        targetIds.set(key, idOf(again.id)!)
        return done('skipped', 'Already in the target', [
          row(`Client app ${a.name}`, where, 'D1', `client_id ${a.clientId ?? '?'} → ${str(again.clientId) ?? '?'}`, 'Give the consumer the new client_id / secret')
        ])
      }
      // The response carries clientSecret: only id and clientId are read from it.
      const created = obj(
        await authedPost(
          'target',
          `/exchange/api/v1/organizations/${ENC(tRoot)}/applications`,
          {
            name: a.name,
            description: a.description ?? '',
            redirectUri: a.redirectUris,
            grantTypes: a.grantTypes,
            apiEndpoints: false,
            ...(a.url ? { url: a.url } : {})
          },
          { logBody: false }
        )
      )
      const id = idOf(created.id)
      if (!id) throw new Error('target: Exchange did not return the new application id')
      targetIds.set(key, id)
      return done('created', `Client app ${id}`, [
        row(`Client app ${a.name}`, where, 'D1', `client_id ${a.clientId ?? '?'} → ${str(created.clientId) ?? '?'}`, 'Give the consumer the new client_id / secret')
      ])
    })
  }

  // ---- 5. Contracts ----------------------------------------------------------------
  interface ContractPlan {
    env: Env
    kind: 'api' | 'group'
    parentSourceId: string
    // Item that must succeed first, and the targetIds key holding the target parent id.
    parentKey: string
    parentIdKey: string
    parentName: string
    tierKeys: Map<string, string>
    contracts: Json[]
    existingParent?: string
    asset: { groupId: string; assetId: string; version: string; versionGroup: string; name: string }
  }
  async function planContracts(c: ContractPlan): Promise<void> {
    const { env } = c
    const t = env.t!
    const te = env.te!
    const contractsPath = (parent: string): string =>
      c.kind === 'api' ? `${xam(t, te)}/apis/${ENC(parent)}/contracts` : `${am(t, te)}/groupInstances/${ENC(parent)}/contracts`
    const targetContracts = c.existingParent ? await list('target', contractsPath(c.existingParent), 'contracts') : []
    for (const raw of c.contracts) {
      const ci = contractOf(raw)
      const key = `ctr:${env.o}/${env.e}/${c.kind}/${c.parentSourceId}/${ci.id}`
      const appName = ci.applicationName ?? `app ${ci.applicationId}`
      const label = `${appName} → ${c.parentName}${ci.tierName ? ` (${ci.tierName})` : ''}`
      const item = { key, kind: 'contract' as const, label, where: env.where, targetOrgName: env.tName }
      const status = ci.status.toUpperCase()
      if (status === 'REJECTED') {
        manual.push(row(`Contract ${label}`, env.where, 'other', 'Rejected in the source', 'Not migrated — request access again if needed'))
        add({ ...item, action: 'manual', reason: 'Rejected in the source' })
        continue
      }
      const appKey = `app:${ci.applicationId}`
      const selectedApp = next.get(appKey)
      const fallbackApp = targetApps.get(appName.toLowerCase())
      if (!selectedApp && !fallbackApp) {
        add({ ...item, action: 'skip', reason: `Client app "${appName}" not ticked and not in the target` })
        continue
      }
      const deps = [c.parentKey]
      if (selectedApp?.item.action === 'create') deps.push(appKey)
      const tierKey = ci.tierId ? c.tierKeys.get(ci.tierId) : undefined
      if (tierKey && next.get(tierKey)?.item.action === 'create') deps.push(tierKey)
      if (tierKey && next.get(tierKey)?.item.action === 'blocked') {
        add({ ...item, action: 'blocked', reason: 'Its tier is blocked', dependsOn: deps })
        continue
      }
      const appTargetId = (): string | undefined => targetIds.get(appKey) ?? fallbackApp?.id
      const known = appTargetId()
      if (known && targetContracts.some((x) => contractOf(x).applicationId === known)) {
        targetIds.set(key, 'exists')
        add({ ...item, action: 'skip', reason: 'Already in the target' })
        continue
      }
      add({ ...item, action: 'create', reason: status, dependsOn: deps }, async () => {
        const tapp = appTargetId()
        const parent = targetIds.get(c.parentIdKey)
        if (!tapp || !parent) throw new Error('Client app or target instance id missing')
        const ttier = tierKey ? targetIds.get(tierKey) : undefined
        const rows: ApimManualRow[] = []
        const path = contractsPath(parent)
        let contract = (await listAll(path, 'contracts', {}, 'target')).map(contractOf).find((x) => x.applicationId === tapp)
        let result: ApimExecuteResult['status'] = 'skipped'
        if (!contract) {
          const body: Json =
            c.kind === 'api'
              ? { apiId: String(parent), environmentId: te, instanceType: 'api' }
              : { instanceType: 'api-group', apiGroupInstanceId: numeric(parent) }
          // Response carries clientSecret: only id and status are read.
          const created = obj(
            await authedPost(
              'target',
              `/exchange/api/v2/organizations/${ENC(tRoot)}/applications/${ENC(tapp)}/contracts`,
              {
                ...body,
                ...(ttier && /^\d+$/.test(ttier) ? { requestedTierId: Number(ttier) } : {}),
                acceptedTerms: true,
                organizationId: t,
                groupId: c.asset.groupId,
                assetId: c.asset.assetId,
                version: c.asset.version,
                versionGroup: c.asset.versionGroup
              },
              { logBody: false }
            )
          )
          contract = { id: idOf(created.id) ?? '', applicationId: tapp, status: str(created.status) ?? 'PENDING' }
          result = 'created'
        }
        const action = (verb: 'approve' | 'revoke'): Promise<unknown> =>
          authedPost(
            'target',
            c.kind === 'api'
              ? `${xam(t, te)}/apis/${ENC(parent)}/contracts/${ENC(contract!.id)}/${verb}`
              : `${xam(t, te)}/groupInstances/${ENC(parent)}/contracts/${ENC(contract!.id)}/${verb}`,
            {},
            { logBody: false }
          )
        let state = contract.status.toUpperCase()
        try {
          if ((status === 'APPROVED' || status === 'REVOKED') && state === 'PENDING') {
            await action('approve')
            state = 'APPROVED'
          }
          if (status === 'REVOKED' && state === 'APPROVED') {
            await action('revoke')
            state = 'REVOKED'
          }
        } catch (err) {
          rows.push(row(`Contract ${label}`, env.where, 'other', `Could not set state ${status}: ${message(err)}`, `Set it to ${status} by hand`))
        }
        if (status === 'PENDING' && state === 'APPROVED') {
          rows.push(row(`Contract ${label}`, env.where, 'other', 'Pending in the source, auto-approved in the target', 'Revoke it by hand if it must wait'))
        }
        targetIds.set(key, contract.id || 'created')
        return done(result, `Contract ${contract.id} — ${state}`, rows)
      })
    }
  }
  for (const job of contractJobs) {
    try {
      await job()
    } catch (err) {
      logError(`API Manager: contract plan failed — ${message(err)}`, 'target')
      manual.push(row('Contracts', '—', 'other', `Could not plan some contracts: ${message(err)}`, 'Run Plan again'))
    }
  }

  current = next
  const items = [...next.values()].map((x) => x.item)
  const count = (a: ApimPlanItem['action']): number => items.filter((i) => i.action === a).length
  logInfo(
    `API Manager plan: ${items.length} item(s) — ${count('create')} to create, ${count('skip')} skip, ` +
      `${count('blocked')} blocked, ${count('manual')} manual; ${manual.length} follow-up row(s) (source ${sRoot})`,
    'target'
  )
  return { items, manual, unmapped: [...unmapped], proxyEnvs: [...proxyEnvs.values()] }
}

// ---- Execute -------------------------------------------------------------------

// The step's target id from the last Plan or Execute, not the 'exists'/'created' placeholders (F55).
export function apimTargetId(key: string): string | undefined {
  const id = targetIds.get(key)
  return id && id !== 'exists' && id !== 'created' ? id : undefined
}

export async function executeApimItem(args: { key: string }): Promise<ApimExecuteResult> {
  const it = current.get(String(args?.key))
  if (!it) throw new Error('Unknown API Manager plan item — run Plan again')
  const { item } = it
  if (item.action === 'skip') return done('skipped', item.reason ?? 'Already in the target')
  if (item.action === 'manual') return done('manual', item.reason ?? 'Manual follow-up')
  if (item.action === 'blocked' || !it.run) throw new Error(`Blocked — ${item.reason ?? 'see Plan'}`)
  const missing = item.dependsOn.filter((d) => !targetIds.has(d))
  if (missing.length) {
    throw new Error(`Not attempted — ${missing.map((d) => current.get(d)?.item.label ?? d).join(', ')} did not complete`)
  }
  try {
    return await it.run()
  } catch (err) {
    logError(`API Manager: ${item.label} — ${message(err)}`, 'target')
    throw err
  }
}
