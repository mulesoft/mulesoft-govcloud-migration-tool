/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { execFileSync } from 'node:child_process'
import { readFileSync, statSync } from 'node:fs'
import { basename, extname, join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

// OPEN_SOURCE_REQUIREMENTS asks for no secrets in the repo. This scans every
// tracked file for credential-shaped content and for files that should never
// be committed (keys, .env, keystores). Two parts:
//   1. the detector is tested on made-up samples, so it can't silently go blind;
//   2. the whole tracked tree must come back clean.
// Sample secrets below are assembled at run time so this file doesn't contain
// anything that looks like one.

const repoRoot = join(__dirname, '..', '..', '..', '..')
const MAX_BYTES = 1_000_000

interface Rule {
  id: string
  pattern: RegExp
}

const join2 = (...parts: string[]): string => parts.join('')

// Shapes that are credentials wherever they appear (tests included).
const RULES: Rule[] = [
  { id: 'AWS access key id', pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/ },
  { id: 'GitHub token', pattern: /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{22,})\b/ },
  { id: 'Slack token', pattern: /\bxox[abprs]-[A-Za-z0-9-]{10,}/ },
  { id: 'Google API key', pattern: /\bAIza[0-9A-Za-z_-]{35}\b/ },
  { id: 'JWT', pattern: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/ },
  { id: 'bearer token literal', pattern: /\bBearer\s+[A-Za-z0-9._~+/-]{40,}={0,2}(?![A-Za-z0-9])/ },
  // example.* / .invalid / .test / localhost hosts are documentation placeholders
  {
    id: 'URL with embedded credentials',
    pattern: /\b[a-z][a-z0-9+.-]*:\/\/[^/\s:@'"`]+:[^/\s@'"`$]{3,}@(?!(?:[a-z0-9-]+\.)*(?:example\.(?:com|org|net)|[a-z0-9-]+\.invalid|[a-z0-9-]+\.test)\b|localhost\b)[^/\s'"`]+/i
  },
  { id: 'npm auth token', pattern: /_authToken\s*=\s*(?!\$\{)\S{8,}/ }
]

// A literal assigned to a secret-looking name. Too noisy for tests (which use
// fake values on purpose), so only applied to non-test files.
// A key header followed by its base64 body. A bare mention of the header (an
// error message, a regex) is not a key.
const PRIVATE_KEY =
  /-----BEGIN [^-\n]*PRIVATE KEY(?: BLOCK)?-----[^\n]*\n(?:[^\n]*\n){0,3}?[A-Za-z0-9+/]{40,}={0,2}[ \t]*\r?\n/g

const ASSIGNMENT: Rule = {
  id: 'hard-coded credential',
  pattern: /\b(?:password|passwd|secret|client_?secret|api_?key|access_?token|auth_?token)\b["']?\s*[:=]\s*["'][^"'\s${}]{8,}["']/i
}

// Never committed, whatever they contain.
const FORBIDDEN_FILES: RegExp[] = [
  /(^|\/)\.env(\..+)?$/,
  /\.(pem|p12|pfx|jks|keystore|key|ppk)$/i,
  /(^|\/)id_(rsa|dsa|ecdsa|ed25519)$/,
  /(^|\/)\.npmrc$/,
  /(^|\/)\.netrc$/
]
// Public by design.
const FORBIDDEN_ALLOW: RegExp[] = [/(^|\/)\.env\.example$/, /\.pub\.pem$/]

const isTestFile = (path: string): boolean => /(^|\/)__tests__\//.test(path) || /\.(test|spec)\.[jt]sx?$/.test(path)

export function scanText(path: string, text: string): string[] {
  const rules = isTestFile(path) ? RULES : [...RULES, ASSIGNMENT]
  const hits: string[] = []
  for (const m of text.matchAll(PRIVATE_KEY)) {
    hits.push(`${path}:${text.slice(0, m.index).split('\n').length}: private key block`)
  }
  text.split('\n').forEach((line, i) => {
    for (const rule of rules) {
      if (rule.pattern.test(line)) hits.push(`${path}:${i + 1}: ${rule.id}`)
    }
  })
  return hits
}

export function forbiddenFile(path: string): boolean {
  return FORBIDDEN_FILES.some((p) => p.test(path)) && !FORBIDDEN_ALLOW.some((p) => p.test(path))
}

function trackedFiles(): string[] | null {
  try {
    const out = execFileSync('git', ['ls-files', '-z'], { cwd: repoRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
    return out.split('\0').filter(Boolean)
  } catch {
    return null // not a git checkout (e.g. a source tarball)
  }
}

describe('secret scan: detector', () => {
  const sample = {
    awsKey: join2('AKIA', 'ABCDEFGHIJKLMNOP'),
    ghToken: join2('ghp_', 'a'.repeat(36)),
    slack: join2('xoxb-', '1234567890-abcdefghij'),
    jwt: join2('eyJhbGciOiJIUzI1NiJ9', '.', 'eyJzdWIiOiIxMjM0NTY3ODkwIn0', '.', 'dozjgNryP4J3jVmNHl0w5N'),
    pem: join2('-----BEGIN ', 'RSA PRIVATE KEY', '-----'),
    // Credential-shaped values are assembled at runtime so no literal in the repo looks like one.
    dbUrl: join2('postgres://', 'admin', ':', 's3cret', 'pass', '@db.prod-host.net/app'),
    npmAuth: join2('//registry.npmjs.org/:_auth', 'Token=', 'abcdef1234567890'),
    pwLine: join2('const config = { pass', "word: '", 'correct-horse-battery', "' }"),
    benignDbUrl: join2('postgres://', 'app', ':', 'pw1234', '@localhost/db'),
    benignSsoUrl: join2('https://', 'user', ':', 'pass', '@sso.example.com/')
  }

  it.each([
    ['private key block', `${sample.pem}\n${'MIIEvQIBADANBgkqhkiG9w0BAQEFAASC'.repeat(2)}\n-----END RSA PRIVATE KEY-----\n`],
    ['AWS access key id', `key = ${sample.awsKey}`],
    ['GitHub token', `GH=${sample.ghToken}`],
    ['Slack token', sample.slack],
    ['JWT', `token: ${sample.jwt}`],
    ['bearer token literal', `Authorization: Bearer ${'A1b2'.repeat(12)}`],
    ['URL with embedded credentials', sample.dbUrl],
    ['npm auth token', sample.npmAuth]
  ])('flags a %s', (id, line) => {
    expect(scanText('src/main/x.ts', line)).toEqual([`src/main/x.ts:1: ${id}`])
  })

  it('reports the line number of each hit', () => {
    expect(scanText('a.ts', `ok\nok\nconst k = '${sample.awsKey}'`)).toEqual(['a.ts:3: AWS access key id'])
  })

  it('flags a hard-coded credential in source, but not in a test', () => {
    const line = sample.pwLine
    expect(scanText('src/main/config.ts', line)).toEqual(['src/main/config.ts:1: hard-coded credential'])
    expect(scanText('src/main/__tests__/config.test.ts', line)).toEqual([])
  })

  it.each([
    'const password = process.env.DB_PASSWORD',
    "password: ''",
    "password: 'x'",
    'clientSecret: `${secret}`',
    'https://user@example.com/path',
    'https://example.com:8443/path',
    'Authorization: `Bearer ${token}`',
    '_authToken=${NPM_TOKEN}',
    'const apiKey = settings.apiKey',
    sample.benignSsoUrl,
    sample.benignDbUrl,
    "if (!KEY.test(pem)) return 'no PEM private key (-----BEGIN PRIVATE KEY-----).'"
  ])('does not flag %j', (line) => {
    expect(scanText('src/main/x.ts', line)).toEqual([])
  })

  it('flags files that should never be committed, and allows public/example ones', () => {
    for (const f of ['.env', 'config/.env.production', 'certs/server.pem', 'a/store.jks', 'id_rsa', '.npmrc']) {
      expect(forbiddenFile(f), f).toBe(true)
    }
    for (const f of ['.env.example', 'certs/ca.pub.pem', 'src/main/env.ts', 'docs/keys.md']) {
      expect(forbiddenFile(f), f).toBe(false)
    }
  })
})

describe('secret scan: this repository', () => {
  const files = trackedFiles()

  it.skipIf(files === null)('tracks no key, keystore or .env file', () => {
    expect(files!.filter(forbiddenFile)).toEqual([])
  })

  it.skipIf(files === null)('has no credential-shaped content in any tracked text file', () => {
    const hits: string[] = []
    for (const path of files!) {
      const abs = join(repoRoot, path)
      let size: number
      try {
        size = statSync(abs).size
      } catch {
        continue // listed but deleted in the working tree
      }
      if (size > MAX_BYTES) continue
      const buf = readFileSync(abs)
      if (buf.includes(0)) continue // binary
      // this file's own samples are assembled at run time, but skip it anyway
      if (relative(repoRoot, __filename) === path) continue
      hits.push(...scanText(path, buf.toString('utf8')))
    }
    expect(hits, `possible secrets:\n${hits.join('\n')}`).toEqual([])
  })

  it.skipIf(files === null)('scans a meaningful number of files (the check can not pass by finding nothing)', () => {
    const scanned = files!.filter((f) => ['.ts', '.tsx', '.json', '.md'].includes(extname(f)) && basename(f) !== '')
    expect(scanned.length).toBeGreaterThan(100)
  })
})
