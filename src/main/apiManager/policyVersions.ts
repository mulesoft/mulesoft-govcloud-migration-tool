/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { compareVersions } from '../../shared/exchangeTypes'
import { OMNI_POLICY_MAP } from './policyTemplates/gatewayPolicies'

// The policy version an instance gets, per gateway (OMNI_GATEWAY_APIM_PLAN.md A5, P3):
// a definition version applies only where it has an implementation for the
// instance's technology (mule4 or flexGateway), and on Omni Gateway only one the
// gateway's version runs (minRuntimeVersion). Pure, for the tests.

type Json = Record<string, unknown>

const text = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined)

// The policy an Omni Gateway instance takes for a Mule-only one with the same config (ip-whitelist → ip-allowlist).
export function omniAssetId(assetId: string): string {
  return OMNI_POLICY_MAP[assetId] ?? assetId
}

// A template's published versions, newest first, starting with the one the target lists as latest.
export function publishedVersions(detail: Json, latest: string): string[] {
  const all = Array.isArray(detail.allVersions) ? (detail.allVersions as unknown[]) : []
  const published = all.flatMap((v) => {
    const o = (v && typeof v === 'object' ? v : {}) as Json
    const version = text(o.version)
    return version && (o.status === undefined || o.status === 'published') ? [version] : []
  })
  return [...new Set([latest, ...published])].sort((a, b) => compareVersions(b, a))
}

export interface ImplementationFit {
  // The gateway version the implementation needs (Omni Gateway); undefined on Mule.
  minGatewayVersion?: string
  // false: only implementations newer than the gateway runs.
  fits: boolean
}

// Whether a definition version has an implementation for the technology (and the gateway's version, if known).
export function implementationFor(implementations: Json[], technology: string, gatewayVersion?: string): ImplementationFit | undefined {
  const mine = implementations.filter((i) => i.technology === technology)
  if (!mine.length) return undefined
  if (technology !== 'flexGateway') return { fits: true }
  const mins = mine.map((i) => text(i.minRuntimeVersion) ?? '1.0.0').sort(compareVersions)
  const fit = gatewayVersion ? mins.find((m) => compareVersions(m, gatewayVersion) <= 0) : mins[0]
  return fit ? { minGatewayVersion: fit, fits: true } : { minGatewayVersion: mins[0], fits: false }
}

// The gateways an automated policy must run on (P4): its rule's technologies when
// it names them, else Mule Gateway, plus Omni Gateway when the wave moves APIs of
// that environment there.
export function ruleTechnologies(rule: Json, omniInEnv: boolean): string[] {
  const named = Array.isArray(rule.technologies) ? (rule.technologies as unknown[]).flatMap((t) => (text(t) ? [t as string] : [])) : []
  if (named.length) return [...new Set(named)]
  return omniInEnv ? ['mule4', 'flexGateway'] : ['mule4']
}
