/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { describe, expect, it } from 'vitest'
import { packageRewriter, rewriteText, type PackageRewrite } from '../packageRewrite'

const SRC = '11111111-aaaa-4aaa-8aaa-111111111111'
const TGT = '22222222-bbbb-4bbb-8bbb-222222222222'
const OTHER_SRC = '33333333-cccc-4ccc-8ccc-333333333333'
const MULESOFT = '68ef9520-24e9-4cf2-b2f5-620025690913' // global asset group: never mapped

interface Out {
  name: string
  // undefined = the edit left the entry unchanged
  content?: Buffer
}

const file = (name: string, content: string | Buffer): { name: string; content: Buffer } => ({
  name,
  content: Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8')
})

// Drives the rewriter the way rewriteZip does: one entry at a time, `read`
// handing back the entry's content. Returns what each entry became.
async function run(
  files: { name: string; content: Buffer }[],
  mapping: Map<string, string>,
  sourceOrgIds: Set<string>,
  rootFields: Record<string, string> = {},
  targetGroupId = TGT
): Promise<{ out: Out[]; result: PackageRewrite; reads: string[] }> {
  const rewriter = packageRewriter(targetGroupId, mapping, sourceOrgIds, rootFields)
  const out: Out[] = []
  const reads: string[] = []
  for (const f of files) {
    out.push(
      await rewriter.edit({
        name: f.name,
        read: async () => {
          reads.push(f.name)
          return f.content
        }
      })
    )
  }
  return { out, result: rewriter.result(), reads }
}

const text = (o: Out | undefined): string => o?.content?.toString('utf8') ?? ''
const json = (o: Out | undefined): Record<string, unknown> => JSON.parse(text(o)) as Record<string, unknown>

const mapping = new Map([[SRC, TGT]])
const srcIds = new Set([SRC])

describe('packageRewriter: root exchange.json', () => {
  it('sets groupId and organizationId to the publish business group, whatever they were', async () => {
    const { out, result } = await run(
      [file('exchange.json', JSON.stringify({ groupId: SRC, organizationId: OTHER_SRC, assetId: 'a', version: '1.0.0' }))],
      mapping,
      srcIds
    )
    expect(json(out[0])).toMatchObject({ groupId: TGT, organizationId: TGT, assetId: 'a', version: '1.0.0' })
    expect(result.changed).toBe(true)
    expect(result.changes).toEqual([
      { file: 'exchange.json', changes: [`groupId: ${SRC} -> ${TGT}`, `organizationId: ${OTHER_SRC} -> ${TGT}`] }
    ])
  })

  it('applies the publish-form fields only when the key exists as a string and differs', async () => {
    const { out, result } = await run(
      [file('exchange.json', JSON.stringify({ groupId: TGT, name: 'Old name', main: 'api.raml', apiVersion: 'v1' }))],
      mapping,
      srcIds,
      { name: 'New name', main: 'api.raml', apiVersion: 'v2', classifier: 'raml' }
    )
    expect(json(out[0])).toMatchObject({ name: 'New name', main: 'api.raml', apiVersion: 'v2' })
    expect(json(out[0])).not.toHaveProperty('classifier')
    expect(result.changes[0].changes).toEqual(['name: Old name -> New name', 'apiVersion: v1 -> v2'])
  })

  it('does not apply the publish-form fields to nested exchange.json files', async () => {
    const { out } = await run(
      [file('exchange_modules/dep/exchange.json', JSON.stringify({ groupId: TGT, name: 'keep' }))],
      mapping,
      srcIds,
      { name: 'Root name' }
    )
    expect(out[0].content).toBeUndefined()
  })

  it('maps dependency group ids through the table and leaves other fields alone', async () => {
    const { out, result } = await run(
      [file('exchange.json', JSON.stringify({ groupId: TGT, dependencies: [{ groupId: SRC, assetId: 'dep', version: '2.0.0', extra: true }] }))],
      mapping,
      srcIds
    )
    expect((json(out[0]).dependencies as unknown[])[0]).toEqual({ groupId: TGT, assetId: 'dep', version: '2.0.0', extra: true })
    expect(result.changes[0].changes).toContain(`dependency dep 2.0.0: groupId ${SRC} -> ${TGT}`)
    expect(result.unmappedDependencies).toEqual([])
  })

  it('reports dependencies whose group is not in the mapping (e.g. MuleSoft-provided)', async () => {
    const { result } = await run(
      [file('exchange.json', JSON.stringify({ groupId: TGT, dependencies: [{ groupId: MULESOFT, assetId: 'core', version: '1.2.3' }] }))],
      mapping,
      srcIds
    )
    expect(result.unmappedDependencies).toEqual([{ groupId: MULESOFT, assetId: 'core', version: '1.2.3', file: 'exchange.json' }])
    expect(result.changed).toBe(false)
  })

  it('skips dependencies without a string groupId', async () => {
    const { result } = await run(
      [file('exchange.json', JSON.stringify({ groupId: TGT, dependencies: [{ assetId: 'x' }, { groupId: 5, assetId: 'y' }] }))],
      mapping,
      srcIds
    )
    expect(result.unmappedDependencies).toEqual([])
    expect(result.changed).toBe(false)
  })

  it('leaves a root exchange.json that already matches unchanged (and never re-serialises it)', async () => {
    const original = `{"groupId":"${TGT}","organizationId":"${TGT}"}` // compact, so any re-serialisation would show
    const { out, result } = await run([file('exchange.json', original)], mapping, srcIds)
    expect(out[0].content).toBeUndefined()
    expect(result.changed).toBe(false)
    expect(result.changes).toEqual([])
  })

  it('pretty-prints with 2 spaces when it does edit', async () => {
    const { out } = await run([file('exchange.json', `{"groupId":"${SRC}"}`)], mapping, srcIds)
    expect(text(out[0])).toBe(`{\n  "groupId": "${TGT}"\n}`)
  })

  it('falls back to text replacement when the JSON is invalid', async () => {
    const { out, result } = await run([file('exchange.json', `{ not json ${SRC}`)], mapping, srcIds)
    expect(text(out[0])).toBe(`{ not json ${TGT}`)
    expect(result.changes[0].changes[0]).toBe('exchange.json is not valid JSON — text replacement only')
    expect(result.changes[0].changes).toContain(`text: ${SRC} -> ${TGT} (1×)`)
  })
})

