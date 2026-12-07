/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { describe, expect, it } from 'vitest'
import { getPhase, isPhaseUnlocked, PHASES, phaseCategories } from '../phases'

describe('PHASES definition', () => {
  it('has unique keys and a contiguous 1..n order', () => {
    expect(new Set(PHASES.map((p) => p.key)).size).toBe(PHASES.length)
    expect(PHASES.map((p) => p.order)).toEqual(PHASES.map((_, i) => i + 1))
  })

  it('only depends on phases that come earlier', () => {
    for (const phase of PHASES) {
      for (const pre of phase.prerequisites) {
        expect(getPhase(pre).order, `${phase.key} -> ${pre}`).toBeLessThan(phase.order)
      }
    }
  })

  it('only the first phase has no prerequisites', () => {
    expect(PHASES.filter((p) => p.prerequisites.length === 0).map((p) => p.key)).toEqual(['access_management'])
  })

  it('assigns every access management category exactly once, role groups before users', () => {
    const cats = phaseCategories('access_management')
    expect(new Set(cats).size).toBe(cats.length)
    expect(cats).toHaveLength(7)
    // invites carry target role group ids, so role groups must be created first
    expect(cats.indexOf('role_groups')).toBeLessThan(cats.indexOf('users'))
  })

  it('does not assign a category to more than one phase', () => {
    const all = PHASES.flatMap((p) => p.categories)
    expect(new Set(all).size).toBe(all.length)
  })
})

describe('getPhase / phaseCategories', () => {
  it('returns the phase definition for a known key', () => {
    expect(getPhase('network')).toMatchObject({ key: 'network', name: 'Network Layer', order: 2 })
  })

  it('throws for an unknown key', () => {
    expect(() => getPhase('nope')).toThrow('Unknown phase: nope')
    expect(() => phaseCategories('nope')).toThrow('Unknown phase: nope')
  })

  it('returns an empty list for phases without live categories', () => {
    expect(phaseCategories('exchange')).toEqual([])
  })
})

describe('isPhaseUnlocked', () => {
  it('unlocks a phase with no prerequisites regardless of progress', () => {
    expect(isPhaseUnlocked('access_management', [])).toBe(true)
    expect(isPhaseUnlocked('access_management', new Set())).toBe(true)
  })

  it('keeps a phase locked until every prerequisite is complete', () => {
    expect(isPhaseUnlocked('exchange', ['access_management'])).toBe(false)
    expect(isPhaseUnlocked('exchange', ['network'])).toBe(false)
    expect(isPhaseUnlocked('exchange', ['access_management', 'network'])).toBe(true)
  })

  it('accepts both a Set and an array, and ignores extra entries', () => {
    expect(isPhaseUnlocked('network', new Set(['access_management', 'unrelated']))).toBe(true)
    expect(isPhaseUnlocked('network', ['access_management', 'unrelated'])).toBe(true)
  })

  it('does not unlock a later phase just because a later one is done', () => {
    expect(isPhaseUnlocked('api_management', ['runtime_apps'])).toBe(false)
    expect(isPhaseUnlocked('api_management', ['exchange'])).toBe(true)
  })

  it('throws for an unknown phase', () => {
    expect(() => isPhaseUnlocked('nope', [])).toThrow('Unknown phase')
  })
})
