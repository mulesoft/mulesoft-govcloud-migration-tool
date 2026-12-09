/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import type { ChangeKind, SecretToPopulate, TransformChange, TransformReport } from '../../shared/transformTypes'

// Configuration transformation engine, CloudHub 1.0 -> CloudHub 2.0. Pure: text in, text and
// a change list out. It never reads a credential value into the report: a password becomes a
// property reference and is shown as "[redacted]"; the customer fills the referenced property.

// CloudHub 1.0 worker types and their vCores.
const WORKER_VCORES: Record<string, number> = {
  micro: 0.1,
  small: 0.2,
  medium: 1,
  large: 2,
  xlarge: 4,
  '2xlarge': 8,
  '4xlarge': 16
}
// The replica sizes the Mule Maven plugin accepts for CloudHub 2.0 (vCores).
const CH2_VCORES = [0.1, 0.2, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4]
const CH2_MAX_VCORES = 4

const SECRETISH = /(secret|password|passphrase|private.?key|pre.?shared|psk|token|credential|api.?key)/i

export interface TransformOptions {
  // Private Space the app deploys to (the network plan's space for the app's VPC).
  spaceName?: string
  // Fallback when the app's region has no space: region -> target name.
  targetByRegion?: Record<string, string>
  // Public URL the ingress serves (from the DLB mapping or Runtime Manager).
  publicUrl?: string
  // The Connected App's client id and the property names that carry its credentials.
  connectedAppClientId?: string
  clientIdProperty?: string
  clientSecretProperty?: string
}

export interface Ch1Sizing {
  workers: number
  workerType: string
}

export interface Sized {
  replicas: number
  replicaSize: number
  changes: Array<Pick<TransformChange, 'field' | 'oldValue' | 'newValue' | 'rule' | 'kind' | 'note'>>
}

// workers / workerType -> replicas / replicaSize (vCores). A size above 4 vCores has no single
// CloudHub 2.0 replica, so it is spread over more replicas of 4 vCores; that is flagged for review.
export function sizeToReplicas(s: Ch1Sizing): Sized | { error: string } {
  const key = s.workerType.trim().toLowerCase()
  const asNumber = Number(key)
  const vCores = WORKER_VCORES[key] ?? (Number.isFinite(asNumber) && asNumber > 0 ? asNumber : undefined)
  if (vCores === undefined) return { error: `Unknown worker type "${s.workerType}"` }
  const changes: Sized['changes'] = []
  let replicas = s.workers
  let size = vCores
  if (vCores > CH2_MAX_VCORES) {
    size = CH2_MAX_VCORES
    replicas = s.workers * Math.ceil(vCores / CH2_MAX_VCORES)
    changes.push({
      field: 'workers / workerType',
      oldValue: `${s.workers} × ${s.workerType} (${vCores} vCores)`,
      newValue: `${replicas} × ${size} vCores`,
      rule: 'workers/workerType → replicas/replicaSize',
      kind: 'review',
      note: `A CloudHub 2.0 replica is at most ${CH2_MAX_VCORES} vCores, so the same total vCores are spread over more replicas. Confirm memory per instance and any clustering assumptions.`
    })
  } else if (!CH2_VCORES.includes(vCores)) {
    const next = CH2_VCORES.find((v) => v >= vCores) ?? CH2_MAX_VCORES
    size = next
    changes.push({
      field: 'workerType',
      oldValue: `${s.workerType} (${vCores} vCores)`,
      newValue: `${next} vCores`,
      rule: 'workers/workerType → replicas/replicaSize',
      kind: 'review',
      note: `${vCores} vCores is not a CloudHub 2.0 replica size; rounded up to ${next}.`
    })
  } else {
    changes.push({ field: 'workerType', oldValue: `${s.workerType} (${vCores} vCores)`, newValue: `${size} vCores (replicaSize)`, rule: 'workers/workerType → replicas/replicaSize', kind: 'auto' })
    changes.push({ field: 'workers', oldValue: String(s.workers), newValue: `${replicas} (replicas)`, rule: 'workers/workerType → replicas/replicaSize', kind: 'auto' })
  }
  return { replicas, replicaSize: size, changes }
}

