/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

// Mule-only policies whose Omni Gateway policy takes the same config (OMNI_GATEWAY_APIM_PLAN.md P3).
// The versions themselves are read live from the target's implementations (policyVersions.ts).
export const OMNI_POLICY_MAP: Record<string, string> = {
  'ip-blacklist': 'ip-blocklist',
  'ip-whitelist': 'ip-allowlist'
}
