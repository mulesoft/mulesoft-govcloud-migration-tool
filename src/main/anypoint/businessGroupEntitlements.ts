/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

// Builds the `entitlements` sub-object for POST /accounts/api/organizations
// (business group create) from a source business group's raw inventory object.
// Only BG_CREATE_ENTITLEMENTS are sent, and only when the value is `true` or a
// non-zero number — everything else is master-org controlled and rejected (403).

import { BG_CREATE_ENTITLEMENTS, type BgCreateField, type BgCreateOverrides } from '../../shared/businessGroupCreate'

export function getPath(raw: Record<string, unknown>, path: string): unknown {
  let cur: unknown = raw
  for (const segment of path.split('.')) {
    if (cur === null || cur === undefined || typeof cur !== 'object') return undefined
    cur = (cur as Record<string, unknown>)[segment]
  }
  return cur
}

function setPath(target: Record<string, unknown>, path: string, value: unknown): void {
  const segments = path.split('.')
  let cur = target
  for (let i = 0; i < segments.length - 1; i++) {
    const seg = segments[i]
    if (typeof cur[seg] !== 'object' || cur[seg] === null) cur[seg] = {}
    cur = cur[seg] as Record<string, unknown>
  }
  cur[segments[segments.length - 1]] = value
}

// The request paths are the source paths under `entitlements` too (shared/businessGroupCreate.ts lists them).
export function sourceEntitlementValue(sourceRaw: Record<string, unknown>, field: BgCreateField): number | boolean {
  const value = getPath(sourceRaw, `entitlements.${field.path}`)
  if (field.kind === 'boolean') return value === true
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

// Returns undefined when nothing qualifies, so the create omits `entitlements`. `overrides` (saved on the Plan
// drawer) replace the source's values by path.
export function buildEntitlementsForCreate(
  sourceRaw: Record<string, unknown>,
  overrides: BgCreateOverrides = {}
): Record<string, unknown> | undefined {
  const result: Record<string, unknown> = {}
  for (const field of BG_CREATE_ENTITLEMENTS) {
    const value = field.path in overrides ? overrides[field.path] : sourceEntitlementValue(sourceRaw, field)
    if (value === true || (typeof value === 'number' && value !== 0)) setPath(result, field.path, value)
  }
  return Object.keys(result).length > 0 ? result : undefined
}

// 403 when the target identity can't set entitlements on this parent — callers
// retry without entitlements so the sub-org still gets created.
export function isEntitlementsPermissionError(message: string): boolean {
  return /entitlement/i.test(message) && /(admin|master organization)/i.test(message)
}
