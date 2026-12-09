/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { authedGet, requireSession } from '../anypoint/httpClient'
import { logError } from '../logging/logger'
import { str } from '../exchange/exchangeDiscover'
import type { ApimClientApp, ApimContract } from '../../shared/apimTypes'

// API Manager read helpers (API_MANAGER_PLAN.md AP-1), used by the sync and
// the plan. Read-only, REST only. Shapes confirmed live on the seeded org (2026-10-15):
//   instances   GET xapi/v1/…/environments/{env}/apis            { total, instances[] }
//   detail      GET api/v1/…/apis/{id}                            endpoint.proxyUri / deploymentType
//   policies    GET api/v1/…/apis/{id}/policies?fullInfo=false    [ … ]
//   tiers       GET api/v1/…/apis/{id}/tiers                      { total, tiers[] }
//   contracts   GET xapi/v1/…/apis/{id}/contracts                 { total, contracts[] }
//   automated   GET xapi/v1/organizations/{bg}/automated-policies?environmentId=  { automatedPolicies[] }
//   groups      GET api/v1/organizations/{bg}/groups              { total, groups[] }
//   group inst. GET api/v1/…/environments/{env}/groupInstances    { total, instances[] } (+ /tiers, /contracts)
//   apps        GET apiplatform/repository/v2/organizations/{root}/applications?targetAdminSite=true
//               (every app, not only the login user's) + exchange/api/v1/…/applications/{id} for the provider.
// App responses carry clientSecret: it is never copied out of the raw body.
// Policy config values stay here; only their keys go to the renderer.

type Json = Record<string, unknown>

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const ENC = encodeURIComponent
const PAGE = 200
const MAX_ITEMS = 5000

export const am = (orgId: string, envId?: string): string =>
  `/apimanager/api/v1/organizations/${ENC(orgId)}${envId ? `/environments/${ENC(envId)}` : ''}`
export const xam = (orgId: string, envId?: string): string =>
  `/apimanager/xapi/v1/organizations/${ENC(orgId)}${envId ? `/environments/${ENC(envId)}` : ''}`

// Instance lists ask for standard API instances only: without it the list
// also returns other families (agents, brokers, MCP and LLM connections).
export const API_FAMILY = { family: 'api' }

export function obj(v: unknown): Json {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {}
}

export function idOf(v: unknown): string | undefined {
  return typeof v === 'number' ? String(v) : str(v)
}

export function strings(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string' && s !== '') : []
}


// limit/offset list whose items sit under `key` (or a bare array).
export async function listAll(
  path: string,
  key: string,
  params: Record<string, string | number | boolean> = {},
  label: 'source' | 'target' = 'source'
): Promise<Json[]> {
  const all: Json[] = []
  for (let offset = 0; offset < MAX_ITEMS; offset += PAGE) {
    const body = await authedGet(label, path, { ...params, limit: PAGE, offset })
    const page = (Array.isArray(body) ? body : obj(body)[key]) as unknown
    const items = Array.isArray(page) ? (page as Json[]) : []
    all.push(...items)
    const total = typeof obj(body).total === 'number' ? (obj(body).total as number) : undefined
    if (items.length < PAGE || (total !== undefined && all.length >= total)) break
  }
  return all
}

export function message(err: unknown): string {
  return (err as Error).message
}


export function contractOf(c: Json): ApimContract {
  const app = obj(c.application)
  const tier = obj(c.tier ?? c.requestedTier)
  return {
    id: idOf(c.id) ?? '',
    applicationId: idOf(c.applicationId) ?? idOf(app.id) ?? '',
    applicationName: str(app.name) ?? str(c.partyName),
    tierId: idOf(c.tierId) ?? idOf(c.requestedTierId) ?? idOf(tier.id),
    tierName: str(tier.name),
    status: str(c.status) ?? 'UNKNOWN'
  }
}


// Every client app of the source root org (admin view, so apps owned by
// other users are included — D7). clientSecret is never read out.
export async function listApimClientApps(): Promise<ApimClientApp[]> {
  const root = requireSession('source').orgId
  const raw = await listAll(`/apiplatform/repository/v2/organizations/${ENC(root)}/applications`, 'applications', {
    targetAdminSite: true,
    filter: 'all',
    ascending: true,
    sort: 'name'
  })
  return Promise.all(
    raw.map(async (a) => {
      const id = idOf(a.id) ?? ''
      let providerName: string | undefined
      try {
        const detail = obj(await authedGet('source', `/exchange/api/v1/organizations/${ENC(root)}/applications/${ENC(id)}`))
        providerName = str(obj(detail.clientProvider).name) ?? str(obj(detail.clientProvider).type)
      } catch (err) {
        logError(`API Manager: client provider of app ${id} unreadable — ${message(err)}`, 'source')
      }
      const owners = Array.isArray(a.owners) ? (a.owners as Json[]) : []
      return {
        id,
        name: str(a.name) ?? '(unnamed app)',
        description: str(a.description),
        url: str(a.url),
        clientId: str(a.clientId),
        redirectUris: strings(a.redirectUri),
        grantTypes: strings(a.grantTypes),
        providerName,
        owners: owners.map((o) => ({ username: str(o.username), email: str(o.email) }))
      }
    })
  )
}