// region -> the Private Space (or other target) name.
export function targetFor(region: string | null, opts: TransformOptions): { target: string; change: Omit<TransformChange, 'app' | 'location'> } {
  const mapped = opts.spaceName ?? (region ? opts.targetByRegion?.[region] : undefined)
  if (mapped) {
    return { target: mapped, change: { field: 'region', oldValue: region, newValue: mapped, rule: 'region → Private Space target name', kind: opts.spaceName ? 'auto' : 'review', note: opts.spaceName ? undefined : 'Taken from the region mapping, not from a created Private Space.' } }
  }
  return {
    target: '<private-space-name>',
    change: { field: 'region', oldValue: region, newValue: '<private-space-name>', rule: 'region → Private Space target name', kind: 'manual', note: 'No Private Space is mapped to this region or VPC. Create one (network plan) and set the target.' }
  }
}

const tag = (block: string, name: string): string | null => {
  const m = block.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`))
  return m ? m[1].trim() : null
}
const mask = (v: string): string => (v.length <= 2 ? '***' : `${v.slice(0, 2)}***`)

// pom.xml: <cloudHubDeployment> -> <cloudhub2Deployment>, preserving everything else.
export function transformPom(app: string, pom: string, opts: TransformOptions = {}): { pom: string; changes: TransformChange[]; secrets: SecretToPopulate[] } {
  const location = 'pom.xml › cloudHubDeployment'
  const changes: TransformChange[] = []
  const secrets: SecretToPopulate[] = []
  const add = (c: Omit<TransformChange, 'app' | 'location'>): void => void changes.push({ app, location, ...c })

  const m = pom.match(/([ \t]*)<cloudHubDeployment>([\s\S]*?)<\/cloudHubDeployment>/)
  if (!m || m.index === undefined) {
    add({ field: 'cloudHubDeployment', oldValue: null, newValue: null, rule: 'cloudHubDeployment → cloudhub2Deployment', kind: 'manual', note: 'No <cloudHubDeployment> block found in this pom.xml.' })
    return { pom, changes, secrets }
  }
  const indent = m[1]
  const inner = m[2]
  const u = indent + '  '
  const lines: string[] = []
  const line = (name: string, value: string): void => void lines.push(`${u}<${name}>${value}</${name}>`)

  add({ field: 'element', oldValue: '<cloudHubDeployment>', newValue: '<cloudhub2Deployment>', rule: 'cloudHubDeployment → cloudhub2Deployment', kind: 'auto' })
  const uri = tag(inner, 'uri')
  if (uri) line('uri', uri)
  line('provider', 'MC')
  add({ field: 'provider', oldValue: null, newValue: 'MC', rule: 'cloudHubDeployment → cloudhub2Deployment', kind: 'auto', note: 'CloudHub 2.0 deployments require provider MC.' })
  const env = tag(inner, 'environment')
  if (env) line('environment', env)

  const region = tag(inner, 'region')
  const t = targetFor(region, opts)
  line('target', t.target)
  add(t.change)

  const mule = tag(inner, 'muleVersion')
  if (mule) line('muleVersion', mule)

  // Credentials: Basic Auth (username / password) -> Connected App (client_credentials).
  const username = tag(inner, 'username')
  const password = tag(inner, 'password')
  const clientIdRef = opts.connectedAppClientId ?? `\${${opts.clientIdProperty ?? 'ch2.connectedApp.clientId'}}`
  const secretRef = `\${${opts.clientSecretProperty ?? 'ch2.connectedApp.clientSecret'}}`
  if (username || password) {
    line('connectedAppClientId', clientIdRef)
    line('connectedAppClientSecret', secretRef)
    line('connectedAppGrantType', 'client_credentials')
    if (username) add({ field: 'username', oldValue: mask(username), newValue: `connectedAppClientId = ${opts.connectedAppClientId ? mask(opts.connectedAppClientId) : clientIdRef}`, rule: 'Basic Auth → Connected App (OAuth 2.0 client_credentials)', kind: opts.connectedAppClientId ? 'auto' : 'review', note: 'Create the Connected App with the Deploy scopes and use its client id.' })
    if (password) add({ field: 'password', oldValue: '[redacted]', newValue: `connectedAppClientSecret = ${secretRef}`, rule: 'Basic Auth → Connected App (OAuth 2.0 client_credentials)', kind: 'review', note: 'The secret is not copied: supply it as a build property or Maven server entry.' })
    secrets.push({ app, name: opts.clientSecretProperty ?? 'ch2.connectedApp.clientSecret', where: 'Maven build property or settings.xml server (Connected App client secret)' })
  }
  const server = tag(inner, 'server')
  if (server) {
    line('server', server)
    add({ field: 'server', oldValue: server, newValue: server, rule: 'Basic Auth → Connected App (OAuth 2.0 client_credentials)', kind: 'review', note: 'The settings.xml server entry holds the old username/password: change it to the Connected App client id and secret.' })
  }
  const authToken = tag(inner, 'authToken')
  if (authToken) {
    line('authToken', authToken)
    add({ field: 'authToken', oldValue: '[redacted]', newValue: '[unchanged]', rule: 'Token → Connected App', kind: 'review', note: 'Kept as is; prefer a Connected App with client_credentials.' })
  }

  const name = tag(inner, 'applicationName')
  if (name) line('applicationName', name)

  // Sizing.
  const workers = Number(tag(inner, 'workers') ?? '1')
  const workerType = tag(inner, 'workerType') ?? 'Micro'
  const sized = sizeToReplicas({ workers: Number.isFinite(workers) && workers > 0 ? workers : 1, workerType })
  if ('error' in sized) {
    add({ field: 'workers / workerType', oldValue: `${workers} × ${workerType}`, newValue: null, rule: 'workers/workerType → replicas/replicaSize', kind: 'manual', note: sized.error })
  } else {
    line('replicas', String(sized.replicas))
    line('vCores', String(sized.replicaSize))
    for (const c of sized.changes) add(c)
  }

  // Properties are carried over, except a secret-looking one, whose value becomes a ${name}
  // reference so no plaintext secret is written to the new pom. Only names are reported.
  const rawProps = inner.match(/<properties>([\s\S]*?)<\/properties>/)
  if (rawProps) {
    const keys: string[] = []
    const secretKeys: string[] = []
    const body = rawProps[1].replace(/<([\w.-]+)>([\s\S]*?)<\/\1>/g, (whole, k: string) => {
      keys.push(k)
      if (!SECRETISH.test(k)) return whole
      secretKeys.push(k)
      return `<${k}>\${${k}}</${k}>`
    })
    lines.push(`${u}<properties>${body}</properties>`)
    add({ field: 'properties', oldValue: `${keys.length} propert${keys.length === 1 ? 'y' : 'ies'}`, newValue: `${keys.length} (carried over)`, rule: 'Properties carried over', kind: 'auto', note: keys.length ? `Names: ${keys.join(', ')}. Values are not shown.` : undefined })
    for (const k of secretKeys) {
      add({ field: `properties.${k}`, oldValue: '[redacted]', newValue: `\${${k}}`, rule: 'Secret property replaced by a reference', kind: 'review', note: 'The value is not copied: populate it in the target (Secrets Manager or a build property).' })
      secrets.push({ app, name: k, where: 'Secrets Manager (target); the value is not transferred' })
    }
  }

  // Ingress: the public URL must match Runtime Manager or the ingress config is lost.
  const publicUrl = opts.publicUrl ?? tag(inner, 'domain')
  if (publicUrl) {
    const url = /^https?:\/\//.test(publicUrl) ? publicUrl : `https://${publicUrl}`
    lines.push(`${u}<deploymentSettings>`, `${u}  <http>`, `${u}    <inbound>`, `${u}      <publicUrl>${url}</publicUrl>`, `${u}      <forwardSslSession>true</forwardSslSession>`, `${u}      <lastMileSecurity>true</lastMileSecurity>`, `${u}    </inbound>`, `${u}  </http>`, `${u}</deploymentSettings>`)
    add({ field: opts.publicUrl ? 'DLB mapping' : 'domain', oldValue: publicUrl, newValue: `deploymentSettings.http.inbound.publicUrl = ${url}`, rule: 'VPC + DLB → Private Space + Ingress', kind: 'review', note: 'Must equal the public URL in Runtime Manager, or the ingress configuration is lost. Do not use the CloudHub default domain.' })
  }

  // CloudHub 1.0 settings that do not exist in CloudHub 2.0.
  for (const gone of ['persistentQueues', 'persistentQueuesEncrypted', 'objectStoreV2', 'monitoringEnabled', 'staticIPsEnabled', 'multitenanted', 'region']) {
    const v = tag(inner, gone)
    if (v === null || gone === 'region') continue
    add({ field: gone, oldValue: v, newValue: null, rule: 'Setting removed', kind: 'manual', note: `${gone} has no <cloudhub2Deployment> element; check the equivalent in Runtime Manager.` })
  }

  const block = `${indent}<cloudhub2Deployment>\n${lines.join('\n')}\n${indent}</cloudhub2Deployment>`
  const out = pom.slice(0, m.index) + block + pom.slice(m.index + m[0].length)

  const version = out.match(/<artifactId>mule-maven-plugin<\/artifactId>\s*<version>([^<]+)<\/version>/)?.[1]
  if (version) {
    const [maj, min] = version.split('.').map((x) => parseInt(x, 10))
    if (maj < 3 || (maj === 3 && min < 7)) {
      changes.push({ app, location: 'pom.xml › mule-maven-plugin', field: 'version', oldValue: version, newValue: version, rule: 'Plugin version', kind: 'review', note: 'The CloudHub 2.0 example in the documentation uses 3.7.1; upgrade the plugin if the deploy fails.' })
    }
  }
  return { pom: out, changes, secrets }
}

