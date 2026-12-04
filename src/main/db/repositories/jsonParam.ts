/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

// node:sqlite binds only scalars, so JSON columns are serialized here rather
// than passed through as `unknown`.
export function jsonParam(value: unknown): string | null {
  return value === undefined || value === null ? null : JSON.stringify(value)
}

// SQLite returns JSON columns as text. Call this at
// every JSON read site. A value that is already parsed passes through unchanged.
export function parseJson<T = unknown>(value: unknown): T | null {
  if (value === undefined || value === null) return null
  return (typeof value === 'string' ? JSON.parse(value) : value) as T
}
