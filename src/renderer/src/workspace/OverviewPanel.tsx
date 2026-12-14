/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { Fragment, useEffect, useState, type JSX } from 'react'
import type { FollowUp, FollowUpHistoryEntry, ScopeStructure, Wave, WaveScopeEntry } from '../../../shared/workspaceTypes'
import HelpButton from '../help/HelpButton'
import { useHelpPage } from '../help/HelpContext'
import RunLogs from './RunLogs'
import ResolveFollowUpDialog from './ResolveFollowUpDialog'
import { invalidateCatalog } from './useCatalogQuery'
import { discoverStatusText, followUpName, howToResolve, kindLabel, tabLabel, typeLabel } from './followUpView'
import { ageText, scopeSummary, type DiscoverFocus } from './workspaceView'

// Overview tab, W-3 slice: the open waves and the current wave's follow-ups, each with its tab,
// object, Discover status, Open in Discover, Resolve and history (F12).
// The progress matrix and recent runs land with the module ports (§3.1).
// Below them, the login session logs (RUN_LOGS_PLAN.md L-3).

interface Props {
  // The archived ones too when showArchived is on.
  waves: Wave[]
  archivedCount: number
  showArchived: boolean
  onShowArchived: (on: boolean) => void
  currentWaveId?: number
  structure?: ScopeStructure
  onOpen: (waveId: number) => void
  onEdit: (waveId: number) => void
  onNew: () => void
  // Unset while the wave is read-only (its tabs are closed).
  onOpenInDiscover?: (to: Omit<DiscoverFocus, 'n'>) => void
}

