/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

// How a follow-up's kind reads (Report, Overview, Discover drawer, Plan steps,
// the consolidated report's notes). The stored reason is a name too, so logs
// and the database read the same way.

export const FOLLOW_UP_LABELS: Record<string, string> = {
  manual: 'Manual',
  blocked: 'Blocked',
  failed: 'Failed',
  // API Manager
  new_client_credentials: 'New client credentials',
  client_provider: 'Client provider',
  proxy_to_deploy: 'Proxy to deploy or check',
  settings_not_copied: 'Settings not copied',
  client_app_owners: 'Client app owners',
  mule3_api: 'Mule 3 API',
  omni_to_deploy: 'Omni Gateway to deploy',
  omni_policy: 'Policy to redo on Omni Gateway',
  other: 'Other',
  // Runtime Manager (W-7b4)
  object_store: 'Object Store data',
  secure_values: 'Protected values',
  review: 'Review'
}

export const followUpKindLabel = (reason: string): string => FOLLOW_UP_LABELS[reason] ?? reason
