/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { describe, expect, it } from 'vitest'
import { secureNames, secureValues, setSecureValues } from '../runtimeSecrets'

// Each test uses its own wave id: the store is module-level state.
describe('runtimeSecrets', () => {
  it('stores values and returns the sorted names now held', () => {
    expect(setSecureValues(1, 'app-a', { 'db.password': 'p1', 'api.key': 'k1' })).toEqual(['api.key', 'db.password'])
    expect(secureValues(1, 'app-a')).toEqual({ 'db.password': 'p1', 'api.key': 'k1' })
  })

  it('merges into what is already held and overwrites a name', () => {
    setSecureValues(2, 'app-a', { a: '1', b: '2' })
    expect(setSecureValues(2, 'app-a', { b: 'two', c: '3' })).toEqual(['a', 'b', 'c'])
    expect(secureValues(2, 'app-a')).toEqual({ a: '1', b: 'two', c: '3' })
  })

  it('clears a name when it is set to an empty string', () => {
    setSecureValues(3, 'app-a', { a: '1', b: '2' })
    expect(setSecureValues(3, 'app-a', { a: '' })).toEqual(['b'])
    expect(secureValues(3, 'app-a')).toEqual({ b: '2' })
  })

  it('forgets an app entirely once its last value is cleared', () => {
    setSecureValues(4, 'app-a', { a: '1' })
    expect(setSecureValues(4, 'app-a', { a: '' })).toEqual([])
    expect(secureNames(4)).toEqual({})
    expect(secureValues(4, 'app-a')).toEqual({})
  })

  it('clearing a name that was never set does not create an entry', () => {
    expect(setSecureValues(5, 'app-a', { ghost: '' })).toEqual([])
    expect(secureNames(5)).toEqual({})
  })

  it('returns only names, grouped by app, for the requested wave', () => {
    setSecureValues(6, 'app-a', { z: 'secret-z', y: 'secret-y' })
    setSecureValues(6, 'app-b', { x: 'secret-x' })
    setSecureValues(7, 'app-a', { other: 'secret-other' })
    const names = secureNames(6)
    expect(names).toEqual({ 'app-a': ['y', 'z'], 'app-b': ['x'] })
    expect(JSON.stringify(names)).not.toContain('secret')
  })

  it('does not mix up wave 1 with wave 10', () => {
    setSecureValues(80, 'app-a', { a: '1' })
    setSecureValues(8, 'app-b', { b: '2' })
    expect(secureNames(8)).toEqual({ 'app-b': ['b'] })
  })

  it('returns an empty object for an unknown app', () => {
    expect(secureValues(999, 'nope')).toEqual({})
  })

  it('hands out a copy, so callers cannot change what is held', () => {
    setSecureValues(9, 'app-a', { a: '1' })
    secureValues(9, 'app-a').a = 'tampered'
    expect(secureValues(9, 'app-a')).toEqual({ a: '1' })
  })
})
