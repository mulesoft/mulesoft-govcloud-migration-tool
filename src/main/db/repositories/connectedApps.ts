/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { execute } from '../db'
import { jsonParam } from './jsonParam'

export interface ConnectedAppRow {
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

// Additive export (no logic change) — lets reconcile.ts build a
// ConnectedAppRow (header fields only) generically from an
// InventoryItem.raw via pick().
export const FIELD_KEYS: (keyof ConnectedAppRow)[] = [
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

const CONNECTED_APP_SQL = `INSERT INTO connected_apps (
  client_id, client_name, org_id, owner_org_id, owner_user_id, enabled, audience,
  grant_types, scopes, redirect_uris, public_keys, client_uri, policy_uri, tos_uri,
  arc_namespace, idprovider_id, tenant_relationship_id, pkce_enforcement, is_dynamic,
  skip_user_consent, generate_iss_claim_without_token, usage_internal, usage_external,
  cert_expiry, last_token_issued_at, client_secret_updated_at, created_at, updated_at
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT (client_id) DO UPDATE SET
  client_name = excluded.client_name,
  org_id = excluded.org_id,
  owner_org_id = excluded.owner_org_id,
  owner_user_id = excluded.owner_user_id,
  enabled = excluded.enabled,
  audience = excluded.audience,
  grant_types = excluded.grant_types,
  scopes = excluded.scopes,
  redirect_uris = excluded.redirect_uris,
  public_keys = excluded.public_keys,
  client_uri = excluded.client_uri,
  policy_uri = excluded.policy_uri,
  tos_uri = excluded.tos_uri,
  arc_namespace = excluded.arc_namespace,
  idprovider_id = excluded.idprovider_id,
  tenant_relationship_id = excluded.tenant_relationship_id,
  pkce_enforcement = excluded.pkce_enforcement,
  is_dynamic = excluded.is_dynamic,
  skip_user_consent = excluded.skip_user_consent,
  generate_iss_claim_without_token = excluded.generate_iss_claim_without_token,
  usage_internal = excluded.usage_internal,
  usage_external = excluded.usage_external,
  cert_expiry = excluded.cert_expiry,
  last_token_issued_at = excluded.last_token_issued_at,
  client_secret_updated_at = excluded.client_secret_updated_at,
  created_at = excluded.created_at,
  updated_at = excluded.updated_at`

export async function upsertConnectedApp(row: ConnectedAppRow): Promise<void> {
  await execute(CONNECTED_APP_SQL, [
    row.clientId,
    row.clientName ?? null,
    row.orgId,
    row.ownerOrgId ?? null,
    row.ownerUserId ?? null,
    row.enabled ?? null,
    row.audience ?? null,
    jsonParam(row.grantTypes),
    jsonParam(row.scopes),
    jsonParam(row.redirectUris),
    jsonParam(row.publicKeys),
    row.clientUri ?? null,
    row.policyUri ?? null,
    row.tosUri ?? null,
    row.arcNamespace ?? null,
    row.idproviderId ?? null,
    row.tenantRelationshipId ?? null,
    row.pkceEnforcement ?? null,
    row.isDynamic ?? null,
    row.skipUserConsent ?? null,
    row.generateIssClaimWithoutToken ?? null,
    row.usageInternal ?? null,
    row.usageExternal ?? null,
    row.certExpiry ?? null,
    row.lastTokenIssuedAt ?? null,
    row.clientSecretUpdatedAt ?? null,
    row.createdAt ?? null,
    row.updatedAt ?? null
  ])
}

export interface ConnectedAppScopeRow {
  clientId: string
  scope: string
  orgId?: string
  environmentId?: string
}

const CONNECTED_APP_SCOPE_SQL = `INSERT INTO connected_app_scopes (
  client_id, scope, org_id, environment_id
) VALUES (?, ?, ?, ?)
ON CONFLICT (client_id, scope, org_id, environment_id) DO NOTHING`

export async function upsertConnectedAppScope(row: ConnectedAppScopeRow): Promise<void> {
  await execute(CONNECTED_APP_SCOPE_SQL, [
    row.clientId,
    row.scope,
    row.orgId ?? '',
    row.environmentId ?? ''
  ])
}
