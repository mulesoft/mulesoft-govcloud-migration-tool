/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

// A source Mule proxy as an Omni Gateway API instance (OMNI_GATEWAY_APIM_PLAN.md
// R3, A1–A3, P2): one route with one upstream, the source proxy's
// implementation URL. Linked to the Omni Gateway picked for its environment
// but not deployed (expectedStatus undeployed, as API Manager's "Save" without
// deploy), or config only when none is picked. Pure, for the tests.

import type { ApimOmniGateway, ApimOmniGatewayPick } from '../../shared/apimTypes'

type Json = Record<string, unknown>

export const OMNI_TECHNOLOGY = 'flexGateway'
// The listener port of the proxy URI (an Omni gateway's ingress port).
export const OMNI_PORT = 8081

const text = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined)
const record = (v: unknown): Json => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {})
const id = (v: unknown): string | undefined => (typeof v === 'number' ? String(v) : text(v))

// One row of API Manager's gateway-targets list.
export function omniGatewayOf(row: Json): ApimOmniGateway | undefined {
  const gid = text(row.id)
  if (!gid) return undefined
  return {
    id: gid,
    name: text(row.name) ?? gid,
    status: text(row.status),
    ready: row.ready === true,
    version: text(row.version),
    kind: text(row.kind),
    targetType: text(row.targetType),
    deploymentTarget: text(row.deploymentTarget),
    apiLimits: typeof row.apiLimits === 'number' ? row.apiLimits : undefined
  }
}

// The instance's link to its Omni Gateway, not deployed. gatewayVersion is what
// API Manager's UI sends; the response carries the gateway's real version (R3).
export function omniDeployment(envId: string, gateway: ApimOmniGatewayPick): Json {
  return {
    environmentId: envId,
    type: 'HY',
    expectedStatus: 'undeployed',
    overwrite: false,
    targetId: gateway.id,
    targetName: gateway.name,
    gatewayVersion: '1.0.0'
  }
}

// The target gateway an instance is linked to (its deployment), if any.
export function linkedGateway(instance: Json): { id?: string; name?: string } | undefined {
  const d = record(instance.deployment)
  const targetId = text(d.targetId)
  return targetId || text(d.targetName) ? { id: targetId, name: text(d.targetName) } : undefined
}

// An instance's gateway as API Manager lists it; no technology means Mule 4.
export function instanceTechnology(i: Json): string {
  return text(i.technology) ?? 'mule4'
}

// The source proxy's implementation URL when it can be an upstream (http or https).
export function omniUpstream(endpoint: Json): string | undefined {
  const uri = text(endpoint.uri)?.trim()
  if (!uri) return undefined
  try {
    const u = new URL(uri)
    return u.protocol === 'http:' || u.protocol === 'https:' ? uri : undefined
  } catch {
    return undefined
  }
}

export function omniInstanceBody(args: {
  detail: Json
  endpoint: Json
  spec: { groupId: string; assetId: string; version: string }
  label?: string
  basePath: string
  upstream: string
  deployment?: Json
}): Json {
  const { detail, endpoint: ep, spec, label, basePath, upstream, deployment } = args
  return {
    technology: OMNI_TECHNOLOGY,
    approvalMethod: text(detail.approvalMethod) ?? null,
    providerId: null,
    endpointUri: text(detail.endpointUri) ?? null,
    endpoint: {
      deploymentType: 'HY',
      type: text(ep.type) ?? text(detail.endpointType) ?? 'http',
      proxyUri: `http://0.0.0.0:${OMNI_PORT}${basePath}`,
      // Omni takes null only for the Mule settings (as for a Flex Gateway source).
      muleVersion4OrAbove: null,
      isCloudHub: null,
      referencesUserDomain: null,
      responseTimeout: typeof ep.responseTimeout === 'number' ? ep.responseTimeout : null,
      tlsContexts: { inbound: null },
      ...(ep.wsdlConfig ? { wsdlConfig: ep.wsdlConfig } : {})
    },
    spec: { assetId: spec.assetId, groupId: spec.groupId, version: spec.version },
    ...(label ? { instanceLabel: label } : {}),
    routing: [{ label: 'Route 1', upstreams: [{ weight: 100, uri: upstream, label: 'upstream-1' }] }],
    ...(deployment && { deployment })
  }
}

// An Omni instance already in the target, linked to a gateway: API Manager's
// PATCH takes the whole instance back (routes point at upstream ids, the
// upstreams listed beside them) plus the deployment.
export function omniLinkBody(args: { instance: Json; upstreams: Json[]; deployment: Json }): Json {
  const { instance: i, upstreams, deployment } = args
  const ep = record(i.endpoint)
  const routing = (Array.isArray(i.routing) ? (i.routing as unknown[]) : []).map((r) => {
    const route = record(r)
    return {
      ...(text(route.label) && { label: route.label }),
      ...(route.rules && typeof route.rules === 'object' ? { rules: route.rules } : {}),
      upstreams: (Array.isArray(route.upstreams) ? (route.upstreams as unknown[]) : []).map((u) => ({
        id: id(record(u).id),
        weight: typeof record(u).weight === 'number' ? record(u).weight : 100
      }))
    }
  })
  return {
    technology: OMNI_TECHNOLOGY,
    approvalMethod: text(i.approvalMethod) ?? null,
    providerId: text(i.providerId) ?? null,
    endpointUri: text(i.endpointUri) ?? null,
    endpoint: {
      deploymentType: 'HY',
      muleVersion4OrAbove: null,
      type: text(ep.type) ?? 'http',
      isCloudHub: null,
      proxyUri: text(ep.proxyUri) ?? null,
      referencesUserDomain: null,
      responseTimeout: typeof ep.responseTimeout === 'number' ? ep.responseTimeout : null,
      tlsContexts: { inbound: record(ep.tlsContexts).inbound ?? null },
      ...(ep.wsdlConfig ? { wsdlConfig: ep.wsdlConfig } : {})
    },
    spec: { assetId: text(i.assetId) ?? '', groupId: text(i.groupId) ?? '', version: text(i.assetVersion) ?? '' },
    ...(text(i.instanceLabel) && { instanceLabel: i.instanceLabel }),
    routing,
    upstreams: upstreams.map((u) => ({ id: id(u.id), label: text(u.label) ?? null, uri: text(u.uri) ?? null, tlsContext: u.tlsContext ?? null })),
    deployment
  }
}
