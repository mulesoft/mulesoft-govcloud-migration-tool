/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

// How a follow-up's kind reads (Report, Overview, Discover drawer, Plan steps,
// the consolidated report's notes). The stored reason stays the code (API
// Manager's D1…D11, API_MANAGER_PLAN.md) for tracing; people see the name.

export const FOLLOW_UP_LABELS: Record<string, string> = {
  manual: 'Manual',
  blocked: 'Blocked',
  failed: 'Failed',
  // API Manager
  D1: 'New client credentials',
  D2: 'Client provider',
  D4: 'Proxy to deploy or check',
  D5: 'Settings not copied',
  D7: 'Client app owners',
  D11: 'Mule 3 API',
  other: 'Other',
  // Runtime Manager (W-7b4)
  object_store: 'Object Store data',
  secure_values: 'Protected values',
  review: 'Review'
}

export const followUpKindLabel = (reason: string): string => FOLLOW_UP_LABELS[reason] ?? reason
