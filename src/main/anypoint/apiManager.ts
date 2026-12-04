/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { authedGet, requireSession } from './httpClient'
import { logError } from '../logging/logger'

// The target environment's values a migrated Mule app needs (Runtime Manager
// Execute): its client id and secret, and the control plane URIs. The secret
// stays in main.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

type Json = Record<string, unknown>

function str(v: unknown): string | undefined {
  return typeof v === 'string' && v ? v : undefined
}

export interface TargetEnvContext {
  clientId?: string
  clientSecret?: string
  platformBaseUri: string
  analyticsBaseUri: string
}

// Values a migrated app needs from the TARGET control plane: the environment's
// client id and secret (from the org's clients list) and the platform URIs.
export async function getTargetEnvContext(orgId: string, envId: string): Promise<TargetEnvContext> {
  if (!UUID.test(orgId) || !UUID.test(envId)) throw new Error('Target business group or environment id is invalid')
  const session = requireSession('target')
  const env = (await authedGet('target', `/accounts/api/organizations/${orgId}/environments/${envId}`)) as Json
  const base = session.baseUrl.replace(/\/+$/, '')
  const clientId = str(env.clientId)
  let clientSecret: string | undefined
  if (clientId) {
    // The environment's client lives in the org's client map, keyed by client id.
    try {
      const clients = (await authedGet('target', `/accounts/api/organizations/${orgId}/clients`)) as Record<string, Json>
      clientSecret = str(clients[clientId]?.client_secret)
    } catch (err) {
      logError(`Could not read the environment client secret: ${(err as Error).message}`, 'target')
    }
  }
  return {
    clientId,
    clientSecret,
    platformBaseUri: base,
    analyticsBaseUri: `https://analytics-ingest.${new URL(base).host}`
  }
}
