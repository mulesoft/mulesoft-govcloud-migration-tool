/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { rm } from 'node:fs/promises'

// Deleting temp files for Exchange publish (WINDOWS_COMPATIBILITY_PLAN.md §3).
// On Windows, antivirus can hold a freshly written file open for a moment, so
// a delete fails with EBUSY or EPERM. Retry those; never let a delete fail a step.

const LOCKED = new Set(['EBUSY', 'EPERM', 'EACCES', 'ENOTEMPTY'])
const WAITS_MS = [200, 400, 800, 1600]

// The text a result carries when files stay behind; followUpFor() looks for it.
export const LEFT_BEHIND = 'left behind'
// Result notes are joined with this.
export const NOTE_SEPARATOR = ' · '

export type RemoveResult = { ok: true } | { ok: false; code: string }

export interface RemoveDeps {
  rm?: (path: string, options: { recursive: boolean; force: true }) => Promise<void>
  sleep?: (ms: number) => Promise<void>
}

export async function removeWithRetry(path: string, options: { recursive?: boolean } = {}, deps: RemoveDeps = {}): Promise<RemoveResult> {
  const remove = deps.rm ?? rm
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
  for (let attempt = 0; ; attempt++) {
    try {
      await remove(path, { recursive: options.recursive ?? false, force: true })
      return { ok: true }
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code ?? 'UNKNOWN'
      if (!LOCKED.has(code) || attempt >= WAITS_MS.length) return { ok: false, code }
      await sleep(WAITS_MS[attempt])
    }
  }
}

// What to tell the user when a folder couldn't be deleted, worded for their OS.
export function leftoverMessage(path: string, platform: string): string {
  if (platform === 'win32') {
    return (
      `Temp files ${LEFT_BEHIND} at ${path}: something has them open, usually antivirus scanning. ` +
      `Close anything using them, then delete the folder in File Explorer, or run: rmdir /s /q "${path}". ` +
      'Restarting the tool also clears it.'
    )
  }
  return (
    `Temp files ${LEFT_BEHIND} at ${path}: something has them open. ` +
    `Delete the folder in your file manager, or run: rm -rf "${path}". Restarting the tool also clears it.`
  )
}

// The parts of a result message about leftover files, or null.
export function leftBehindNote(message: string | undefined): string | null {
  const parts = (message ?? '').split(NOTE_SEPARATOR).filter((p) => p.includes(LEFT_BEHIND))
  return parts.length > 0 ? parts.join(' ') : null
}
