/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { useCallback, useEffect, useState } from 'react'

// Small catalog read hook (MIGRATION_WORKSPACE_PLAN.md §8, decision Q3).
// Identical keys in flight share one IPC call; invalidateCatalog() after a
// write makes every mounted query re-read. The previous data stays on screen
// while a re-read runs, so tables don't flash.

const inflight = new Map<string, Promise<unknown>>()
const listeners = new Set<() => void>()
let version = 0

export function invalidateCatalog(): void {
  version++
  for (const l of listeners) l()
}

export interface CatalogQuery<T> {
  data?: T
  error?: string
  loading: boolean
  reload: () => void
}

// key null = don't run (e.g. no wave yet).
export function useCatalogQuery<T>(key: string | null, fn: () => Promise<T>): CatalogQuery<T> {
  const [data, setData] = useState<T>()
  const [error, setError] = useState<string>()
  const [loading, setLoading] = useState(false)
  const [tick, setTick] = useState(0)

  useEffect(() => {
    const l = (): void => setTick((n) => n + 1)
    listeners.add(l)
    return () => {
      listeners.delete(l)
    }
  }, [])

  useEffect(() => {
    if (key === null) {
      setData(undefined)
      setError(undefined)
      setLoading(false)
      return
    }
    let cancelled = false
    const k = `${version}:${key}`
    let p = inflight.get(k) as Promise<T> | undefined
    if (!p) {
      p = fn()
      inflight.set(k, p)
      void p.finally(() => inflight.delete(k)).catch(() => undefined)
    }
    setLoading(true)
    p.then(
      (v) => {
        if (cancelled) return
        setData(v)
        setError(undefined)
        setLoading(false)
      },
      (err: Error) => {
        if (cancelled) return
        setError(err.message)
        setLoading(false)
      }
    )
    return () => {
      cancelled = true
    }
    // fn is recreated every render; the key identifies the read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, tick])

  const reload = useCallback(() => setTick((n) => n + 1), [])
  return { data, error, loading, reload }
}
