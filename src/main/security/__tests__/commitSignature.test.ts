/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

// Commits are expected to carry a GPG signature. Two parts:
//   1. the checking logic is run against a throw-away repository and a
//      throw-away GPG key (skipped where gpg isn't installed), so it is shown
//      to tell signed, unsigned and tampered commits apart;
//   2. the commits of the current branch are checked. That depends on who runs
//      it (CI checks out a merge commit; contributors have their own keys), so
//      it only runs when REQUIRE_SIGNED_COMMITS=1.
//
//   REQUIRE_SIGNED_COMMITS=1 npx vitest run src/main/security

const repoRoot = join(__dirname, '..', '..', '..', '..')

// git's %G? codes: G good, U good but key not trusted, E signed but can't be
// checked here (no public key), N not signed, B bad, X/Y expired signature/key,
// R revoked key.
export type Status = 'G' | 'U' | 'E' | 'N' | 'B' | 'X' | 'Y' | 'R'

export interface CommitSignature {
  commit: string
  status: Status
}

const git = (cwd: string, args: string[], env: NodeJS.ProcessEnv = {}): string =>
  execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] }).trim()

export function signatures(cwd: string, range: string[], env: NodeJS.ProcessEnv = {}): CommitSignature[] {
  const out = git(cwd, ['log', '--format=%H %G?', ...range], env)
  return out
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [commit, status] = line.split(' ')
      return { commit, status: status as Status }
    })
}

// Why a commit fails, or undefined when it passes: it must be signed, and the
// signature must not be bad, expired or revoked. 'E' (can't verify here) passes
// because it still proves the commit is signed.
export function problem(s: CommitSignature): string | undefined {
  switch (s.status) {
    case 'G':
    case 'U':
    case 'E':
      return undefined
    case 'N':
      return `${s.commit.slice(0, 10)}: not signed`
    case 'B':
      return `${s.commit.slice(0, 10)}: bad signature`
    case 'X':
    case 'Y':
      return `${s.commit.slice(0, 10)}: signature or key expired`
    case 'R':
      return `${s.commit.slice(0, 10)}: signed with a revoked key`
    default:
      return `${s.commit.slice(0, 10)}: unknown signature status ${String(s.status)}`
  }
}

describe('commit signature: status handling', () => {
  it.each(['G', 'U', 'E'] as const)('passes %s', (status) => {
    expect(problem({ commit: 'a'.repeat(40), status })).toBeUndefined()
  })

  it.each([
    ['N', 'not signed'],
    ['B', 'bad signature'],
    ['X', 'signature or key expired'],
    ['Y', 'signature or key expired'],
    ['R', 'signed with a revoked key']
  ] as const)('fails %s', (status, why) => {
    expect(problem({ commit: 'abcdef0123456789'.repeat(3).slice(0, 40), status })).toBe(`abcdef0123: ${why}`)
  })
})

const hasGpg = spawnSync('gpg', ['--version'], { stdio: 'ignore' }).status === 0

