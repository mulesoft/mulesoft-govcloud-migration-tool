/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

// Hostnames the login flow is allowed to send credentials to. Add any
// additional Anypoint Platform region or GovCloud domain your org needs here.
export const ALLOWED_ANYPOINT_HOSTS: string[] = [
  'anypoint.mulesoft.com',
  'grpod1.platform.mulesoft.com',
  'grpod1.platform.mulesoft.mil',
  'gstage1.platform.mulesoft.com',
  'gstage1.platform.mulesoft.mil',
  'gov.anypoint.mulesoft.com',
  'gstg.anypoint.mulesoft.com',
  'eu1.anypoint.mulesoft.com',
  'ca1.platform.mulesoft.com',
  'jp1.platform.mulesoft.com',
  'stgx.anypoint.mulesoft.com',
  'qax.anypoint.mulesoft.com',
  'gstg.anypoint.mulesoft.com',
  'gstage1.platform.mulesoft.com'
]

// Hosts where browser sign-in is offered (shared with the Connect screen).
export { BROWSER_LOGIN_HOSTS } from '../../shared/loginHosts'