describe('packageRewriter: nested exchange.json', () => {
  it('maps (rather than overrides) group ids of a bundled dependency', async () => {
    const { out } = await run(
      [file(`exchange_modules/${SRC}/dep/1.0.0/exchange.json`, JSON.stringify({ groupId: SRC, organizationId: SRC, name: 'keep' }))],
      mapping,
      srcIds,
      { name: 'Root name' }
    )
    expect(out[0].name).toBe(`exchange_modules/${TGT}/dep/1.0.0/exchange.json`)
    expect(json(out[0])).toMatchObject({ groupId: TGT, organizationId: TGT, name: 'keep' })
  })

  it('leaves an unmapped nested group id untouched', async () => {
    const { out } = await run([file('exchange_modules/x/exchange.json', JSON.stringify({ groupId: MULESOFT }))], mapping, srcIds)
    expect(out[0].content).toBeUndefined()
  })

  it('reports unmapped dependencies with the nested file path', async () => {
    const { result } = await run(
      [file('sub/exchange.json', JSON.stringify({ dependencies: [{ groupId: MULESOFT, assetId: 'a', version: '1' }] }))],
      mapping,
      srcIds
    )
    expect(result.unmappedDependencies[0].file).toBe('sub/exchange.json')
  })
})

describe('packageRewriter: renaming and text replacement', () => {
  it('renames path segments equal to a mapped id, and nothing else', async () => {
    const { out, result } = await run(
      [
        file(`META-INF/maven/${SRC}/asset/pom.xml`, '<project/>'),
        file(`repository/${SRC}/asset/1.0.0/asset-1.0.0.raml`, '#%RAML 1.0'),
        file(`prefix-${SRC}/keep.txt`, 'x') // only whole segments are renamed
      ],
      mapping,
      srcIds
    )
    expect(out.map((o) => o.name)).toEqual([
      `META-INF/maven/${TGT}/asset/pom.xml`,
      `repository/${TGT}/asset/1.0.0/asset-1.0.0.raml`,
      `prefix-${SRC}/keep.txt`
    ])
    expect(result.changes[0]).toEqual({ file: `META-INF/maven/${SRC}/asset/pom.xml`, renamedTo: `META-INF/maven/${TGT}/asset/pom.xml`, changes: [] })
    // a rename alone doesn't touch the content
    expect(out[0].content).toBeUndefined()
  })

  it('keeps directory entries as directories, without reading them', async () => {
    const { out, reads } = await run([file(`exchange_modules/${SRC}/`, '')], mapping, srcIds)
    expect(out[0].name).toBe(`exchange_modules/${TGT}/`)
    expect(reads).toEqual([])
  })

  it('replaces mapped ids in text files and counts the occurrences', async () => {
    const pom = `<groupId>${SRC}</groupId>\n<dep>${SRC}</dep>\n<x>${SRC}</x>`
    const { out, result } = await run([file('pom.xml', pom)], mapping, srcIds)
    expect(text(out[0])).toBe(pom.split(SRC).join(TGT))
    expect(result.changes[0].changes).toEqual([`text: ${SRC} -> ${TGT} (3×)`])
  })

  it('leaves a text file with no mapped ids unchanged', async () => {
    const { out, result } = await run([file('notes.txt', 'nothing to see')], mapping, srcIds)
    expect(out[0]).toEqual({ name: 'notes.txt', content: undefined })
    expect(result.changed).toBe(false)
  })

  it('never reads binary files by extension, even if they would contain the id', async () => {
    const names = ['lib/thing.class', 'repository/nested.jar', 'a.ZIP', 'img/logo.PNG', 'fonts/x.woff2', 'doc.pdf']
    const { out, reads, result } = await run(
      names.map((n) => file(n, Buffer.concat([Buffer.from([1, 2]), Buffer.from(SRC)]))),
      mapping,
      srcIds
    )
    expect(reads).toEqual([])
    expect(out.every((o) => o.content === undefined)).toBe(true)
    expect(result.changed).toBe(false)
    expect(result.warnings).toEqual([])
  })

  it('still renames a binary entry whose path contains a mapped id', async () => {
    const { out } = await run([file(`repository/${SRC}/lib.jar`, Buffer.from([0, 1]))], mapping, srcIds)
    expect(out[0]).toEqual({ name: `repository/${TGT}/lib.jar`, content: undefined })
  })

  it('treats a NUL byte or invalid UTF-8 as binary: read, but left alone', async () => {
    const withNul = Buffer.concat([Buffer.from(SRC), Buffer.from([0])])
    const badUtf8 = Buffer.concat([Buffer.from(SRC), Buffer.from([0xc3, 0x28])])
    const { out, reads, result } = await run([file('a.dat', withNul), file('b.dat', badUtf8)], mapping, srcIds)
    expect(reads).toEqual(['a.dat', 'b.dat'])
    expect(out.every((o) => o.content === undefined)).toBe(true)
    expect(result.changed).toBe(false)
  })

  it('ignores identity mappings (a group mapped to itself)', async () => {
    const same = new Map([[SRC, SRC]])
    const { out, result } = await run([file(`${SRC}/a.txt`, SRC)], same, new Set([SRC]), {}, SRC)
    expect(result.changed).toBe(false)
    expect(out[0]).toEqual({ name: `${SRC}/a.txt`, content: undefined })
  })

  it('applies several mappings', async () => {
    const other = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'
    const multi = new Map([
      [SRC, TGT],
      [OTHER_SRC, other]
    ])
    const { out, result } = await run([file('a.txt', `${SRC} ${OTHER_SRC}`)], multi, new Set(multi.keys()))
    expect(text(out[0])).toBe(`${TGT} ${other}`)
    expect(result.changes[0].changes).toHaveLength(2)
  })
})

