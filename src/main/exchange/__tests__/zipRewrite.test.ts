/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import AdmZip from 'adm-zip'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { packageRewriter } from '../packageRewrite'
import { rewriteZip } from '../zipRewrite'

const SRC = 'source-org-id'
const TGT = 'target-org-id'
let dir: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'zip-rewrite-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

function sourceZip(): string {
  const zip = new AdmZip()
  zip.addFile('exchange.json', Buffer.from(JSON.stringify({ groupId: SRC, name: 'old', dependencies: [{ groupId: SRC, assetId: 'd', version: '1' }] })))
  zip.addFile(`exchange_modules/${SRC}/lib/1.0.0/lib.raml`, Buffer.from(`uses: ${SRC}/lib`))
  zip.addFile('docs/readme.txt', Buffer.from('nothing to change'))
  // binary: never inflated, so its bytes stay as they are even with the id inside
  zip.addFile('repository/nested.jar', Buffer.concat([Buffer.from([0, 1, 2]), Buffer.from(SRC)]))
  const path = join(dir, 'in.zip')
  zip.writeZip(path)
  return path
}

describe('rewriteZip + packageRewriter (streamed, one entry at a time)', () => {
  it('rewrites exchange.json, text and paths; copies the rest as it is', async () => {
    const out = join(dir, 'out.zip')
    const rewriter = packageRewriter(TGT, new Map([[SRC, TGT]]), new Set([SRC]), { name: 'new' })
    await rewriteZip(sourceZip(), out, rewriter.edit)
    const result = rewriter.result()

    const zip = new AdmZip(out)
    const text = (name: string): string => zip.readAsText(name)
    expect(JSON.parse(text('exchange.json'))).toMatchObject({ groupId: TGT, name: 'new', dependencies: [{ groupId: TGT }] })
    expect(text(`exchange_modules/${TGT}/lib/1.0.0/lib.raml`)).toBe(`uses: ${TGT}/lib`)
    expect(zip.getEntry(`exchange_modules/${SRC}/lib/1.0.0/lib.raml`)).toBeNull()
    expect(text('docs/readme.txt')).toBe('nothing to change')
    expect(zip.getEntry('repository/nested.jar')!.getData().subarray(3).toString()).toBe(SRC)
    expect(result.changed).toBe(true)
    expect(result.changes.map((c) => c.file).sort()).toEqual(['exchange.json', `exchange_modules/${SRC}/lib/1.0.0/lib.raml`])
  })

  it('a zip with nothing to change: changed is false and the copy is still a valid zip', async () => {
    const out = join(dir, 'out.zip')
    // published to its own group, no ids mapped: nothing to edit
    const rewriter = packageRewriter(SRC, new Map([['other', 'other2']]), new Set(), {})
    await rewriteZip(sourceZip(), out, rewriter.edit)
    expect(rewriter.result().changed).toBe(false)
    expect(new AdmZip(out).readAsText('docs/readme.txt')).toBe('nothing to change')
  })
})
