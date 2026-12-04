/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { execute } from '../db'
import { jsonParam } from './jsonParam'

// client_secret is never captured, same as connectedApps.ts.
export interface TargetConnectedAppRow {
  targetOrgId: string
  clientId: string
  clientName?: string | null
  orgId: string
  ownerOrgId?: string | null
  ownerUserId?: string | null
  enabled?: boolean | null
  audience?: string | null
  grantTypes?: unknown
  scopes?: unknown
  redirectUris?: unknown
  publicKeys?: unknown
  clientUri?: string | null
  policyUri?: string | null
  tosUri?: string | null
  arcNamespace?: string | null
  idproviderId?: string | null
  tenantRelationshipId?: string | null
  pkceEnforcement?: string | null
  isDynamic?: boolean | null
  skipUserConsent?: boolean | null
  generateIssClaimWithoutToken?: boolean | null
  usageInternal?: number | null
  usageExternal?: number | null
  certExpiry?: Date | string | null
  lastTokenIssuedAt?: Date | string | null
  clientSecretUpdatedAt?: Date | string | null
  createdAt?: Date | string | null
  updatedAt?: Date | string | null
}

const COLUMNS = [
  'target_org_id',
  'client_id',
  'client_name',
  'org_id',
  'owner_org_id',
  'owner_user_id',
  'enabled',
  'audience',
  'grant_types',
  'scopes',
  'redirect_uris',
  'public_keys',
  'client_uri',
  'policy_uri',
  'tos_uri',
  'arc_namespace',
  'idprovider_id',
  'tenant_relationship_id',
  'pkce_enforcement',
  'is_dynamic',
  'skip_user_consent',
  'generate_iss_claim_without_token',
  'usage_internal',
  'usage_external',
  'cert_expiry',
  'last_token_issued_at',
  'client_secret_updated_at',
  'created_at',
  'updated_at'
] as const

export const FIELD_KEYS: (keyof TargetConnectedAppRow)[] = [
  'targetOrgId',
  'clientId',
  'clientName',
  'orgId',
  'ownerOrgId',
  'ownerUserId',
  'enabled',
  'audience',
  'grantTypes',
  'scopes',
  'redirectUris',
  'publicKeys',
  'clientUri',
  'policyUri',
  'tosUri',
  'arcNamespace',
  'idproviderId',
  'tenantRelationshipId',
  'pkceEnforcement',
  'isDynamic',
  'skipUserConsent',
  'generateIssClaimWithoutToken',
  'usageInternal',
  'usageExternal',
  'certExpiry',
  'lastTokenIssuedAt',
  'clientSecretUpdatedAt',
  'createdAt',
  'updatedAt'
]

const UPDATE_COLUMNS = COLUMNS.slice(2)

const SQL = `INSERT INTO target_connected_apps (${COLUMNS.join(', ')})
  VALUES (${COLUMNS.map(() => '?').join(', ')})
  ON CONFLICT (target_org_id, client_id) DO UPDATE SET
  ${UPDATE_COLUMNS.map((column) => `${column} = excluded.${column}`).join(', ')}`

const JSON_FIELD_KEYS = new Set<keyof TargetConnectedAppRow>(['grantTypes', 'scopes', 'redirectUris', 'publicKeys'])

export async function upsertTargetConnectedApp(row: TargetConnectedAppRow): Promise<void> {
  const params = FIELD_KEYS.map((key) =>
    JSON_FIELD_KEYS.has(key) ? jsonParam(row[key]) : (row[key] as string | number | boolean | Date | null) ?? null
  )
  await execute(SQL, params)
}
