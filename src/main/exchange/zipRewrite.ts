/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

// Minimal zip rewrite for the Exchange "prepare" step (EXCHANGE_PLAN.md),
// using only node:zlib — no zip dependency. Streams file to file, one entry at
// a time: only the central directory and the entry being edited are held in
// memory. An entry the edit leaves as it is (renamed or not) is copied as its
// original compressed bytes, without inflating or deflating it. Zip64
// archives are not supported (Exchange files are capped at 500 MB).

import { open, type FileHandle } from 'node:fs/promises'
import { promisify } from 'node:util'
import { deflateRaw, inflateRaw } from 'node:zlib'

const inflateAsync = promisify(inflateRaw)
const deflateAsync = promisify(deflateRaw)

const EOCD_SIG = 0x06054b50
const CENTRAL_SIG = 0x02014b50
const LOCAL_SIG = 0x04034b50
const COPY_CHUNK = 1024 * 1024

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

function crc32(buf: Buffer): number {
  let crc = 0xffffffff
  for (const byte of buf) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

interface Entry {
  name: Buffer
  flags: number
  method: number
  time: number
  date: number
  crc: number
  compressedSize: number
  size: number
  localOffset: number
}

async function readAt(fh: FileHandle, position: number, length: number): Promise<Buffer> {
  const buf = Buffer.alloc(length)
  const { bytesRead } = await fh.read(buf, 0, length, position)
  if (bytesRead !== length) throw new Error('corrupt zip (unexpected end of file)')
  return buf
}

// The central directory only — never the entries' data.
async function readEntries(fh: FileHandle): Promise<Entry[]> {
  const { size: fileSize } = await fh.stat()
  const tailLength = Math.min(fileSize, 65557)
  const tail = await readAt(fh, fileSize - tailLength, tailLength)
  let eocd = -1
  for (let i = tail.length - 22; i >= 0; i--) {
    if (tail.readUInt32LE(i) === EOCD_SIG) {
      eocd = i
      break
    }
  }
  if (eocd === -1) throw new Error('not a zip file (no end-of-central-directory record)')
  const count = tail.readUInt16LE(eocd + 10)
  const dirSize = tail.readUInt32LE(eocd + 12)
  const dirOffset = tail.readUInt32LE(eocd + 16)
  if (count === 0xffff || dirOffset === 0xffffffff) throw new Error('zip64 archives are not supported')

  const dir = await readAt(fh, dirOffset, dirSize)
  const entries: Entry[] = []
  let offset = 0
  for (let i = 0; i < count; i++) {
    if (dir.readUInt32LE(offset) !== CENTRAL_SIG) throw new Error('corrupt zip central directory')
    const nameLength = dir.readUInt16LE(offset + 28)
    entries.push({
      flags: dir.readUInt16LE(offset + 8),
      method: dir.readUInt16LE(offset + 10),
      time: dir.readUInt16LE(offset + 12),
      date: dir.readUInt16LE(offset + 14),
      crc: dir.readUInt32LE(offset + 16),
      compressedSize: dir.readUInt32LE(offset + 20),
      size: dir.readUInt32LE(offset + 24),
      localOffset: dir.readUInt32LE(offset + 42),
      name: Buffer.from(dir.subarray(offset + 46, offset + 46 + nameLength))
    })
    offset += 46 + nameLength + dir.readUInt16LE(offset + 30) + dir.readUInt16LE(offset + 32)
  }
  return entries
}

// Where an entry's compressed bytes start (after its local header).
async function dataStart(fh: FileHandle, e: Entry): Promise<number> {
  const local = await readAt(fh, e.localOffset, 30)
  if (local.readUInt32LE(0) !== LOCAL_SIG) throw new Error('corrupt zip local header')
  return e.localOffset + 30 + local.readUInt16LE(26) + local.readUInt16LE(28)
}

function localHeader(e: Entry): Buffer {
  const local = Buffer.alloc(30)
  local.writeUInt32LE(LOCAL_SIG, 0)
  local.writeUInt16LE(20, 4) // version needed
  local.writeUInt16LE(e.flags, 6)
  local.writeUInt16LE(e.method, 8)
  local.writeUInt16LE(e.time, 10)
  local.writeUInt16LE(e.date, 12)
  local.writeUInt32LE(e.crc, 14)
  local.writeUInt32LE(e.compressedSize, 18)
  local.writeUInt32LE(e.size, 22)
  local.writeUInt16LE(e.name.length, 26)
  local.writeUInt16LE(0, 28)
  return local
}

function centralHeader(e: Entry, offset: number): Buffer {
  const central = Buffer.alloc(46)
  central.writeUInt32LE(CENTRAL_SIG, 0)
  central.writeUInt16LE(20, 4) // version made by
  central.writeUInt16LE(20, 6)
  central.writeUInt16LE(e.flags, 8)
  central.writeUInt16LE(e.method, 10)
  central.writeUInt16LE(e.time, 12)
  central.writeUInt16LE(e.date, 14)
  central.writeUInt32LE(e.crc, 16)
  central.writeUInt32LE(e.compressedSize, 20)
  central.writeUInt32LE(e.size, 24)
  central.writeUInt16LE(e.name.length, 28)
  central.writeUInt32LE(offset, 42)
  return central
}

// One entry as the edit sees it. `read()` inflates its content (only call it
// for an entry that may be text).
export interface ZipEntry {
  name: string
  read: () => Promise<Buffer>
}

// The entry's name in the new zip, and its new content (undefined = unchanged).
export type ZipEdit = (entry: ZipEntry) => Promise<{ name: string; content?: Buffer }>

// Writes `destination`: every entry of `source`, in order, through `edit`.
export async function rewriteZip(source: string, destination: string, edit: ZipEdit): Promise<void> {
  const src = await open(source, 'r')
  let out: FileHandle | undefined
  try {
    const entries = await readEntries(src)
    out = await open(destination, 'w')
    const centrals: Buffer[] = []
    let position = 0
    const write = async (buf: Buffer): Promise<void> => {
      await out!.write(buf, 0, buf.length, position)
      position += buf.length
    }

    for (const e of entries) {
      const start = await dataStart(src, e)
      const read = async (): Promise<Buffer> => {
        const data = await readAt(src, start, e.compressedSize)
        if (e.method === 0) return data
        if (e.method === 8) return inflateAsync(data)
        throw new Error(`unsupported zip compression method ${e.method}`)
      }
      const result = await edit({ name: e.name.toString('utf8'), read })
      const name = Buffer.from(result.name, 'utf8')
      const offset = position

      if (result.content === undefined) {
        // Unchanged: the original compressed bytes, copied in chunks. Bit 3
        // (sizes in a trailing data descriptor) is dropped — they're in the header.
        const copy: Entry = { ...e, name, flags: (e.flags & ~0x0008) | 0x0800 }
        await write(localHeader(copy))
        await write(name)
        for (let done = 0; done < e.compressedSize; ) {
          const chunk = await readAt(src, start + done, Math.min(COPY_CHUNK, e.compressedSize - done))
          await write(chunk)
          done += chunk.length
        }
        centrals.push(centralHeader(copy, offset), name)
      } else {
        const data = await deflateAsync(result.content)
        const edited: Entry = {
          ...e,
          name,
          flags: 0x0800, // UTF-8 names, no data descriptor
          method: 8,
          crc: crc32(result.content),
          compressedSize: data.length,
          size: result.content.length
        }
        await write(localHeader(edited))
        await write(name)
        await write(data)
        centrals.push(centralHeader(edited, offset), name)
      }
    }

    const centralDir = Buffer.concat(centrals)
    const eocd = Buffer.alloc(22)
    eocd.writeUInt32LE(EOCD_SIG, 0)
    eocd.writeUInt16LE(entries.length, 8)
    eocd.writeUInt16LE(entries.length, 10)
    eocd.writeUInt32LE(centralDir.length, 12)
    eocd.writeUInt32LE(position, 16)
    await write(centralDir)
    await write(eocd)
  } finally {
    await src.close()
    await out?.close()
  }
}
