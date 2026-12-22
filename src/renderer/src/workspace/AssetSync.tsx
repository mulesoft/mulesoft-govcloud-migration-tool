/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { useEffect, useRef, useState, type ReactNode, type JSX } from 'react'
import type { WorkspaceModule } from '../../../shared/workspaceTypes'
import { invalidateCatalog } from './useCatalogQuery'
import { ageText, bgLabel, isStale, loadAutoSync } from './workspaceView'
import HelpButton from '../help/HelpButton'

// "Sync from Anypoint" for a module's Discover page (§6.4): reads source and
// target, saves both snapshots and re-reconciles every category (Access
// Management: the wave's business groups, plus the org-level ones). Exchange
// syncs per business group, API Manager and Anypoint MQ per environment:
// every scope one, or those of the business group the page filters on.

interface Props {
  waveId: number
  module: WorkspaceModule
  // The page's business group filter ('' = all).
  bgId: string
  // undefined until the first page has loaded; null when never synced.
  syncedAt: string | null | undefined
  // What the last sync couldn't read (a region, a business group), kept until the next sync.
  warnings?: string[]
  // Shown right after the Sync button.
  children?: ReactNode
}

// Auto-sync on open skips a module synced more recently than this (§6.2).
const AUTO_SYNC_AFTER_MS = 10 * 60 * 1000
// The module's sync in flight, so a remounted page shows it and joins it.
const runningSyncs = new Map<WorkspaceModule, Promise<void>>()

export default function AssetSync({ waveId, module, bgId, syncedAt, warnings, children }: Props): JSX.Element {
  const [syncing, setSyncing] = useState(false)
  const [syncError, setSyncError] = useState<string>()
  const autoSyncChecked = useRef(false)
  const now = Date.now()

  const perBg = module === 'exchange' || module === 'api_manager' || module === 'anypoint_mq' || module === 'runtime_manager' || module === 'network_configurations'

  async function moduleSync(onlyStale: boolean): Promise<void> {
    if (!perBg) {
      await window.api.reconcilePhase({ phase: module, waveId })
      return
    }
    const r = await window.api.syncModule({ waveId, module, bgId: bgId || undefined, onlyStale })
    if (r.errors.length > 0) {
      throw new Error(r.errors.map((e) => `${bgLabel(e.bgName, e.bgId)}: ${e.message}`).join(' · '))
    }
  }

  async function sync(onlyStale = false): Promise<void> {
    setSyncing(true)
    setSyncError(undefined)
    let run = runningSyncs.get(module)
    if (!run) {
      run = moduleSync(onlyStale)
        .finally(() => {
          runningSyncs.delete(module)
          invalidateCatalog()
        })
      runningSyncs.set(module, run)
    }
    try {
      await run
    } catch (err) {
      setSyncError((err as Error).message)
    } finally {
      setSyncing(false)
    }
  }

  // Auto-sync on: the first load syncs once if the module was never synced
  // or not in the last 10 minutes.
  useEffect(() => {
    if (syncedAt === undefined || autoSyncChecked.current) return
    autoSyncChecked.current = true
    const fresh = syncedAt && Date.now() - new Date(syncedAt).getTime() < AUTO_SYNC_AFTER_MS
    if (runningSyncs.has(module) || (loadAutoSync() && !fresh)) void sync(true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [syncedAt])

  return (
    <div className="asset-sync">
      <button type="button" onClick={() => void sync()} disabled={syncing}>
        {syncing ? 'Syncing…' : perBg && bgId ? '↻ Sync this business group' : '↻ Sync from Anypoint'}
      </button>
      <HelpButton page="discover" section="sync" />
      {children}
      <span className={syncedAt && isStale(syncedAt, now) ? 'status-warn' : 'muted'}>
        {syncing
          ? 'Reading source and target and comparing them. This can take a minute.'
          : syncedAt
            ? `Last synced ${ageText(syncedAt, now)}`
            : syncedAt === null
              ? 'Never synced. Sync to load the source and target.'
              : ''}
      </span>
      {syncError && <span className="status-error">{syncError}</span>}
      {!syncing && !!warnings?.length && (
        <div className="sync-warnings">
          {warnings.map((w) => {
            const { unit, lines } = warningParts(w)
            return (
              <div key={w} className="status-warn">
                ⚠ {unit && <strong>{unit}</strong>}
                {lines.length === 1 ? (
                  lines[0]
                ) : (
                  <ul>
                    {lines.map((l, i) => (
                      <li key={i}>{l}</li>
                    ))}
                  </ul>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

// A unit's warnings are "unit: one · two · …" (assets.ts unitWarnings): the unit as a heading, each part a bullet.
// A warning of one part stays one line, as written.
export function warningParts(w: string): { unit?: string; lines: string[] } {
  const parts = w.split(' · ')
  if (parts.length === 1) return { lines: [w] }
  const at = parts[0].indexOf(': ')
  if (at < 0) return { lines: parts }
  return { unit: parts[0].slice(0, at), lines: [parts[0].slice(at + 2), ...parts.slice(1)] }
}
