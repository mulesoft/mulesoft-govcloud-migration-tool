/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { fetchNetworkConfig, type NetworkObject } from '../anypoint/networkConfig'
import { requireSession } from '../anypoint/httpClient'
import { replaceCatalogUnit, type CatalogObjectRow } from '../db/repositories/catalog'
import { logInfo } from '../logging/logger'
import { NETWORK_CATEGORIES, NETWORK_LEVEL_LABELS } from '../../shared/networkTypes'

// Network Configurations sync unit (NETWORK_MIGRATION_PLAN.md phase 1): one source
// business group's network objects, read with anypoint/networkConfig.ts into
// catalog_objects (module 'network_configurations'; unit key = the business group).
// Discover only: the target isn't read or compared yet, so every object shows as
// not migrated. Read-only against the source.

export const NETWORK_MODULE = 'network_configurations' as const

function catalogRow(orgId: string, bgId: string, o: NetworkObject, at: Date): CatalogObjectRow {
  return {
    orgRole: 'source',
    orgId,
    module: NETWORK_MODULE,
    category: o.category,
    objectId: `${bgId}/${o.id}`,
    bgId,
    envId: null,
    name: o.name,
    naturalKey: o.name.toLowerCase(),
    summary: {
      ...o.summary,
      level: o.level,
      level_label: NETWORK_LEVEL_LABELS[o.level],
      notes: o.notes.join(' · ') || null,
      vpc: o.vpcId ?? null
    },
    payload: o,
    fetchedAt: at
  }
}

export async function syncNetworkBusinessGroup(bgId: string): Promise<{ objects: number; warnings: string[] }> {
  const orgId = requireSession('source').orgId
  const at = new Date()
  const { objects, warnings } = await fetchNetworkConfig({ label: 'source', orgId: bgId })
  const rows = objects.map((o) => catalogRow(orgId, bgId, o, at))
  await replaceCatalogUnit(
    { orgRole: 'source', orgId, module: NETWORK_MODULE, categories: NETWORK_CATEGORIES.map((c) => c.key), bgId, unitKey: bgId },
    rows,
    at,
    warnings.length ? warnings.join(' · ') : undefined
  )
  const byLevel = [1, 2, 3].map((l) => `${objects.filter((o) => o.level === l).length} ${NETWORK_LEVEL_LABELS[l as 1 | 2 | 3].toLowerCase()}`).join(', ')
  logInfo(`Network Configurations sync ${bgId}: ${objects.length} object(s) (${byLevel}); ${warnings.length} warning(s)`, 'source')
  return { objects: objects.length, warnings }
}
