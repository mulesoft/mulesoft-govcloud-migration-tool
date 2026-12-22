/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { DEFAULT_IDLE_SIGN_OUT, idlePhase, isIdleSignOutMinutes, type IdleSignOutMinutes } from '../../shared/idleSignOut'

// The user's choice, kept in localStorage like the other small UI preferences.
const KEY = 'govcloud.idleSignOutMinutes'

export function getIdleSignOut(): IdleSignOutMinutes {
  try {
    const v = Number(localStorage.getItem(KEY))
    return isIdleSignOutMinutes(v) ? v : DEFAULT_IDLE_SIGN_OUT
  } catch {
    return DEFAULT_IDLE_SIGN_OUT
  }
}

export function setIdleSignOut(v: IdleSignOutMinutes): void {
  try {
    localStorage.setItem(KEY, String(v))
  } catch {
    // The choice just isn't remembered.
  }
}

// What counts as activity: anything the user does in the window.
const ACTIVITY = ['pointerdown', 'pointermove', 'keydown', 'wheel'] as const

// Signs out of both orgs once nothing has been done in the tool for `minutes`, while `enabled` (someone is signed
// in). From 5 minutes before, `msLeft` counts down for the warning; only `stay()` ends it, not a stray mouse move.
// A running Execute counts as activity; main checks again before it signs out.
export function useIdleSignOut({
  enabled,
  minutes,
  onSignedOut
}: {
  enabled: boolean
  minutes: IdleSignOutMinutes
  onSignedOut: () => void
}): { msLeft?: number; stay: () => void } {
  const last = useRef(Date.now())
  const warning = useRef(false)
  const signedOut = useRef(onSignedOut)
  signedOut.current = onSignedOut
  const [msLeft, setMsLeft] = useState<number>()

  const stay = useCallback(() => {
    last.current = Date.now()
    warning.current = false
    setMsLeft(undefined)
  }, [])

  useEffect(() => {
    if (!enabled) return
    stay()
    const touch = (): void => {
      if (!warning.current) last.current = Date.now()
    }
    for (const e of ACTIVITY) window.addEventListener(e, touch, { capture: true, passive: true })

    let busy = false
    // Every second, against the clock: a timer that slept (laptop closed) still signs out when it wakes.
    const timer = setInterval(() => {
      if (busy) return
      const p = idlePhase(last.current, Date.now(), minutes)
      if (p.phase === 'active') {
        if (warning.current) stay()
        return
      }
      busy = true
      void (async () => {
        try {
          if (await window.api.isRunActive()) return stay()
          if (p.phase === 'warning') {
            warning.current = true
            setMsLeft(p.msLeft)
            return
          }
          const r = await window.api.idleSignOut({ minutes })
          stay()
          if (r.signedOut) signedOut.current()
        } catch {
          // Tried again on the next tick.
        } finally {
          busy = false
        }
      })()
    }, 1000)

    return () => {
      clearInterval(timer)
      for (const e of ACTIVITY) window.removeEventListener(e, touch, { capture: true })
      warning.current = false
      setMsLeft(undefined)
    }
  }, [enabled, minutes, stay])

  return { msLeft, stay }
}
