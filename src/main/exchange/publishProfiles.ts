/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

// Per-type publish profile (from the earlier Exchange prototype's design): which
// files of a source version are downloaded and under which multipart field
// they are sent, plus the extra form fields. Pure — takes the source version
// detail (GET /exchange/api/v2/assets/{g}/{a}/{v}).
// Generated files (isGenerated: true) are never sent; Exchange makes them.

export interface PublishFile {
  // the source files[] entry (carries the short-lived download link)
  entry: Record<string, unknown>
  classifier: string | null
  packaging: string
  // multipart field, e.g. files.raml.zip / files.pom
  field: string
}

export interface PublishProfile {
  files: PublishFile[]
  fields: Record<string, string>
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null
}

function downloadable(f: Record<string, unknown>): boolean {
  return f.isGenerated !== true && Boolean(f.externalLink || f.downloadURL)
}

function fileList(detail: Record<string, unknown>): Record<string, unknown>[] {
  return (Array.isArray(detail.files) ? (detail.files as Record<string, unknown>[]) : []).filter(downloadable)
}

function isPom(f: Record<string, unknown>): boolean {
  return f.packaging === 'pom'
}

function attribute(detail: Record<string, unknown>, key: string): string | null {
  const list = Array.isArray(detail.attributes) ? (detail.attributes as Record<string, unknown>[]) : []
  return str(list.find((a) => a.key === key)?.value)
}

function asFile(entry: Record<string, unknown>, field?: string): PublishFile {
  const classifier = str(entry.classifier)
  const packaging = str(entry.packaging) ?? 'zip'
  return { entry, classifier, packaging, field: field ?? (classifier ? `files.${classifier}.${packaging}` : `files.${packaging}`) }
}

// First file whose classifier is in `classifiers` (in that order), sent
// under `files.{publishClassifier}.{packaging}`.
function firstOf(
  files: Record<string, unknown>[],
  classifiers: string[],
  publishClassifier: string
): PublishFile | null {
  for (const classifier of classifiers) {
    const entry = files.find((f) => f.classifier === classifier)
    if (entry) return asFile(entry, `files.${publishClassifier}.${str(entry.packaging) ?? 'zip'}`)
  }
  return null
}

function pomOf(files: Record<string, unknown>[]): PublishFile | null {
  const entry = files.find(isPom)
  return entry ? asFile(entry, 'files.pom') : null
}

function describe(files: Record<string, unknown>[]): string {
  return files.map((f) => `${String(f.classifier)}.${String(f.packaging)}`).join(', ') || 'none'
}

// Exchange records a non-Maven version's dependencies only from this form
// field (`groupId:assetId:version`, comma-separated) — not from the
// exchange.json inside the zip (found live: target versions had none).
// Group ids of mapped business groups go to their target ids.
function dependencyField(detail: Record<string, unknown>, orgIdMapping: Map<string, string>): string | null {
  const list = Array.isArray(detail.dependencies) ? (detail.dependencies as Record<string, unknown>[]) : []
  const deps = list
    .map((d) => [str(d.groupId), str(d.assetId), str(d.version)])
    .filter((parts): parts is [string, string, string] => parts.every(Boolean))
    .map(([g, a, v]) => `${orgIdMapping.get(g) ?? g}:${a}:${v}`)
  return deps.length > 0 ? deps.join(',') : null
}

// The API version (e.g. v1) Exchange requires on an API publish. Older versions have no api-version attribute
// (found live: HTTP 400 "missing required properties: apiVersion"), so fall back to the version group, which
// Exchange keeps as the API version, then to v{major} of the asset version.
function apiVersionOf(detail: Record<string, unknown>): string | null {
  const major = str(detail.version)?.match(/^(\d+)\./)?.[1]
  return attribute(detail, 'api-version') ?? str(detail.productAPIVersion) ?? str(detail.versionGroup) ?? (major ? `v${major}` : null)
}

