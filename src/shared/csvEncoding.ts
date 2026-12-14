/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

// How CSV downloads are encoded (WINDOWS_COMPATIBILITY_PLAN.md §4). Excel reads a
// CSV without a byte-order mark as ANSI, so non-ASCII names come out garbled.
// 'bom' puts the three-byte UTF-8 marker first; 'utf8' leaves the CSV as is.

export type CsvEncoding = 'bom' | 'utf8'
export const DEFAULT_CSV_ENCODING: CsvEncoding = 'bom'
export const CSV_BOM = '﻿'

export function isCsvEncoding(v: unknown): v is CsvEncoding {
  return v === 'bom' || v === 'utf8'
}

// Only CSV gets the marker; JSON and JSONL never do.
export function encodeDownload(type: string, body: string, encoding: CsvEncoding): string {
  if (type !== 'text/csv' || encoding !== 'bom' || body.startsWith(CSV_BOM)) return body
  return CSV_BOM + body
}
