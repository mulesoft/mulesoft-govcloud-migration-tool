/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import AdmZip from 'adm-zip'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { rewriteZip, type ZipEdit } from '../zipRewrite'

let dir: string
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'zipstream-'))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

const keep: ZipEdit = async (entry) => ({ name: entry.name })

// Writes a zip with adm-zip and returns its path.
async function makeZip(name: string, files: [string, string | Buffer][], tweak?: (zip: AdmZip) => void): Promise<string> {
  const zip = new AdmZip()
  for (const [entry, content] of files) zip.addFile(entry, Buffer.isBuffer(content) ? content : Buffer.from(content))
  tweak?.(zip)
  const path = join(dir, name)
  zip.writeZip(path)
  return path
}

async function copy(source: string, edit: ZipEdit = keep): Promise<AdmZip> {
  const out = join(dir, 'out.zip')
  await rewriteZip(source, out, edit)
  return new AdmZip(out)
}

describe('rewriteZip: copying', () => {
  it('copies every entry, in order, with its content', async () => {
    const src = await makeZip('a.zip', [
      ['exchange.json', '{"a":1}'],
      ['src/main.raml', '#%RAML 1.0\n'.repeat(50)],
      ['z.txt', 'last']
    ])
    const zip = await copy(src)
    expect(zip.getEntries().map((e) => e.entryName)).toEqual(new AdmZip(src).getEntries().map((e) => e.entryName))
    expect(zip.getEntries()).toHaveLength(3)
    expect(zip.readAsText('exchange.json')).toBe('{"a":1}')
    expect(zip.readAsText('src/main.raml')).toBe('#%RAML 1.0\n'.repeat(50))
    expect(zip.test()).toBe(true)
  })

  it('copies unchanged entries as their original compressed bytes', async () => {
    const src = await makeZip('a.zip', [['big.txt', 'abcdefgh'.repeat(5000)]])
    const out = await copy(src)
    const original = new AdmZip(src).getEntry('big.txt')!
    const copied = out.getEntry('big.txt')!
    expect(copied.getCompressedData().equals(original.getCompressedData())).toBe(true)
    expect(copied.header.crc).toBe(original.header.crc)
    expect(copied.header.size).toBe(original.header.size)
  })

  it('copies a zip with no entries', async () => {
    const src = join(dir, 'empty.zip')
    new AdmZip().writeZip(src)
    const zip = await copy(src)
    expect(zip.getEntries()).toEqual([])
  })

  it('keeps empty files and directory entries', async () => {
    const src = await makeZip('d.zip', [
      ['exchange_modules/', ''],
      ['exchange_modules/empty.txt', ''],
      ['exchange_modules/a.txt', 'hi']
    ])
    const zip = await copy(src)
    // adm-zip sorts on write: whatever order the source has is the order the copy keeps
    expect(zip.getEntries().map((e) => e.entryName)).toEqual(new AdmZip(src).getEntries().map((e) => e.entryName))
    expect(zip.getEntries()).toHaveLength(3)
    expect(zip.getEntry('exchange_modules/')!.isDirectory).toBe(true)
    expect(zip.readAsText('exchange_modules/empty.txt')).toBe('')
    expect(zip.test()).toBe(true)
  })

  it('copies stored (uncompressed) entries', async () => {
    const src = await makeZip('stored.zip', [['plain.txt', 'stored']], (zip) => {
      zip.getEntry('plain.txt')!.header.method = 0
    })
    const zip = await copy(src)
    expect(zip.getEntry('plain.txt')!.header.method).toBe(0)
    expect(zip.readAsText('plain.txt')).toBe('stored')
  })

  it('carries binary content through byte for byte', async () => {
    const bytes = Buffer.from(Array.from({ length: 256 * 4 }, (_, i) => i % 256))
    const src = await makeZip('bin.zip', [['data.bin', bytes]])
    expect((await copy(src)).getEntry('data.bin')!.getData().equals(bytes)).toBe(true)
  })
})