// name / description / mainFile / apiVersion / dependencies — the form
// fields of the non-Maven publish. Empty values are left out.
function specFields(
  detail: Record<string, unknown>,
  main: PublishFile | null,
  apiVersion: boolean,
  orgIdMapping: Map<string, string>
): Record<string, string> {
  const fields: Record<string, string> = {}
  const dependencies = dependencyField(detail, orgIdMapping)
  const name = str(detail.name)
  const description = str(detail.description)
  const mainFile = str(main?.entry.mainFile)
  const version = apiVersion ? apiVersionOf(detail) : null
  if (name) fields.name = name
  if (description) fields.description = description
  if (mainFile) fields['properties.mainFile'] = mainFile
  if (version) fields['properties.apiVersion'] = version
  if (dependencies) fields.dependencies = dependencies
  return fields
}

export function publishProfile(
  assetType: string,
  detail: Record<string, unknown>,
  // source business group id -> target business group id
  orgIdMapping: Map<string, string>
): PublishProfile {
  const files = fileList(detail)
  const needOne = (file: PublishFile | null, wanted: string): PublishFile => {
    if (!file) throw new Error(`no downloadable ${wanted} file (files: ${describe(files)})`)
    return file
  }

  switch (assetType) {
    case 'raml-fragment': {
      const main = needOne(
        firstOf(files, ['fat-raml-fragment', 'raml-fragment', 'original-raml-fragment'], 'raml-fragment'),
        'raml-fragment'
      )
      return { files: [main], fields: specFields(detail, main, false, orgIdMapping) }
    }
    case 'rest-api': {
      const format = str(detail.originalFormat) === 'oas' ? 'oas' : 'raml'
      const main = needOne(firstOf(files, [`fat-${format}`, format, `original-${format}`], format), format)
      return { files: [main], fields: specFields(detail, main, true, orgIdMapping) }
    }
    case 'soap-api': {
      const main = needOne(firstOf(files, ['wsdl', 'original-wsdl'], 'wsdl'), 'wsdl')
      return { files: [main], fields: specFields(detail, main, true, orgIdMapping) }
    }
    case 'http-api': {
      const sent = files.filter((f) => !isPom(f)).map((f) => asFile(f))
      return { files: sent, fields: { ...specFields(detail, null, true, orgIdMapping), type: 'http-api' } }
    }
    case 'custom': {
      const sent = files.filter((f) => !isPom(f)).map((f) => asFile(f))
      return { files: sent, fields: { ...specFields(detail, null, false, orgIdMapping), type: 'custom' } }
    }
    case 'policy': {
      // Mule 4 custom policy built with Maven: jar + definition + pom are the
      // real files; schema.json / metadata.yaml are generated by Exchange from
      // the definition. Sent Maven-style like extensions — files only, no fields.
      const jar = firstOf(files, ['mule-policy'], 'mule-policy')
      if (jar) {
        const definition = needOne(firstOf(files, ['policy-definition'], 'policy-definition'), 'policy-definition')
        const pom = needOne(pomOf(files), 'pom')
        return { files: [jar, definition, pom], fields: {} }
      }
      // Definition-only policy (no implementation jar): schema + metadata.
      const schema = needOne(firstOf(files, ['schema'], 'schema'), 'schema')
      const metadata = needOne(firstOf(files, ['metadata'], 'metadata'), 'metadata')
      return { files: [schema, metadata], fields: { ...specFields(detail, null, false, orgIdMapping), type: 'policy' } }
    }
    case 'extension':
    case 'connector': {
      // Maven publish: jar + pom only — any other field with a pom → 400
      // POM_VALIDATION_ERROR (verified earlier, see memory).
      const jar = needOne(firstOf(files, ['mule-plugin'], 'mule-plugin'), 'mule-plugin jar')
      const pom = needOne(pomOf(files), 'pom')
      return { files: [jar, pom], fields: {} }
    }
    case 'template':
    case 'example': {
      const jars = files.filter((f) => f.packaging === 'jar').map((f) => asFile(f))
      if (jars.length === 0) throw new Error(`no downloadable jar file (files: ${describe(files)})`)
      const pom = needOne(pomOf(files), 'pom')
      return { files: [...jars, pom], fields: {} }
    }
    default:
      throw new Error(`${assetType} can't be published (not a file publish) — create it in the target by hand`)
  }
}
