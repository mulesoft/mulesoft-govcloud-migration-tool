/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { describe, expect, it } from 'vitest'
import { DEFAULT_IDLE_SIGN_OUT, IDLE_WARNING_MS, idleLabel, idlePhase, isIdleSignOutMinutes } from '../idleSignOut'

const MIN = 60 * 1000
const T0 = Date.UTC(2026, 11, 3, 9, 0, 0)

describe('idlePhase', () => {
  it('defaults to an hour', () => {
    expect(DEFAULT_IDLE_SIGN_OUT).toBe(60)
  })

  it('is active until the warning, which starts 5 minutes before the end', () => {
    expect(idlePhase(T0, T0, 60)).toEqual({ phase: 'active' })
    expect(idlePhase(T0, T0 + 55 * MIN - 1, 60)).toEqual({ phase: 'active' })
    expect(idlePhase(T0, T0 + 55 * MIN, 60)).toEqual({ phase: 'warning', msLeft: IDLE_WARNING_MS })
    expect(idlePhase(T0, T0 + 59 * MIN, 60)).toEqual({ phase: 'warning', msLeft: MIN })
  })

  it('expires at the chosen time', () => {
    expect(idlePhase(T0, T0 + 60 * MIN, 60)).toEqual({ phase: 'expired' })
    expect(idlePhase(T0, T0 + 15 * MIN, 15)).toEqual({ phase: 'expired' })
    expect(idlePhase(T0, T0 + 15 * MIN, 30)).toEqual({ phase: 'active' })
  })

  it('expires at once after a long sleep', () => {
    expect(idlePhase(T0, T0 + 3 * 60 * MIN, 60)).toEqual({ phase: 'expired' })
  })
})

describe('the choices', () => {
  it('takes only the listed minutes', () => {
    expect(isIdleSignOutMinutes(15)).toBe(true)
    expect(isIdleSignOutMinutes(240)).toBe(true)
    expect(isIdleSignOutMinutes(0)).toBe(false)
    expect(isIdleSignOutMinutes(45)).toBe(false)
    expect(isIdleSignOutMinutes('60')).toBe(false)
    expect(isIdleSignOutMinutes(null)).toBe(false)
  })

  it('reads as minutes or hours', () => {
    expect(idleLabel(15)).toBe('15 minutes')
    expect(idleLabel(60)).toBe('1 hour')
    expect(idleLabel(240)).toBe('4 hours')
  })
})
