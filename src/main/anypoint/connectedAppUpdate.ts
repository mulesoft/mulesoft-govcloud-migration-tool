/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

// Updating a connected app that already exists in the target (F112). Confirmed
// by browser HAR: PATCH .../connectedApplications/{clientId} with the whole app
// (client_name, grant_types, redirect_uris, scopes, public_keys, audience,
// enabled, the URIs) answers 200. The UI also sends client_secret; this tool
// never has it (stripped on read) and never sends it.

const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined)
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])
const sameSet = (a: string[], b: string[]): boolean => a.length === b.length && a.every((x) => b.includes(x))

export interface ConnectedAppUpdate {
  // undefined when the target already matches: nothing to send.
  body?: Record<string, unknown>
  scopesAdded: string[]
  // Scopes the target has and the source doesn't: kept, never removed.
  scopesKept: string[]
  // "grant types: a, b → a, c", one line per field that changes.
  changes: string[]
}

// `sendableScopes` are the source's flat scopes less the ones the target doesn't have (Design Center).
// Scopes are added, never removed; grant types, redirect URIs, audience and enabled follow the source.
export function connectedAppUpdate(
  name: string,
  source: Record<string, unknown>,
  target: Record<string, unknown>,
  sendableScopes: string[]
): ConnectedAppUpdate {
  const targetScopes = strings(target.scopes)
  const scopesAdded = sendableScopes.filter((s) => !targetScopes.includes(s))
  const scopesKept = targetScopes.filter((s) => !sendableScopes.includes(s))

  const changes: string[] = []
  const list = (v: string[]): string => (v.length ? v.join(', ') : 'none')
  const pickList = (key: string, label: string): string[] => {
    const from = strings(target[key])
    const to = Array.isArray(source[key]) ? strings(source[key]) : from
    if (!sameSet(from, to)) changes.push(`${label}: ${list(from)} → ${list(to)}`)
    return to
  }
  const grantTypes = pickList('grant_types', 'grant types')
  const redirectUris = pickList('redirect_uris', 'redirect URIs')

  const audience = str(source.audience) ?? str(target.audience) ?? 'internal'
  if (str(target.audience) && audience !== target.audience) changes.push(`audience: ${target.audience} → ${audience}`)
  const enabled = typeof source.enabled === 'boolean' ? source.enabled : target.enabled !== false
  if (typeof target.enabled === 'boolean' && enabled !== target.enabled) changes.push(`enabled: ${target.enabled} → ${enabled}`)

  if (scopesAdded.length === 0 && changes.length === 0) return { scopesAdded, scopesKept, changes }

  // Keys are kept as the target has them (whatever their shape); the source's only fill an empty list.
  const keys = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
  const body: Record<string, unknown> = {
    client_name: str(target.client_name) ?? name,
    grant_types: grantTypes,
    redirect_uris: redirectUris,
    scopes: [...targetScopes, ...scopesAdded],
    public_keys: keys(target.public_keys).length ? keys(target.public_keys) : keys(source.public_keys),
    audience,
    ...(str(target.client_id) ? { client_id: target.client_id } : {}),
    enabled
  }
  for (const key of ['client_uri', 'policy_uri', 'tos_uri']) {
    const v = str(target[key]) ?? str(source[key])
    if (v) body[key] = v
  }
  return { body, scopesAdded, scopesKept, changes }
}
