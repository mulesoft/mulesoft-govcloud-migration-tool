/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

// Times are stored as ISO text; IPC records carry ISO strings. A Date passes through as ISO too.
export function iso(v: unknown): string {
  return v instanceof Date ? v.toISOString() : String(v)
}

export function isoOrNull(v: unknown): string | null {
  return v == null ? null : iso(v)
}
