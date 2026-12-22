/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { getPlanOptions } from '../db/repositories/planOptions'
import {
  normaliseBasePath,
  type ApimGateway,
  type ApimInstanceGatewayOptions,
  type ApimOmniGatewayPick,
  type ApimPlanOptions,
  type ApimSelectionRefs
} from '../../shared/apimTypes'

// API Manager Plan options (OMNI_GATEWAY_APIM_PLAN.md A1–A3): the target
// gateway for API proxies, as a wave default ('' key) and per instance (its
// plan key). Mule Gateway when nothing is saved, so a wave plans as before.
// Plus the Omni Gateway per target environment ("gw:orgId/envId"); none = config only.
// Saved in migration_plan_options; no secrets.

const gatewayOf = (v: unknown): ApimGateway | undefined => (v === 'mule' || v === 'omni' ? v : undefined)

export async function readApimPlanOptions(waveId: number): Promise<ApimPlanOptions> {
  const saved = await getPlanOptions(waveId, 'api_manager')
  const instances: ApimPlanOptions['instances'] = {}
  const omniGateways: ApimPlanOptions['omniGateways'] = {}
  for (const [key, v] of saved) {
    if (!v || typeof v !== 'object') continue
    // A row this version can't read counts as no choice.
    try {
      if (key.startsWith('inst:')) {
        const o = instanceOptionsArg(v)
        if (o) instances[key] = o
      } else if (key.startsWith('gw:')) {
        const g = omniGatewayArg(v)
        if (g) omniGateways[key.slice('gw:'.length)] = g
      }
    } catch {
      continue
    }
  }
  const defaults = saved.get('') as { gateway?: unknown } | undefined
  return { gateway: gatewayOf(defaults?.gateway) ?? 'mule', instances, omniGateways }
}

const GATEWAY_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// The Omni Gateway picked for a target environment; null = none (config only).
export function omniGatewayArg(v: unknown): ApimOmniGatewayPick | null {
  if (v === null || v === undefined) return null
  const o = (typeof v === 'object' ? v : {}) as { id?: unknown; name?: unknown }
  if (typeof o.id !== 'string' || !GATEWAY_ID.test(o.id)) throw new Error('Not an Omni Gateway id')
  const name = typeof o.name === 'string' && o.name.trim() ? o.name.trim().slice(0, 255) : o.id
  return { id: o.id, name }
}

// The wave default to save: null (nothing saved) for Mule Gateway.
export function defaultsArg(v: unknown): { gateway: 'omni' } | null {
  const gateway = gatewayOf((v as { gateway?: unknown } | null)?.gateway)
  if (!gateway) throw new Error('gateway must be mule or omni')
  return gateway === 'omni' ? { gateway } : null
}

// One instance's choice; null when it has none (falls back to the wave default).
export function instanceOptionsArg(v: unknown): ApimInstanceGatewayOptions | null {
  if (v === null || v === undefined) return null
  if (typeof v !== 'object') throw new Error('Instance options must be an object')
  const o = v as { gateway?: unknown; basePath?: unknown }
  const out: ApimInstanceGatewayOptions = {}
  if (o.gateway !== undefined && o.gateway !== null) {
    const gateway = gatewayOf(o.gateway)
    if (!gateway) throw new Error('gateway must be mule or omni')
    out.gateway = gateway
  }
  if (typeof o.basePath === 'string' && o.basePath.trim()) {
    const basePath = normaliseBasePath(o.basePath)
    if (!basePath) throw new Error('The base path takes letters, digits and . _ ~ - between slashes, e.g. /orders/v1/')
    out.basePath = basePath
  }
  return out.gateway || out.basePath ? out : null
}

// The instances set to Omni Gateway (theirs or the wave default), for planApim.
export function omniRefs(options: ApimPlanOptions, instances: ApimSelectionRefs['instances']): NonNullable<ApimSelectionRefs['omni']> {
  const out: NonNullable<ApimSelectionRefs['omni']> = {}
  for (const r of instances) {
    const own = options.instances[`inst:${r.orgId}/${r.envId}/${r.id}`]
    if ((own?.gateway ?? options.gateway) === 'omni') out[`${r.orgId}/${r.envId}/${r.id}`] = own?.basePath ? { basePath: own.basePath } : {}
  }
  return out
}
