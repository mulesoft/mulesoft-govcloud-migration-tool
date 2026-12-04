/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { requireSession } from '../anypoint/httpClient'
import { listDeployTargets, type DeployTarget } from '../anypoint/runtimeDeploy'

// The target business groups' deployment targets (CloudHub 2.0 spaces and
// Runtime Fabrics, with their runtime versions) for the Runtime Manager Plan
// (§9.1 W-7b2): read once per business group per session (3 calls) and kept
// in memory, keyed by the target login's org. A failed read isn't kept, so
// the next one retries.

const cache = new Map<string, Promise<DeployTarget[]>>()

export function deployTargetsFor(targetBgId: string, opts?: { refresh?: boolean; envId?: string }): Promise<DeployTarget[]> {
  const key = `${requireSession('target').orgId}|${targetBgId}|${opts?.envId ?? ''}`
  if (opts?.refresh) cache.delete(key)
  let hit = cache.get(key)
  if (!hit) {
    hit = listDeployTargets({ orgId: targetBgId, envId: opts?.envId })
    cache.set(key, hit)
    hit.catch(() => cache.delete(key))
  }
  return hit
}
