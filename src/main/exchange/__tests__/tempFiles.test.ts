/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { describe, expect, it, vi } from 'vitest'
import { mkdtempSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { leftBehindNote, leftoverMessage, NOTE_SEPARATOR, removeWithRetry } from '../tempFiles'

const fail = (code: string): Error => Object.assign(new Error(code), { code })

describe('removeWithRetry', () => {
  it('retries a locked file and succeeds, waiting longer each time', async () => {
    const rm = vi.fn().mockRejectedValueOnce(fail('EBUSY')).mockRejectedValueOnce(fail('EPERM')).mockResolvedValue(undefined)
    const sleep = vi.fn().mockResolvedValue(undefined)
    await expect(removeWithRetry('/x', {}, { rm, sleep })).resolves.toEqual({ ok: true })
    expect(rm).toHaveBeenCalledTimes(3)
    expect(sleep.mock.calls.map((c) => c[0])).toEqual([200, 400])
  })

  it('gives up after 5 tries and returns the code without throwing', async () => {
    const rm = vi.fn().mockRejectedValue(fail('EBUSY'))
    const sleep = vi.fn().mockResolvedValue(undefined)
    await expect(removeWithRetry('/x', { recursive: true }, { rm, sleep })).resolves.toEqual({ ok: false, code: 'EBUSY' })
    expect(rm).toHaveBeenCalledTimes(5)
    expect(sleep.mock.calls.map((c) => c[0])).toEqual([200, 400, 800, 1600])
    expect(rm).toHaveBeenCalledWith('/x', { recursive: true, force: true })
  })

  it('does not retry an error that is not about a lock', async () => {
    const rm = vi.fn().mockRejectedValue(fail('EIO'))
    const sleep = vi.fn()
    await expect(removeWithRetry('/x', {}, { rm, sleep })).resolves.toEqual({ ok: false, code: 'EIO' })
    expect(rm).toHaveBeenCalledTimes(1)
    expect(sleep).not.toHaveBeenCalled()
  })

  it('really deletes a folder, and a missing one is fine', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'temp-files-'))
    writeFileSync(join(dir, 'a.jar'), 'x')
    await expect(removeWithRetry(dir, { recursive: true })).resolves.toEqual({ ok: true })
    expect(existsSync(dir)).toBe(false)
    await expect(removeWithRetry(dir, { recursive: true })).resolves.toEqual({ ok: true })
  })
})

describe('leftoverMessage', () => {
  it('Windows: names antivirus, File Explorer and rmdir', () => {
    const m = leftoverMessage('C:\\Temp\\govcloud-migration\\exchange\\a-1-x', 'win32')
    expect(m).toContain('left behind')
    expect(m).toContain('antivirus')
    expect(m).toContain('File Explorer')
    expect(m).toContain('rmdir /s /q "C:\\Temp\\govcloud-migration\\exchange\\a-1-x"')
    expect(m).toContain('Restarting the tool')
    expect(m).not.toContain('rm -rf')
  })

  it.each(['darwin', 'linux'])('%s: points at rm -rf, not Windows tools', (platform) => {
    const m = leftoverMessage('/tmp/govcloud-migration/exchange/a-1-x', platform)
    expect(m).toContain('left behind')
    expect(m).toContain('rm -rf "/tmp/govcloud-migration/exchange/a-1-x"')
    expect(m).not.toMatch(/antivirus|File Explorer|rmdir/)
  })

  it('has no note separator, so it stays one part of a result message', () => {
    expect(leftoverMessage('/x', 'win32')).not.toContain(NOTE_SEPARATOR)
    expect(leftoverMessage('/x', 'darwin')).not.toContain(NOTE_SEPARATOR)
  })
})

describe('leftBehindNote', () => {
  it('picks out only the leftover part of a result message', () => {
    const left = leftoverMessage('/x', 'darwin')
    const message = ['published to Acme', '2 dependency(ies)', left].join(NOTE_SEPARATOR)
    expect(leftBehindNote(message)).toBe(left)
  })

  it('is null when nothing was left behind', () => {
    expect(leftBehindNote('published to Acme · 3 tag(s) applied')).toBeNull()
    expect(leftBehindNote(undefined)).toBeNull()
  })
})
