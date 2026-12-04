/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { app } from 'electron'
import { mkdirSync, writeFileSync } from 'fs'
import { join } from 'path'
import { logError, logInfo } from '../logging/logger'

// Saves the raw response of a network API call (or the failed attempts) so an unverified
// endpoint can be checked against what the org actually returned. Written to
// <userData>/network-raw/<name>.json, overwritten on each Discover.
// Key material never reaches disk: any field named like a secret, key or certificate body
// has its value replaced with "[redacted]" (the structure is kept).

const SECRETISH = /(secret|password|passphrase|private.?key|pre.?shared|psk|token|certificate$|^key$|pem)/i

export function redact(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(redact)
  if (v && typeof v === 'object') {
    return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, SECRETISH.test(k) ? '[redacted]' : redact(x)]))
  }
  return v
}

export function rawDumpDir(): string {
  return join(app.getPath('userData'), 'network-raw')
}

export function saveRaw(name: string, content: { path?: string; body?: unknown; failed?: string[] }): void {
  try {
    const dir = rawDumpDir()
    mkdirSync(dir, { recursive: true })
    const file = join(dir, `${name.replace(/[^\w.-]+/g, '_')}.json`)
    writeFileSync(file, JSON.stringify({ savedAt: new Date().toISOString(), ...content, body: redact(content.body) }, null, 2))
    logInfo(`Network raw response saved: ${file}`)
  } catch (err) {
    logError(`Network raw response not saved: ${(err as Error).message}`)
  }
}