describe.skipIf(!hasGpg)('commit signature: against a throw-away repository and key', () => {
  let home: string // GNUPGHOME (short path: gpg sockets live in it)
  let repo: string
  let keyId: string
  const env = (): NodeJS.ProcessEnv => ({ GNUPGHOME: home, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' })
  const commit = (message: string, sign: boolean): string => {
    writeFileSync(join(repo, 'f.txt'), `${message}\n`)
    git(repo, ['add', 'f.txt'], env())
    git(
      repo,
      ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', `user.signingkey=${keyId}`, 'commit', '-q', sign ? '-S' : '--no-gpg-sign', '-m', message],
      env()
    )
    return git(repo, ['rev-parse', 'HEAD'], env())
  }

  beforeAll(() => {
    home = mkdtempSync('/tmp/gpg-')
    repo = mkdtempSync('/tmp/sigrepo-')
    const gen = spawnSync(
      'gpg',
      ['--batch', '--pinentry-mode', 'loopback', '--passphrase', '', '--quick-generate-key', 'Test <test@example.invalid>', 'ed25519', 'sign', 'never'],
      { env: { ...process.env, GNUPGHOME: home }, encoding: 'utf8' }
    )
    if (gen.status !== 0) throw new Error(`could not create a test key: ${gen.stderr}`)
    const listing = execFileSync('gpg', ['--list-secret-keys', '--with-colons'], { env: { ...process.env, GNUPGHOME: home }, encoding: 'utf8' })
    keyId = listing.split('\n').find((l) => l.startsWith('fpr:'))!.split(':')[9]
    git(repo, ['init', '-q', '-b', 'main'], env())
  }, 60_000)

  afterAll(() => {
    spawnSync('gpgconf', ['--kill', 'all'], { env: { ...process.env, GNUPGHOME: home } })
    rmSync(home, { recursive: true, force: true })
    rmSync(repo, { recursive: true, force: true })
  })

  it('reports a signed commit as good (G) and passes', () => {
    const sha = commit('signed', true)
    const [s] = signatures(repo, ['-1'], env())
    expect(s).toEqual({ commit: sha, status: 'G' })
    expect(problem(s)).toBeUndefined()
    // the same check git itself offers
    expect(() => git(repo, ['verify-commit', sha], env())).not.toThrow()
  })

  it('reports an unsigned commit as N and fails it', () => {
    const sha = commit('unsigned', false)
    const [s] = signatures(repo, ['-1'], env())
    expect(s).toEqual({ commit: sha, status: 'N' })
    expect(problem(s)).toBe(`${sha.slice(0, 10)}: not signed`)
    expect(() => git(repo, ['verify-commit', sha], env())).toThrow()
  })

  it('reports a signed commit whose key we do not have as E, which still counts as signed', () => {
    const emptyHome = mkdtempSync('/tmp/gpg-')
    try {
      const [s] = signatures(repo, ['--grep=^signed$'], { ...env(), GNUPGHOME: emptyHome })
      expect(s.status).toBe('E')
      expect(problem(s)).toBeUndefined()
    } finally {
      spawnSync('gpgconf', ['--kill', 'all'], { env: { ...process.env, GNUPGHOME: emptyHome } })
      rmSync(emptyHome, { recursive: true, force: true })
    }
  })

  it('reports a commit whose content was changed after signing as bad (B)', () => {
    const sha = git(repo, ['log', '-1', '--format=%H', '--grep=^signed$'], env())
    const raw = git(repo, ['cat-file', 'commit', sha], env())
    const tampered = raw.replace(/\nsigned$/, '\nsigned (edited)')
    expect(tampered).not.toBe(raw)
    const fake = execFileSync('git', ['hash-object', '-t', 'commit', '-w', '--stdin', '--literally'], {
      cwd: repo,
      input: `${tampered}\n`,
      encoding: 'utf8',
      env: { ...process.env, ...env() }
    }).trim()
    const [s] = signatures(repo, ['-1', fake], env())
    expect(s.status).toBe('B')
    expect(problem(s)).toBe(`${fake.slice(0, 10)}: bad signature`)
  })

  it('checks every commit of a range, so one unsigned commit among signed ones is found', () => {
    const base = git(repo, ['rev-parse', 'HEAD'], env())
    commit('range-signed', true)
    const unsigned = commit('range-unsigned', false)
    commit('range-signed-2', true)
    const problems = signatures(repo, [`${base}..HEAD`], env()).map(problem).filter(Boolean)
    expect(problems).toEqual([`${unsigned.slice(0, 10)}: not signed`])
  })
})

// ---- this repository ----

// The branch's own commits: everything not already on the upstream default
// branch (earlier history was committed unsigned and isn't judged here).
function ownCommitRange(): string[] {
  for (const ref of ['github/main', 'origin/main', 'upstream/main']) {
    try {
      git(repoRoot, ['rev-parse', '--verify', '--quiet', ref])
      return [`${ref}..HEAD`]
    } catch {
      // try the next one
    }
  }
  return ['-1'] // no upstream to compare against: just the tip
}

const enforce = process.env.REQUIRE_SIGNED_COMMITS === '1'

describe.skipIf(!enforce)('commit signature: this branch (REQUIRE_SIGNED_COMMITS=1)', () => {
  it('has at least one commit to check', () => {
    expect(signatures(repoRoot, ownCommitRange()).length).toBeGreaterThan(0)
  })

  it('has every commit signed, with no bad, expired or revoked signature', () => {
    const problems = signatures(repoRoot, ownCommitRange())
      .map(problem)
      .filter((p): p is string => p !== undefined)
    expect(problems).toEqual([])
  })
})