export default function OverviewPanel({
  waves,
  archivedCount,
  showArchived,
  onShowArchived,
  currentWaveId,
  structure,
  onOpen,
  onEdit,
  onNew,
  onOpenInDiscover
}: Props): JSX.Element {
  const [scopes, setScopes] = useState<Record<number, WaveScopeEntry[]>>({})
  const [followUps, setFollowUps] = useState<FollowUp[]>([])
  const [error, setError] = useState<string>()
  const [history, setHistory] = useState<{ followUpId: number; rows?: FollowUpHistoryEntry[] }>()
  const [resolving, setResolving] = useState<FollowUp>()
  const [showResolved, setShowResolved] = useState(false)
  const [reload, setReload] = useState(0)
  useHelpPage('overview')

  function toggleHistory(followUpId: number): void {
    if (history?.followUpId === followUpId) {
      setHistory(undefined)
      return
    }
    setHistory({ followUpId })
    window.api
      .followUpHistory({ followUpId })
      .then((rows) => setHistory((h) => (h?.followUpId === followUpId ? { followUpId, rows } : h)))
      .catch((err: Error) => setError(err.message))
  }

  useEffect(() => {
    let cancelled = false
    Promise.all(waves.map(async (w) => [w.id, await window.api.getWaveScope({ waveId: w.id })] as const))
      .then((pairs) => {
        if (!cancelled) setScopes(Object.fromEntries(pairs))
      })
      .catch((err: Error) => !cancelled && setError(err.message))
    return () => {
      cancelled = true
    }
  }, [waves])

  useEffect(() => {
    let cancelled = false
    if (currentWaveId === undefined) {
      setFollowUps([])
      return
    }
    window.api
      .listFollowUps({ waveId: currentWaveId, includeResolved: showResolved })
      .then((rows) => !cancelled && setFollowUps(rows))
      .catch((err: Error) => !cancelled && setError(err.message))
    return () => {
      cancelled = true
    }
  }, [currentWaveId, reload, showResolved])

  const now = Date.now()

  return (
    <div className="screen">
      <div className="screen-title">
        <h2>Overview</h2>
        <HelpButton page="overview" />
      </div>
      {error && <p className="status-error">{error}</p>}

      <div className="card">
        <div className="actions">
          <h3>
            Waves
            <HelpButton page="overview" section="waves" />
          </h3>
          <label className="ws-toggle">
            <input type="checkbox" checked={showArchived} onChange={(e) => onShowArchived(e.target.checked)} />
            Show archived ({archivedCount})
          </label>
          <button type="button" onClick={onNew}>
            New wave
          </button>
        </div>
        {waves.length === 0 ? (
          <p className="muted">
            {archivedCount > 0 ? 'Every wave is archived. Tick Show archived to see them.' : 'No waves for this source and target org yet.'}
          </p>
        ) : (
          <table className="inventory-table">
            <thead>
              <tr>
                <th scope="col">Wave</th>
                <th scope="col">Owner</th>
                <th scope="col">Scope</th>
                <th scope="col">Status</th>
                <th scope="col">Last activity</th>
                <th scope="col">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {waves.map((w) => (
                <tr key={w.id} className={w.id === currentWaveId ? 'row-current' : w.status === 'archived' ? 'muted' : undefined}>
                  <td>
                    {w.name}
                    {w.notes && <div className="note">{w.notes}</div>}
                  </td>
                  <td>{w.owner}</td>
                  <td>{scopes[w.id] ? scopeSummary(scopes[w.id], structure) : '…'}</td>
                  <td>{w.status}</td>
                  <td title={new Date(w.updatedAt).toLocaleString()}>{ageText(w.updatedAt, now)}</td>
                  <td className="row-actions">
                    {w.id !== currentWaveId && (
                      <button type="button" onClick={() => onOpen(w.id)}>
                        Open
                      </button>
                    )}
                    <button type="button" onClick={() => onEdit(w.id)}>
                      Edit
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="card">
        <div className="drawer-section-head">
          <h3>
            {showResolved ? 'Follow-ups' : 'Open follow-ups'}
            {currentWaveId === undefined ? '' : ' in this wave'}
            <HelpButton page="overview" section="follow-ups" />
          </h3>
          {currentWaveId !== undefined && (
            <label className="row">
              <input type="checkbox" checked={showResolved} onChange={(e) => setShowResolved(e.target.checked)} />
              Show resolved
            </label>
          )}
        </div>
        {followUps.length === 0 ? (
          <p className="muted">None. Manual steps the tool can&apos;t do are listed here once the modules move into waves.</p>
        ) : (
          <table className="inventory-table">
            <tbody>
              {followUps.map((f) => (
                <Fragment key={f.id}>
                  <tr>
                    <td>
                      {tabLabel(f.module)}
                      <div className="note">{kindLabel(f)}</div>
                    </td>
                    <td>
                      {followUpName(f)}
                      <div className="note">
                        {typeLabel(f.module, f.discover?.link === 'self' ? f.discover.category : f.category)}
                        {discoverStatusText(f) && ` · ${discoverStatusText(f)}`}
                      </div>
                    </td>
                    <td>
                      {f.whatToDo}
                      {!f.resolvedAt && <div className="note">How to resolve: {howToResolve(f)}</div>}
                    </td>
                    <td className="row-actions">
                      {f.discover && onOpenInDiscover && (
                        <button
                          type="button"
                          onClick={() => onOpenInDiscover({ module: f.module, category: f.discover!.category, objectId: f.discover!.objectId })}
                        >
                          Open in Discover
                        </button>
                      )}
                      {f.resolvedAt ? (
                        <span className="muted" title={new Date(f.resolvedAt).toLocaleString()}>
                          Resolved {ageText(f.resolvedAt, now)}
                          {f.resolvedBy && <div className="note">{f.resolvedBy}</div>}
                          {f.resolutionNote && <div className="note">Reason: {f.resolutionNote}</div>}
                        </span>
                      ) : (
                        <button type="button" onClick={() => setResolving(f)}>
                          Resolve
                        </button>
                      )}
                      <button type="button" aria-expanded={history?.followUpId === f.id} onClick={() => toggleHistory(f.id)}>
                        History
                      </button>
                    </td>
                  </tr>
                  {history?.followUpId === f.id && (
                    <tr>
                      <td colSpan={4}>
                        {!history.rows ? (
                          <p className="muted">Loading…</p>
                        ) : history.rows.length === 0 ? (
                          <p className="muted">No history recorded (raised before history was kept).</p>
                        ) : (
                          <table className="inventory-table">
                            <thead>
                              <tr>
                                <th scope="col">When</th>
                                <th scope="col">Event</th>
                                <th scope="col">By</th>
                                <th scope="col">Run</th>
                                <th scope="col">What to do</th>
                              </tr>
                            </thead>
                            <tbody>
                              {history.rows.map((h) => (
                                <tr key={h.id}>
                                  <td title={new Date(h.at).toLocaleString()}>{ageText(h.at, now)}</td>
                                  <td>{h.event}</td>
                                  <td>{h.actor}</td>
                                  <td>{h.runId === null ? '—' : `run #${h.runId}`}</td>
                                  <td>
                                    {h.whatToDo}
                                    {h.note && <div className="note">Reason: {h.note}</div>}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        )}
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {resolving && (
        <ResolveFollowUpDialog
          followUp={resolving}
          name={followUpName(resolving)}
          categoryLabel={typeLabel(resolving.module, resolving.category)}
          kindLabel={kindLabel(resolving)}
          onClose={() => setResolving(undefined)}
          onResolved={() => {
            setResolving(undefined)
            setReload((n) => n + 1)
            invalidateCatalog()
          }}
        />
      )}

      <RunLogs />
    </div>
  )
}
