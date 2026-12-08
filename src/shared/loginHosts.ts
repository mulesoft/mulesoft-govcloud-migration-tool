/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

// Hosts where browser sign-in (OAuth authorization code, BROWSER_LOGIN_PLAN.md
// §4.9) is offered: US commercial and Gov Cloud. Any other host signs in
// with the client secret, username and password. Shared so the Connect screen
// offers the button only where main will accept it.
export const BROWSER_LOGIN_HOSTS: string[] = ['anypoint.mulesoft.com', 'gov.anypoint.mulesoft.com']

// Control planes suggested in the Connect screen's drop-down: the browser
// sign-in hosts plus GovCloud Plus, the migration target. GovCloud Plus signs
// in with client secret, username and password until it is added to
// BROWSER_LOGIN_HOSTS. Every host here must also be in ALLOWED_ANYPOINT_HOSTS.
export const CONTROL_PLANE_HOSTS: string[] = [...BROWSER_LOGIN_HOSTS, 'gprod1.platform.mulesoft.com']

export const DEFAULT_CONTROL_PLANE = 'https://anypoint.mulesoft.com'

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
