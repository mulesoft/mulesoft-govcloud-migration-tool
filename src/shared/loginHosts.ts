/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

// Browser sign-in (OAuth authorization code, BROWSER_LOGIN_PLAN.md §4.9) is
// offered on every control plane; main still only accepts hosts in
// ALLOWED_ANYPOINT_HOSTS, for either sign-in method.

// Control planes suggested in the Connect screen's drop-down: US commercial,
// Gov Cloud and GovCloud Plus, the migration target. Every host here must also
// be in ALLOWED_ANYPOINT_HOSTS.
export const CONTROL_PLANE_HOSTS: string[] = [
  'gprod1.platform.mulesoft.com',
  'gov.anypoint.mulesoft.com',
  'anypoint.mulesoft.com'
]

export const DEFAULT_CONTROL_PLANE = 'https://gprod1.platform.mulesoft.com'

// An org that signs in only from an SSO portal (an Okta/Entra app tile, i.e.
// IdP-initiated) can't start from Anypoint's sign-in page. The tool opens the
// portal link first, then finishes with an authorize request that reuses the
// browser's Anypoint session (BROWSER_LOGIN_PLAN.md §4.10). The link is only
// opened in the browser, never sent anything: an https URL with no user info.
// Returns the normalised link, or undefined when it doesn't qualify.
export function checkSsoPortalUrl(raw: string): string | undefined {
  let url: URL
  try {
    url = new URL(raw.trim())
  } catch {
    return undefined
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.href.length > 2048) return undefined
  return url.href
}
