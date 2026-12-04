/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import type { WorkspaceModule } from '../../../shared/workspaceTypes'

// The Discover row a follow-up shows on (F12). Follow-ups are keyed by plan
// step (category and source id), which isn't always Discover's: an Exchange
// step is one version of an asset, API Manager and Anypoint MQ steps carry a
// prefix, and a policy, SLA tier, contract or binding is part of another row.
// 'self': the step's own object; 'parent': the object it belongs to;
// 'none': not one Discover object (run-level follow-ups, API groups).

export type DiscoverLink = 'self' | 'parent' | 'none'

export interface DiscoverKey {
  category: string | null
  objectId: string | null
  link: DiscoverLink
}

const NONE: DiscoverKey = { category: null, objectId: null, link: 'none' }
const self = (category: string, objectId: string): DiscoverKey => ({ category, objectId, link: 'self' })
const parent = (category: string, objectId: string): DiscoverKey => ({ category, objectId, link: 'parent' })

export function discoverKey(module: WorkspaceModule, category: string, sourceObjectId: string): DiscoverKey {
  if (category === 'follow_up' || !sourceObjectId) return NONE
  if (module === 'exchange') {
    // "groupId/assetId/version" → the asset "groupId/assetId". 'external': a dependency from outside the org.
    if (category === 'external') return NONE
    const parts = sourceObjectId.split('/')
    return self(category, parts.length === 3 ? parts.slice(0, 2).join('/') : sourceObjectId)
  }
  if (module === 'api_manager' || module === 'anypoint_mq') {
    const at = sourceObjectId.indexOf(':')
    if (at < 0) return NONE
    const kind = sourceObjectId.slice(0, at)
    const id = sourceObjectId.slice(at + 1)
    const p = id.split('/')
    if (!id) return NONE
    if (module === 'anypoint_mq') {
      if (kind === 'queue') return self('mq_queues', id)
      if (kind === 'exchange') return self('mq_exchanges', id)
      // "bg/env/region/exchange/queue": a binding is part of its exchange.
      if (kind === 'binding' && p.length === 5) return parent('mq_exchanges', p.slice(0, 4).join('/'))
      return NONE
    }
    if (kind === 'inst') return self('instances', id)
    if (kind === 'ap') return self('automated_policies', id)
    if (kind === 'app') return self('client_apps', id)
    // "bg/env/apiId/childId"
    if ((kind === 'tier' || kind === 'pol') && p.length === 4) return parent('instances', p.slice(0, 3).join('/'))
    if (kind === 'gtier' && p.length === 4) return parent('group_instances', p.slice(0, 3).join('/'))
    // "bg/env/{api|group}/parentId/contractId"
    if (kind === 'ctr' && p.length === 5) return parent(p[2] === 'group' ? 'group_instances' : 'instances', [p[0], p[1], p[3]].join('/'))
    return NONE
  }
  // Access Management, Runtime Manager, Network Configurations: the step is the Discover row.
  return self(category, sourceObjectId)
}
