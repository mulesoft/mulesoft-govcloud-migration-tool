/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { execFileSync } from 'node:child_process'
import { lstatSync, readFileSync } from 'node:fs'
import { extname, join } from 'node:path'
import { describe, expect, it } from 'vitest'

// This repo is released as open source, so two things must hold for everything
// that is tracked:
//   1. every source file starts with the Apache-2.0 license header;
//   2. nothing points at the Salesforce-internal systems listed in
//      INTERNAL_PATTERNS (internal git hosts, GUS, internal network names).
//      This is a tripwire for the common leaks, not a complete audit.
// The detector patterns are assembled at run time so this file does not trip
// its own scan.

const repoRoot = join(__dirname, '..', '..', '..', '..')
const join2 = (...parts: string[]): string => parts.join('')

const HEADER_MARKER = 'SPDX-License-Identifier: Apache-2.0'
const HEADER_LINES = 12 // the header sits in the first few lines, after an optional shebang

// Files whose format allows a comment, and so must carry the header.
const NEEDS_HEADER = new Set(['.ts', '.tsx', '.js', '.mjs', '.cjs', '.sh', '.yml', '.yaml', '.css', '.sql', '.html'])

const INTERNAL_PATTERNS: { id: string; pattern: RegExp }[] = [
  { id: 'internal git host', pattern: new RegExp(join2('git', '\\.soma|gitcore', '\\.soma'), 'i') },
  { id: 'internal network domain', pattern: new RegExp(join2('sfdc', '\\.net|\\.salesforce', '\\.internal'), 'i') },
  { id: 'GUS URL', pattern: new RegExp(join2('gus', '\\.lightning', '\\.force\\.com'), 'i') },
  { id: 'internal artifact host', pattern: new RegExp(join2('artifactory', '\\.', 'soma'), 'i') }
]

const MAX_BYTES = 1_000_000

// Tracked files plus new files that are not ignored, so a file that has not been
// `git add`ed yet is checked by a local run too. Only regular files that still
// exist: a tracked file deleted in the working tree, or a symlink, is skipped.
function repoFiles(): string[] {
  const out = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
    cwd: repoRoot,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore']
  })
  return out.split('\0').filter((f) => {
    if (!f) return false
    try {
      return lstatSync(join(repoRoot, f)).isFile()
    } catch {
      return false
    }
  })
}

function hasHeader(text: string): boolean {
  return text.split('\n').slice(0, HEADER_LINES).some((line) => line.includes(HEADER_MARKER))
}

function internalReferences(text: string): string[] {
  return INTERNAL_PATTERNS.filter((r) => r.pattern.test(text)).map((r) => r.id)
}

// "line N: kind" for each line that mentions an internal system.
function internalHits(text: string): string[] {
  const hits: string[] = []
  text.split('\n').forEach((line, i) => {
    for (const id of internalReferences(line)) hits.push(`line ${i + 1}: ${id}`)
  })
  return hits
}

describe('open-source hygiene: detectors', () => {
  it('accepts a file with the header, with or without a shebang', () => {
    const header = `/*\n * Copyright (c) 2026, Salesforce, Inc.\n * ${HEADER_MARKER}\n */\n`
    expect(hasHeader(header + 'export {}')).toBe(true)
    expect(hasHeader('#!/usr/bin/env bash\n# Copyright\n# ' + HEADER_MARKER + '\n')).toBe(true)
  })

  it('rejects a file with no header, or with the marker buried far down', () => {
    expect(hasHeader('export const a = 1\n')).toBe(false)
    expect(hasHeader('\n'.repeat(HEADER_LINES + 5) + HEADER_MARKER)).toBe(false)
    expect(hasHeader('// SPDX-License-Identifier: MIT\n')).toBe(false)
  })

  it('flags internal hosts and systems', () => {
    expect(internalReferences(`see https://${join2('git', '.soma')}.example/team/repo`)).toEqual(['internal git host'])
    expect(internalReferences(`host.${join2('sfdc', '.net')}`)).toEqual(['internal network domain'])
    expect(internalReferences(`https://${join2('gus', '.lightning', '.force.com')}/lightning/r/x`)).toEqual(['GUS URL'])
  })

  it('does not flag public Salesforce or MuleSoft hosts', () => {
    expect(internalReferences('https://github.com/mulesoft/x https://anypoint.mulesoft.com https://www.salesforce.com')).toEqual([])
  })
})

describe('open-source hygiene: this repository', () => {
  const files = repoFiles()

  it('tracks files (git is available)', () => {
    expect(files.length).toBeGreaterThan(50)
  })

  it('has the Apache-2.0 license header on every source file', () => {
    const missing = files
      .filter((f) => NEEDS_HEADER.has(extname(f).toLowerCase()))
      .filter((f) => !hasHeader(readFileSync(join(repoRoot, f), 'utf8')))
    expect(missing, `add the license header (copy it from any source file) to:\n  ${missing.join('\n  ')}`).toEqual([])
  })

  it('has no references to Salesforce-internal systems', () => {
    const hits: string[] = []
    for (const f of files) {
      const abs = join(repoRoot, f)
      if (lstatSync(abs).size > MAX_BYTES) continue
      const buf = readFileSync(abs)
      if (buf.includes(0)) continue // binary
      for (const hit of internalHits(buf.toString('utf8'))) hits.push(`${f}:${hit}`)
    }
    expect(hits, 'remove internal references before publishing').toEqual([])
  })
})
