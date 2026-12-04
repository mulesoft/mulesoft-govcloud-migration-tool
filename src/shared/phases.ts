/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

// Single source of truth for migration phase order, gating, and the
// categories each phase covers. Imported by both the main process
// (reconcile.ts) and the renderer (PhaseDashboardScreen, PlanScreen,
// ExecuteScreen) via plain relative imports — no bundler alias needed,
// since both electron-vite's main/preload build and its Vite-based
// renderer build resolve relative paths through normal module resolution.
// Replaces the previously-duplicated `LIVE_KEYS` arrays in
// PlanScreen.tsx/ExecuteScreen.tsx.

export type PhaseCategoryKey =
  | 'business_groups'
  | 'environments'
  | 'teams'
  | 'users'
  | 'connected_apps'
  | 'role_groups'
  | 'trusted_domains'

export interface PhaseDef {
  key: string
  name: string
  order: number
  prerequisites: string[]
  categories: PhaseCategoryKey[]
  live: boolean
}

export const PHASES: PhaseDef[] = [
  {
    key: 'access_management',
    name: 'Access Management',
    order: 1,
    prerequisites: [],
    categories: [
      'business_groups',
      'environments',
      'teams',
      // role_groups before users: invites carry target role group ids
      'role_groups',
      'users',
      'connected_apps',
      'trusted_domains'
    ],
    live: true
  },
  {
    key: 'network',
    name: 'Network Layer',
    order: 2,
    prerequisites: ['access_management'],
    categories: [],
    live: false
  },
  {
    key: 'exchange',
    name: 'Exchange & Design',
    order: 3,
    prerequisites: ['access_management', 'network'],
    categories: [],
    live: false
  },
  {
    key: 'api_management',
    name: 'API Management',
    order: 4,
    prerequisites: ['exchange'],
    categories: [],
    live: false
  },
  {
    key: 'messaging_runtime',
    name: 'Messaging & Runtime Configs',
    order: 5,
    prerequisites: ['api_management'],
    categories: [],
    live: false
  },
  {
    key: 'runtime_apps',
    name: 'Runtime Applications',
    order: 6,
    prerequisites: ['messaging_runtime'],
    categories: [],
    live: false
  }
]

export function getPhase(key: string): PhaseDef {
  const phase = PHASES.find((p) => p.key === key)
  if (!phase) throw new Error(`Unknown phase: ${key}`)
  return phase
}

export function phaseCategories(key: string): PhaseCategoryKey[] {
  return getPhase(key).categories
}

// A phase is unlocked once every entry in its `prerequisites` list is
// present in `completedPhases` (phase keys whose status is `reconciled`,
// including placeholder phases manually marked reconciled).
export function isPhaseUnlocked(key: string, completedPhases: Set<string> | string[]): boolean {
  const completed = completedPhases instanceof Set ? completedPhases : new Set(completedPhases)
  return getPhase(key).prerequisites.every((p) => completed.has(p))
}
