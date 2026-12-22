/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { authedGet } from '../anypoint/httpClient'
import { idOf, obj, xam } from './apimDiscover'
import { omniGatewayOf } from './omniInstance'
import type { ApimOmniGateway } from '../../shared/apimTypes'

// The target's Omni Gateways, read live (OMNI_GATEWAY_APIM_PLAN.md R3 #1, #4).
// The tool doesn't create gateways (R5): the user picks one in Plan.

const ENC = encodeURIComponent
const PAGE = 20
const MAX_PAGES = 25

// The gateways in a target environment (managed and self-managed, not deleted), by name.
export async function listOmniGateways(orgId: string, envId: string): Promise<ApimOmniGateway[]> {
  const out: ApimOmniGateway[] = []
  for (let page = 0; page < MAX_PAGES; page++) {
    const body = obj(
      await authedGet('target', `${xam(orgId, envId)}/gateway-targets`, { pageNumber: page, pageSize: PAGE, excludeStatus: 'DELETED' })
    )
    const rows = Array.isArray(body.rows) ? (body.rows as unknown[]) : []
    for (const r of rows) {
      const g = omniGatewayOf(obj(r))
      if (g) out.push(g)
    }
    const last = typeof body.totalPages === 'number' ? page + 1 >= body.totalPages : rows.length < PAGE
    if (!rows.length || last) break
  }
  return out.sort((a, b) => a.name.localeCompare(b.name))
}

// The API instances already listening on this port and base path on the gateway (their ids).
export async function apisOnGatewayPath(orgId: string, envId: string, gatewayId: string, port: number, path: string): Promise<string[]> {
  const body = obj(await authedGet('target', `${xam(orgId, envId)}/gateway-targets/${ENC(gatewayId)}/apis`, { port, path }))
  const instances = Array.isArray(body.instances) ? (body.instances as unknown[]) : []
  return instances.map((i) => idOf(obj(i).id) ?? idOf(obj(i).apiId) ?? '?')
}
