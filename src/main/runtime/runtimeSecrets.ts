/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

// Protected property values for the Runtime Manager Plan (§9.1 W7-3): held in
// main's memory only, per wave and app. Never written to the database, logs or plan
// params, never sent back to the renderer (only their names); gone after a
// restart, so they are asked for again.

const values = new Map<string, Map<string, string>>()
const keyOf = (waveId: number, objectId: string): string => `${waveId}|${objectId}`

// Sets or clears (empty value) some of an app's values; returns the names now held.
export function setSecureValues(waveId: number, objectId: string, entries: Record<string, string>): string[] {
  const key = keyOf(waveId, objectId)
  const held = values.get(key) ?? new Map<string, string>()
  for (const [name, value] of Object.entries(entries)) {
    if (value === '') held.delete(name)
    else held.set(name, value)
  }
  if (held.size === 0) values.delete(key)
  else values.set(key, held)
  return [...held.keys()].sort()
}

// objectId → the names held, for one wave.
export function secureNames(waveId: number): Record<string, string[]> {
  const out: Record<string, string[]> = {}
  const prefix = `${waveId}|`
  for (const [key, held] of values) {
    if (key.startsWith(prefix)) out[key.slice(prefix.length)] = [...held.keys()].sort()
  }
  return out
}

// For Execute (W-7b3), in main only.
export function secureValues(waveId: number, objectId: string): Record<string, string> {
  return Object.fromEntries(values.get(keyOf(waveId, objectId)) ?? [])
}