export function buildReport(parts: Array<{ changes: TransformChange[]; secrets: SecretToPopulate[] }>, now = new Date()): TransformReport {
  return { generatedAt: now.toISOString(), changes: parts.flatMap((p) => p.changes), secrets: parts.flatMap((p) => p.secrets) }
}

const cell = (v: string | null | undefined): string => (v == null ? '—' : v.replace(/\|/g, '\\|').replace(/\n/g, ' '))
const KIND: Record<ChangeKind, string> = { auto: 'Automatic', review: 'Review', manual: 'Manual' }

export function renderReportMarkdown(r: TransformReport): string {
  const count = (k: ChangeKind): number => r.changes.filter((c) => c.kind === k).length
  const out = ['# Configuration transformation report', '', `Generated ${r.generatedAt} · ${r.changes.length} change(s): ${count('auto')} automatic, ${count('review')} to review, ${count('manual')} manual`, '']
  out.push('| App | Location | Field | Old value | New value | Rule | Status | Note |', '| --- | --- | --- | --- | --- | --- | --- | --- |')
  for (const c of r.changes) out.push(`| ${[c.app, c.location, c.field, c.oldValue, c.newValue, c.rule, KIND[c.kind], c.note].map(cell).join(' | ')} |`)
  out.push('', '## Secrets the customer must populate', '', 'Names only. The tool does not read or transfer these values.', '')
  out.push(r.secrets.length ? ['| App | Name | Where |', '| --- | --- | --- |', ...r.secrets.map((s) => `| ${[s.app, s.name, s.where].map(cell).join(' | ')} |`)].join('\n') : '_None._', '')
  return out.join('\n')
}
