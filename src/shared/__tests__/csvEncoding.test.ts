/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { describe, expect, it } from 'vitest'
import { CSV_BOM, DEFAULT_CSV_ENCODING, encodeDownload, isCsvEncoding } from '../csvEncoding'

const CSV = 'name,note\n"José, 日本",ok'

describe('encodeDownload', () => {
  it('defaults to the BOM', () => {
    expect(DEFAULT_CSV_ENCODING).toBe('bom')
  })

  it('puts the UTF-8 marker (EF BB BF) first for a CSV', () => {
    const bytes = Buffer.from(encodeDownload('text/csv', CSV, 'bom'), 'utf8')
    expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf])
    // Nothing else changes: the rest decodes to the same text.
    expect(bytes.subarray(3).toString('utf8')).toBe(CSV)
  })

  it('leaves a CSV alone for plain UTF-8', () => {
    expect(encodeDownload('text/csv', CSV, 'utf8')).toBe(CSV)
  })

  it('never touches JSON or JSONL', () => {
    expect(encodeDownload('application/json', '{"a":1}', 'bom')).toBe('{"a":1}')
    expect(encodeDownload('application/x-ndjson', '{"a":1}\n', 'bom')).toBe('{"a":1}\n')
  })

  it('does not add a second marker', () => {
    expect(encodeDownload('text/csv', CSV_BOM + CSV, 'bom')).toBe(CSV_BOM + CSV)
  })
})

describe('isCsvEncoding', () => {
  it('accepts only the two choices', () => {
    expect(isCsvEncoding('bom')).toBe(true)
    expect(isCsvEncoding('utf8')).toBe(true)
    expect(isCsvEncoding('latin1')).toBe(false)
    expect(isCsvEncoding(null)).toBe(false)
  })
})
