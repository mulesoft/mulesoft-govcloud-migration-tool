/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

// Signing out of both orgs after a time with no activity in the tool (chosen on the Connect screen).
// Never while Execute runs: a run counts as activity, so the time starts again when it ends.

export const IDLE_SIGN_OUT_CHOICES = [15, 30, 60, 120, 240] as const
export type IdleSignOutMinutes = (typeof IDLE_SIGN_OUT_CHOICES)[number]
export const DEFAULT_IDLE_SIGN_OUT: IdleSignOutMinutes = 60

// The warning shows this long before the sign-out.
export const IDLE_WARNING_MS = 5 * 60 * 1000

export function isIdleSignOutMinutes(v: unknown): v is IdleSignOutMinutes {
  return IDLE_SIGN_OUT_CHOICES.includes(v as IdleSignOutMinutes)
}

export function idleLabel(minutes: IdleSignOutMinutes): string {
  return minutes < 60 ? `${minutes} minutes` : minutes === 60 ? '1 hour' : `${minutes / 60} hours`
}

export type IdlePhase = { phase: 'active' } | { phase: 'warning'; msLeft: number } | { phase: 'expired' }

// Where the time since the last activity stands. A clock that jumped (sleep) is just a long gap.
export function idlePhase(lastActivity: number, now: number, minutes: IdleSignOutMinutes): IdlePhase {
  const msLeft = lastActivity + minutes * 60 * 1000 - now
  if (msLeft <= 0) return { phase: 'expired' }
  if (msLeft <= IDLE_WARNING_MS) return { phase: 'warning', msLeft }
  return { phase: 'active' }
}
