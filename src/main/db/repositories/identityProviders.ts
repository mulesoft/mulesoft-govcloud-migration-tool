/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { query, transaction, type Row } from '../db'
import { parseJson } from './jsonParam'
import type { IdentityProvider, IdentityProviderLinkRow, UserAccess } from '../../../shared/workspaceTypes'

// identity_providers and identity_provider_link (schema v7, USER_ONBOARDING_PLAN.md P3). The provider lists are
// replaced by each Users sync; a link row is written only when the user sets one on Discover.

export async function replaceIdentityProviders(orgRole: 'source' | 'target', orgId: string, providers: IdentityProvider[]): Promise<void> {
  const now = new Date()
  transaction((tx) => {
    tx.execute('DELETE FROM identity_providers WHERE org_role = ? AND org_id = ?', [orgRole, orgId])
    for (const p of providers) {
      tx.execute('INSERT INTO identity_providers (org_role, org_id, provider_id, name, type, synced_at) VALUES (?, ?, ?, ?, ?, ?)', [
        orgRole,
        orgId,
        p.id,
        p.name,
        p.type,
        now
      ])
    }
  })
}

export async function getIdentityProviders(
  orgRole: 'source' | 'target',
  orgId: string
): Promise<{ providers: IdentityProvider[]; syncedAt: string | null }> {
  const [rows] = await query<Row[]>(
    'SELECT provider_id, name, type, synced_at FROM identity_providers WHERE org_role = ? AND org_id = ? ORDER BY name',
    [orgRole, orgId]
  )
  return {
    providers: rows.map((r) => ({ id: String(r.provider_id), name: String(r.name), type: (r.type as string | null) ?? null })),
    syncedAt: rows.length ? String(rows[0].synced_at) : null
  }
}

export interface SavedLink {
  sourceProviderId: string
  targetProviderId: string | null
  targetProviderName: string | null
  linkedBy: string
  linkedAt: string
}

export async function getSavedLinks(sourceOrgId: string, targetOrgId: string): Promise<Map<string, SavedLink>> {
  const [rows] = await query<Row[]>(
    `SELECT source_provider_id, target_provider_id, target_provider_name, linked_by, linked_at
       FROM identity_provider_link WHERE source_org_id = ? AND target_org_id = ?`,
    [sourceOrgId, targetOrgId]
  )
  return new Map(
    rows.map((r) => [
      String(r.source_provider_id),
      {
        sourceProviderId: String(r.source_provider_id),
        targetProviderId: (r.target_provider_id as string | null) ?? null,
        targetProviderName: (r.target_provider_name as string | null) ?? null,
        linkedBy: String(r.linked_by),
        linkedAt: String(r.linked_at)
      }
    ])
  )
}

// target null = Not in target.
export async function saveLink(args: {
  sourceOrgId: string
  targetOrgId: string
  source: IdentityProvider
  target: IdentityProvider | null
  actor: string
}): Promise<void> {
  await query(
    `INSERT INTO identity_provider_link
       (source_org_id, target_org_id, source_provider_id, source_provider_name, target_provider_id, target_provider_name, linked_by, linked_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (source_org_id, target_org_id, source_provider_id) DO UPDATE SET
       source_provider_name = excluded.source_provider_name, target_provider_id = excluded.target_provider_id,
       target_provider_name = excluded.target_provider_name, linked_by = excluded.linked_by, linked_at = excluded.linked_at`,
    [args.sourceOrgId, args.targetOrgId, args.source.id, args.source.name, args.target?.id ?? null, args.target?.name ?? null, args.actor, new Date()]
  )
}

// Back to the automatic link (same name).
export async function clearLink(sourceOrgId: string, targetOrgId: string, sourceProviderId: string): Promise<void> {
  await query('DELETE FROM identity_provider_link WHERE source_org_id = ? AND target_org_id = ? AND source_provider_id = ?', [
    sourceOrgId,
    targetOrgId,
    sourceProviderId
  ])
}

// Case and spaces ignored: "Okta SAML" and "okta  saml" are the same name.
export const providerNameKey = (name: string): string => name.toLowerCase().replace(/\s+/g, '')

// Each source provider's target provider: the saved link if there is one, else the one target provider with the same
// name (two with that name: not linked). The users count is filled in by the caller.
export function resolveLinks(
  source: IdentityProvider[],
  target: IdentityProvider[],
  saved: Map<string, SavedLink>
): Omit<IdentityProviderLinkRow, 'users'>[] {
  const targetById = new Map(target.map((p) => [p.id, p]))
  const byName = new Map<string, IdentityProvider[]>()
  for (const p of target) byName.set(providerNameKey(p.name), [...(byName.get(providerNameKey(p.name)) ?? []), p])
  return source.map((s) => {
    const link = saved.get(s.id)
    if (link) {
      const t = link.targetProviderId ? targetById.get(link.targetProviderId) : undefined
      return {
        source: s,
        target: t ?? null,
        linkedBy: 'user',
        linkedByUser: link.linkedBy,
        linkedAt: link.linkedAt,
        targetGone: !!link.targetProviderId && !t
      }
    }
    const same = byName.get(providerNameKey(s.name)) ?? []
    return {
      source: s,
      target: same.length === 1 ? same[0] : null,
      linkedBy: same.length === 1 ? 'same_name' : 'none',
      linkedByUser: null,
      linkedAt: null,
      targetGone: false
    }
  })
}

// Source users of the org per identity provider, from the last Users sync (users.access_json). Rows synced before
// schema v7 have no provider id: those count by provider name, under the key "name:<lowercase name>".
export async function sourceUsersByProvider(rootId: string): Promise<Map<string, number>> {
  const [rows] = await query<Row[]>(
    `SELECT u.access_json FROM users u JOIN business_groups b ON b.id = u.organization_id
      WHERE COALESCE(b.parent_organization_ids ->> '$[0]', b.id) = ? AND u.access_json IS NOT NULL`,
    [rootId]
  )
  const counts = new Map<string, number>()
  for (const r of rows) {
    const keys = new Set(
      (parseJson<UserAccess>(r.access_json)?.identityProviders ?? []).map((p) => p.providerId ?? `name:${p.name.toLowerCase()}`)
    )
    for (const k of keys) counts.set(k, (counts.get(k) ?? 0) + 1)
  }
  return counts
}
