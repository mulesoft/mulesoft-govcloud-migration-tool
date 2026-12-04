/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

export interface OrgConnection {
  label: 'source' | 'target'
  // Browser sign-in, or the client secret + username + password form.
  method: 'browser' | 'password'
  // Browser sign-in that starts from an SSO portal link (Okta/Entra app tile).
  ssoPortalUrl?: string
  baseUrl: string
  clientId: string
  clientSecret: string
  username: string
  password: string
  connected: boolean
  orgName?: string
  orgId?: string
  userFullName?: string
  // False when the org issued no refresh token: sign-in is needed again every hour.
  silentRefresh?: boolean
  error?: string
}
