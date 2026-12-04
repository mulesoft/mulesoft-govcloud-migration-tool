/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import AdmZip from 'adm-zip'

export interface DependencyInfo {
  groupId: string
  artifactId: string
  version: string
  classifier?: string
  kind: 'connector' | 'library'
  // groupId is an Exchange org id (UUID) — the asset is private to that org
  // and must be republished under the target org before it can resolve there.
  orgScoped: boolean
}

export type PrerequisiteSeverity = 'required' | 'review' | 'info'

export interface Prerequisite {
  kind: string
  name: string
  severity: PrerequisiteSeverity
  action: string
}

export interface JarAnalysis {
  mule: {
    name?: string
    minMuleVersion?: string
    requiredProduct?: string
    secureProperties: string[]
  }
  pom: { groupId?: string; artifactId?: string; version?: string; packaging?: string }
  dependencies: DependencyInfo[]
  usage: {
    flows: number
    namespaces: string[]
    mqDestinations: string[]
    vmQueues: string[]
    usesObjectStore: boolean
    httpRequestHosts: string[]
    autodiscoveryApiIds: string[]
    securePropertiesFiles: string[]
    tlsStores: string[]
    placeholders: string[]
  }
  propertyFiles: string[]
  prerequisites: Prerequisite[]
  warnings: string[]
}

const MAX_TEXT_ENTRY_BYTES = 5 * 1024 * 1024
const MAX_CONFIG_FILES = 500
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function readText(entry: AdmZip.IZipEntry, warnings: string[]): string | undefined {
  if (entry.header.size > MAX_TEXT_ENTRY_BYTES) {
    warnings.push(`Skipped ${entry.entryName}: larger than ${MAX_TEXT_ENTRY_BYTES / 1024 / 1024} MB`)
    return undefined
  }
  return entry.getData().toString('utf-8')
}

function tag(xml: string, name: string): string | undefined {
  return xml.match(new RegExp(`<${name}>\\s*([^<]*?)\\s*</${name}>`))?.[1]
}

function parsePomDependencies(pom: string): DependencyInfo[] {
  const noPlugins = pom
    .replace(/<build>[\s\S]*?<\/build>/g, '')
    .replace(/<dependencyManagement>[\s\S]*?<\/dependencyManagement>/g, '')
  const deps: DependencyInfo[] = []
  for (const m of noPlugins.matchAll(/<dependency>([\s\S]*?)<\/dependency>/g)) {
    const block = m[1]
    const groupId = tag(block, 'groupId')
    const artifactId = tag(block, 'artifactId')
    if (!groupId || !artifactId) continue
    const classifier = tag(block, 'classifier')
    deps.push({
      groupId,
      artifactId,
      version: tag(block, 'version') ?? '',
      classifier,
      kind: classifier === 'mule-plugin' ? 'connector' : 'library',
      orgScoped: UUID.test(groupId)
    })
  }
  return deps
}

function unique(values: string[]): string[] {
  return [...new Set(values.filter(Boolean))].sort()
}