describe('rewriteZip: editing', () => {
  it('writes changed content, re-compressed, and leaves the other entries alone', async () => {
    const src = await makeZip('a.zip', [
      ['a.txt', 'old'],
      ['b.txt', 'unchanged'.repeat(100)]
    ])
    const zip = await copy(src, async (entry) =>
      entry.name === 'a.txt' ? { name: entry.name, content: Buffer.from('new content '.repeat(200)) } : { name: entry.name }
    )
    expect(zip.readAsText('a.txt')).toBe('new content '.repeat(200))
    expect(zip.readAsText('b.txt')).toBe('unchanged'.repeat(100))
    expect(zip.getEntry('a.txt')!.header.compressedSize).toBeLessThan('new content '.repeat(200).length / 4)
    expect(zip.test()).toBe(true)
  })

  it('can write an empty replacement (content is empty, not "unchanged")', async () => {
    const src = await makeZip('a.zip', [['a.txt', 'something']])
    const zip = await copy(src, async (entry) => ({ name: entry.name, content: Buffer.alloc(0) }))
    expect(zip.readAsText('a.txt')).toBe('')
  })

  it('renames entries, with or without a content change', async () => {
    const src = await makeZip('a.zip', [
      ['old/one.txt', '1'],
      ['old/two.txt', '2']
    ])
    const zip = await copy(src, async (entry) =>
      entry.name === 'old/two.txt'
        ? { name: 'new/two.txt', content: Buffer.from('two') }
        : { name: entry.name.replace('old/', 'new/') }
    )
    expect(zip.getEntries().map((e) => e.entryName)).toEqual(['new/one.txt', 'new/two.txt'])
    expect(zip.readAsText('new/one.txt')).toBe('1')
    expect(zip.readAsText('new/two.txt')).toBe('two')
  })

  it('round-trips UTF-8 names, renamed or not', async () => {
    const src = await makeZip('u.zip', [['docs/résumé-日本語.md', 'x']])
    const kept = await copy(src)
    expect(kept.getEntries()[0].entryName).toBe('docs/résumé-日本語.md')
    const renamed = await copy(src, async (entry) => ({ name: `${entry.name}.bak`, content: Buffer.from('y') }))
    expect(renamed.getEntries()[0].entryName).toBe('docs/résumé-日本語.md.bak')
  })

  it('gives the edit the entry names as they are in the source, in order', async () => {
    const src = await makeZip('a.zip', [
      ['one', '1'],
      ['dir/', ''],
      ['dir/two', '2']
    ])
    const seen: string[] = []
    await copy(src, async (entry) => {
      seen.push(entry.name)
      return { name: entry.name }
    })
    expect(seen).toEqual(new AdmZip(src).getEntries().map((e) => e.entryName))
    expect([...seen].sort()).toEqual(['dir/', 'dir/two', 'one'])
  })

  it('read() inflates the entry, and handles stored entries too', async () => {
    const src = await makeZip(
      'a.zip',
      [
        ['deflated.txt', 'deflate me '.repeat(100)],
        ['stored.txt', 'as is']
      ],
      (zip) => {
        zip.getEntry('stored.txt')!.header.method = 0
      }
    )
    const read: Record<string, string> = {}
    await copy(src, async (entry) => {
      read[entry.name] = (await entry.read()).toString()
      return { name: entry.name }
    })
    expect(read).toEqual({ 'deflated.txt': 'deflate me '.repeat(100), 'stored.txt': 'as is' })
  })

  it('processes entries one at a time, in order', async () => {
    const src = await makeZip('a.zip', [
      ['a', '1'],
      ['b', '2'],
      ['c', '3']
    ])
    const log: string[] = []
    await copy(src, async (entry) => {
      log.push(`start ${entry.name}`)
      await new Promise((resolve) => setTimeout(resolve, 5))
      log.push(`end ${entry.name}`)
      return { name: entry.name }
    })
    expect(log).toEqual(['start a', 'end a', 'start b', 'end b', 'start c', 'end c'])
  })

  it('rejects with the error the edit threw', async () => {
    const src = await makeZip('a.zip', [['a.txt', 'a']])
    await expect(
      rewriteZip(src, join(dir, 'out.zip'), async () => {
        throw new Error('edit failed')
      })
    ).rejects.toThrow('edit failed')
  })
})

describe('rewriteZip: errors', () => {
  const out = (): string => join(dir, 'out.zip')

  it('rejects a file that is not a zip', async () => {
    const path = join(dir, 'notzip.zip')
    await writeFile(path, 'this is just some text, not a zip file at all')
    await expect(rewriteZip(path, out(), keep)).rejects.toThrow('not a zip file (no end-of-central-directory record)')
  })

  it('rejects an empty file', async () => {
    const path = join(dir, 'zero.zip')
    await writeFile(path, '')
    await expect(rewriteZip(path, out(), keep)).rejects.toThrow('not a zip file')
  })

  it('rejects a missing file', async () => {
    await expect(rewriteZip(join(dir, 'missing.zip'), out(), keep)).rejects.toThrow(/ENOENT/)
  })

  it('rejects a corrupt central directory', async () => {
    const path = await makeZip('corrupt.zip', [['a.txt', 'a']])
    const buf = await readFile(path)
    buf.writeUInt32LE(0xdeadbeef, buf.readUInt32LE(buf.length - 22 + 16)) // central directory signature
    await writeFile(path, buf)
    await expect(rewriteZip(path, out(), keep)).rejects.toThrow('corrupt zip central directory')
  })

  it('rejects a corrupt local header', async () => {
    const path = await makeZip('corrupt-local.zip', [['a.txt', 'a']])
    const buf = await readFile(path)
    buf.writeUInt32LE(0xdeadbeef, 0) // first local header
    await writeFile(path, buf)
    await expect(rewriteZip(path, out(), keep)).rejects.toThrow('corrupt zip local header')
  })

  it('rejects zip64 archives', async () => {
    const path = await makeZip('zip64.zip', [['a.txt', 'a']])
    const buf = await readFile(path)
    buf.writeUInt16LE(0xffff, buf.length - 22 + 10) // entry count marker
    await writeFile(path, buf)
    await expect(rewriteZip(path, out(), keep)).rejects.toThrow('zip64 archives are not supported')
  })

  it('rejects an unsupported compression method when the entry is read', async () => {
    const path = await makeZip('method.zip', [['a.txt', 'a']])
    const buf = await readFile(path)
    buf.writeUInt16LE(12, buf.readUInt32LE(buf.length - 22 + 16) + 10) // bzip2, in the central directory
    await writeFile(path, buf)
    await expect(
      rewriteZip(path, out(), async (entry) => {
        await entry.read()
        return { name: entry.name }
      })
    ).rejects.toThrow('unsupported zip compression method 12')
  })
})