describe('packageRewriter: warnings for unmapped source business groups', () => {
  it('warns for every file that mentions a source id with no mapping', async () => {
    const { out, result } = await run(
      [file('a.txt', `owner ${OTHER_SRC}`), file('b.txt', 'clean'), file('c/d.raml', OTHER_SRC)],
      mapping,
      new Set([SRC, OTHER_SRC])
    )
    expect(result.warnings).toEqual([
      `a.txt: source business group ${OTHER_SRC} is not mapped — left as-is`,
      `c/d.raml: source business group ${OTHER_SRC} is not mapped — left as-is`
    ])
    expect(out[0].content).toBeUndefined()
  })

  it('does not warn about ids that are mapped', async () => {
    expect((await run([file('a.txt', SRC)], mapping, srcIds)).result.warnings).toEqual([])
  })
})

describe('packageRewriter: result()', () => {
  it('accumulates across entries, in order', async () => {
    const { result } = await run(
      [file('a.txt', SRC), file('untouched.txt', 'x'), file(`${SRC}/b.txt`, 'y')],
      mapping,
      srcIds
    )
    expect(result.changed).toBe(true)
    expect(result.changes.map((c) => c.file)).toEqual(['a.txt', `${SRC}/b.txt`])
  })

  it('is empty before any entry has been through it', () => {
    expect(packageRewriter(TGT, mapping, srcIds).result()).toEqual({ changed: false, changes: [], unmappedDependencies: [], warnings: [] })
  })
})

describe('rewriteText', () => {
  it('replaces mapped ids in a text file', () => {
    const r = rewriteText(Buffer.from(`id: ${SRC}\nagain: ${SRC}`), mapping, srcIds, 'api.yaml')
    expect(r.content.toString()).toBe(`id: ${TGT}\nagain: ${TGT}`)
    expect(r.changed).toBe(true)
    expect(r.changes).toEqual([`text: ${SRC} -> ${TGT} (2×)`])
    expect(r.warnings).toEqual([])
  })

  it('returns the same buffer when nothing changed', () => {
    const input = Buffer.from('unchanged')
    const r = rewriteText(input, mapping, srcIds, 'a.txt')
    expect(r.content).toBe(input)
    expect(r).toMatchObject({ changed: false, changes: [], warnings: [] })
  })

  it('sends binary content as-is with an explanatory note', () => {
    const bin = Buffer.from([0x50, 0x4b, 0, 0, 1])
    const r = rewriteText(bin, mapping, srcIds, 'x.jar')
    expect(r.content).toBe(bin)
    expect(r).toMatchObject({ changed: false, changes: ['binary — sent as-is'], warnings: [] })
  })

  it('warns, naming the file, about a source group that has no mapping', () => {
    const r = rewriteText(Buffer.from(`${OTHER_SRC} and ${SRC}`), mapping, new Set([SRC, OTHER_SRC]), 'pom.xml')
    expect(r.warnings).toEqual([`pom.xml: source business group ${OTHER_SRC} is not mapped — left as-is`])
    expect(r.content.toString()).toBe(`${OTHER_SRC} and ${TGT}`)
  })
})
