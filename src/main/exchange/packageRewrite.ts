/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

// The "prepare" rewrite of a downloaded Exchange package
// (the earlier Exchange prototype's EX-6 step 3). Runs only after every dependency's target location is known.
// Given the business group mapping, edits one zip entry at a time (the zip is
// streamed, never held whole) and collects a per-file list of changes for the trace.
//
// - every exchange.json at any depth: groupId / organizationId and
//   dependencies[].groupId (root → the publish business group; nested →
//   mapped through the business group table)
// - any path segment equal to a mapped source id renamed to the target id
//   (exchange_modules/{g}/…, META-INF/maven/{g}/…, repository/{g}/…)
// - root exchange.json name / main / apiVersion set to the publish form
//   values (Exchange rejects a mismatch, e.g. an asset renamed after publish)
// - mapped source ids replaced in every text file
// - unmapped ids (MuleSoft-provided / global assets) left as they are and
//   returned so the caller can check them in the target

import type { ZipEdit } from './zipRewrite'

export interface FileChange {
  file: string
  renamedTo?: string
  changes: string[]
}

export interface PackageDependency {
  groupId: string
  assetId: string
  version: string
  file: string
}

export interface PackageRewrite {
  changed: boolean
  changes: FileChange[]
  // dependencies (any exchange.json) whose group id isn't in the mapping
  unmappedDependencies: PackageDependency[]
  warnings: string[]
}

// Text if it round-trips as UTF-8 and has no NUL bytes.
function asText(content: Buffer): string | null {
  if (content.includes(0)) return null
  const text = content.toString('utf8')
  return Buffer.from(text, 'utf8').equals(content) ? text : null
}

function renamePath(name: string, mapping: Map<string, string>): string {
  return name
    .split('/')
    .map((part) => mapping.get(part) ?? part)
    .join('/')
}

// Mapped source ids replaced in one text; one change line per id.
function replaceIds(text: string, replacements: [string, string][], changes: string[]): string {
  let out = text
  for (const [from, to] of replacements) {
    const count = out.split(from).length - 1
    if (count > 0) {
      out = out.split(from).join(to)
      changes.push(`text: ${from} -> ${to} (${count}×)`)
    }
  }
  return out
}

function rewriteExchangeJson(
  text: string,
  file: string,
  isRoot: boolean,
  targetGroupId: string,
  mapping: Map<string, string>,
  changes: string[],
  unmapped: PackageDependency[],
  rootFields: Record<string, string>
): string {
  let json: Record<string, unknown>
  try {
    json = JSON.parse(text) as Record<string, unknown>
  } catch {
    changes.push('exchange.json is not valid JSON — text replacement only')
    return text
  }
  let edited = false
  for (const key of ['groupId', 'organizationId']) {
    const current = json[key]
    if (typeof current !== 'string') continue
    const next = isRoot ? targetGroupId : mapping.get(current)
    if (next && next !== current) {
      changes.push(`${key}: ${current} -> ${next}`)
      json[key] = next
      edited = true
    }
  }
  if (isRoot) {
    for (const [key, value] of Object.entries(rootFields)) {
      if (typeof json[key] === 'string' && json[key] !== value) {
        changes.push(`${key}: ${String(json[key])} -> ${value}`)
        json[key] = value
        edited = true
      }
    }
  }
  if (Array.isArray(json.dependencies)) {
    for (const dep of json.dependencies as Record<string, unknown>[]) {
      if (typeof dep.groupId !== 'string') continue
      const mapped = mapping.get(dep.groupId)
      if (mapped) {
        if (mapped !== dep.groupId) {
          changes.push(`dependency ${String(dep.assetId)} ${String(dep.version)}: groupId ${dep.groupId} -> ${mapped}`)
          dep.groupId = mapped
          edited = true
        }
      } else {
        unmapped.push({ groupId: dep.groupId, assetId: String(dep.assetId), version: String(dep.version), file })
      }
    }
  }
  return edited ? JSON.stringify(json, null, 2) : text
}

// Never text (asText would say no anyway): renamed only, never inflated, so a
// large nested jar is copied as it is instead of being held in memory.
const BINARY_EXT =
  /\.(jar|war|ear|zip|class|gz|tgz|bz2|xz|7z|png|jpe?g|gif|ico|bmp|webp|pdf|so|dll|dylib|exe|bin|woff2?|ttf|otf|eot|mp[34])$/i

// One zip's rewrite, entry by entry (rewriteZip streams the zip through
// `edit`); `result()` once every entry has been through it.
export function packageRewriter(
  targetGroupId: string,
  mapping: Map<string, string>,
  // every source business group id (mapped or not), to flag unmapped ones
  sourceOrgIds: Set<string>,
  // root exchange.json key -> value it must have (from the publish form)
  rootFields: Record<string, string> = {}
): { edit: ZipEdit; result: () => PackageRewrite } {
  const replacements = [...mapping].filter(([from, to]) => from !== to)
  const unmappedSourceIds = [...sourceOrgIds].filter((id) => !mapping.has(id))
  const changes: FileChange[] = []
  const unmappedDependencies: PackageDependency[] = []
  const warnings: string[] = []

  const edit: ZipEdit = async (entry) => {
    const fileChanges: string[] = []
    const name = renamePath(entry.name, mapping)
    let content: Buffer | undefined
    if (!entry.name.endsWith('/') && !BINARY_EXT.test(entry.name)) {
      const original = asText(await entry.read())
      if (original !== null) {
        let text = original
        const base = entry.name.split('/').pop()
        if (base === 'exchange.json') {
          text = rewriteExchangeJson(
            text,
            entry.name,
            entry.name === 'exchange.json',
            targetGroupId,
            mapping,
            fileChanges,
            unmappedDependencies,
            rootFields
          )
        }
        text = replaceIds(text, replacements, fileChanges)
        for (const id of unmappedSourceIds) {
          if (text.includes(id)) warnings.push(`${entry.name}: source business group ${id} is not mapped — left as-is`)
        }
        if (text !== original) content = Buffer.from(text, 'utf8')
      }
    }
    if (name !== entry.name || fileChanges.length > 0) {
      changes.push({ file: entry.name, ...(name !== entry.name ? { renamedTo: name } : {}), changes: fileChanges })
    }
    return { name, content }
  }
  return { edit, result: () => ({ changed: changes.length > 0, changes, unmappedDependencies, warnings }) }
}

// A single downloaded file that isn't a zip / jar (pom, yaml, json, wsdl,
// raml, txt): mapped ids replaced when it is text, otherwise sent as-is.
export function rewriteText(
  content: Buffer,
  mapping: Map<string, string>,
  sourceOrgIds: Set<string>,
  fileName: string
): { content: Buffer; changed: boolean; changes: string[]; warnings: string[] } {
  const original = asText(content)
  if (original === null) return { content, changed: false, changes: ['binary — sent as-is'], warnings: [] }
  const changes: string[] = []
  const text = replaceIds(original, [...mapping].filter(([from, to]) => from !== to), changes)
  const warnings = [...sourceOrgIds]
    .filter((id) => !mapping.has(id) && text.includes(id))
    .map((id) => `${fileName}: source business group ${id} is not mapped — left as-is`)
  return { content: text === original ? content : Buffer.from(text, 'utf8'), changed: text !== original, changes, warnings }
}