export function analyzeMuleJar(jar: Buffer, sourceOrgId?: string): JarAnalysis {
  const warnings: string[] = []
  let zip: AdmZip
  try {
    zip = new AdmZip(jar)
  } catch (err) {
    throw new Error(`Not a readable JAR/ZIP archive: ${(err as Error).message}`)
  }
  const entries = zip.getEntries().filter((e) => !e.isDirectory)

  const mule: JarAnalysis['mule'] = { secureProperties: [] }
  const descriptor = entries.find((e) => e.entryName === 'META-INF/mule-artifact/mule-artifact.json')
  if (descriptor) {
    const text = readText(descriptor, warnings)
    try {
      const json = text ? (JSON.parse(text) as Record<string, unknown>) : {}
      mule.name = json.name ? String(json.name) : undefined
      mule.minMuleVersion = json.minMuleVersion ? String(json.minMuleVersion) : undefined
      mule.requiredProduct = json.requiredProduct ? String(json.requiredProduct) : undefined
      if (Array.isArray(json.secureProperties)) mule.secureProperties = json.secureProperties.map(String)
    } catch {
      warnings.push('mule-artifact.json is present but not valid JSON')
    }
  } else {
    warnings.push('No META-INF/mule-artifact/mule-artifact.json — this may not be a packaged Mule application')
  }

  const pom: JarAnalysis['pom'] = {}
  let dependencies: DependencyInfo[] = []
  const pomEntry = entries.find((e) => /^META-INF\/maven\/[^/]+\/[^/]+\/pom\.xml$/.test(e.entryName))
  if (pomEntry) {
    const text = readText(pomEntry, warnings) ?? ''
    const head = text.replace(/<parent>[\s\S]*?<\/parent>/, '').replace(/<dependencies>[\s\S]*$/, '')
    pom.groupId = tag(head, 'groupId')
    pom.artifactId = tag(head, 'artifactId')
    pom.version = tag(head, 'version')
    pom.packaging = tag(head, 'packaging')
    dependencies = parsePomDependencies(text)
  } else {
    warnings.push('No embedded pom.xml — dependencies could not be derived')
  }

  const namespaces: string[] = []
  const mq: string[] = []
  const vm: string[] = []
  const hosts: string[] = []
  const apiIds: string[] = []
  const secureFiles: string[] = []
  const tls: string[] = []
  const placeholders: string[] = []
  let flows = 0
  let usesObjectStore = false

  const configFiles = entries.filter(
    (e) => e.entryName.endsWith('.xml') && !e.entryName.startsWith('META-INF/') && !e.entryName.startsWith('repository/')
  )
  if (configFiles.length > MAX_CONFIG_FILES) {
    warnings.push(`Only the first ${MAX_CONFIG_FILES} of ${configFiles.length} XML files were scanned`)
  }

  for (const entry of configFiles.slice(0, MAX_CONFIG_FILES)) {
    const xml = readText(entry, warnings)
    if (!xml) continue
    flows += (xml.match(/<(?:[\w-]+:)?flow[\s>]/g) ?? []).length + (xml.match(/<(?:[\w-]+:)?sub-flow[\s>]/g) ?? []).length
    for (const m of xml.matchAll(/xmlns:([\w-]+)="/g)) namespaces.push(m[1])
    for (const m of xml.matchAll(/<anypoint-mq:[\w-]+\b[^>]*?\bdestination="([^"]+)"/g)) mq.push(m[1])
    for (const m of xml.matchAll(/<vm:[\w-]+\b[^>]*?\bqueueName="([^"]+)"/g)) vm.push(m[1])
    for (const m of xml.matchAll(/<vm:queue\b[^>]*?\bname="([^"]+)"/g)) vm.push(m[1])
    if (/<(?:os|objectstore):/.test(xml)) usesObjectStore = true
    for (const m of xml.matchAll(/<http:request-config\b[\s\S]*?<\/http:request-config>|<http:request-connection\b[^>]*>/g)) {
      const host = m[0].match(/\bhost="([^"]+)"/)?.[1]
      if (host) hosts.push(host)
    }
    for (const m of xml.matchAll(/<api-gateway:autodiscovery\b[^>]*?\bapiId="([^"]+)"/g)) apiIds.push(m[1])
    for (const m of xml.matchAll(/<secure-properties:config\b[^>]*?\bfile="([^"]+)"/g)) secureFiles.push(m[1])
    for (const m of xml.matchAll(/<tls:(?:key|trust)-store\b[^>]*?\bpath="([^"]+)"/g)) tls.push(m[1])
    for (const m of xml.matchAll(/\$\{([^}]+)\}/g)) placeholders.push(m[1])
  }

  // Names only — property file contents can hold credentials and are never read.
  const propertyFiles = entries
    .filter((e) => !e.entryName.startsWith('repository/') && !e.entryName.startsWith('META-INF/'))
    .filter((e) => /\.(properties|ya?ml)$/.test(e.entryName))
    .map((e) => e.entryName)

  const usage: JarAnalysis['usage'] = {
    flows,
    namespaces: unique(namespaces),
    mqDestinations: unique(mq),
    vmQueues: unique(vm),
    usesObjectStore,
    httpRequestHosts: unique(hosts),
    autodiscoveryApiIds: unique(apiIds),
    securePropertiesFiles: unique(secureFiles),
    tlsStores: unique(tls),
    placeholders: unique(placeholders)
  }

  const prerequisites: Prerequisite[] = []
  for (const dep of dependencies.filter((d) => d.orgScoped)) {
    const fromSource = sourceOrgId && dep.groupId.toLowerCase() === sourceOrgId.toLowerCase()
    prerequisites.push({
      kind: 'exchange_asset',
      name: `${dep.artifactId}:${dep.version}`,
      severity: 'required',
      action: fromSource
        ? 'Private Exchange asset owned by the source org — republish it under the target org before deploying'
        : `Private Exchange asset owned by org ${dep.groupId} — confirm the target org can resolve it`
    })
  }
  for (const q of usage.mqDestinations) {
    prerequisites.push({
      kind: 'anypoint_mq',
      name: q,
      severity: 'required',
      action: 'Create this Anypoint MQ queue/exchange in the target org and region (messages are not migrated)'
    })
  }
  if (usage.autodiscoveryApiIds.length > 0) {
    prerequisites.push({
      kind: 'api_autodiscovery',
      name: usage.autodiscoveryApiIds.join(', '),
      severity: 'required',
      action: 'API IDs differ per org — create the API instance in the target and override the api.id property at deploy time'
    })
  }
  if (usage.securePropertiesFiles.length > 0 || mule.secureProperties.length > 0) {
    prerequisites.push({
      kind: 'secure_properties',
      name: usage.securePropertiesFiles.join(', ') || mule.secureProperties.join(', '),
      severity: 'required',
      action: 'Secure-property values cannot be read back from the platform — supply them (and the encryption key) for the target'
    })
  }
  for (const store of usage.tlsStores) {
    prerequisites.push({
      kind: 'tls_store',
      name: store,
      severity: 'review',
      action: 'Confirm this keystore/truststore is packaged or provisioned in the target'
    })
  }
  for (const host of usage.httpRequestHosts) {
    prerequisites.push({
      kind: 'outbound_endpoint',
      name: host,
      severity: 'review',
      action: 'Outbound endpoint — confirm it is reachable and correct from the target network/VPC'
    })
  }
  if (usage.usesObjectStore) {
    prerequisites.push({
      kind: 'object_store',
      name: 'Object Store',
      severity: 'info',
      action: 'Object Store data is not migrated; the target starts empty'
    })
  }
  if (mule.minMuleVersion) {
    prerequisites.push({
      kind: 'runtime_version',
      name: mule.minMuleVersion,
      severity: 'review',
      action: 'Target runtime must be at or above this Mule version'
    })
  }

  return { mule, pom, dependencies, usage, propertyFiles: unique(propertyFiles), prerequisites, warnings }
}
