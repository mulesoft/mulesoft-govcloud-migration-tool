/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { useEffect, useState, type JSX } from 'react'
import type { AssetDetail, FollowUp, FollowUpHistoryEntry } from '../../../shared/workspaceTypes'
import ComparedFields from './ComparedFields'
import { ageText } from './workspaceView'
import HelpButton from '../help/HelpButton'

// Resolve a follow-up by hand (Report, Overview, the Discover drawer): shows the follow-up, its
// history and its Discover row's comparison (F12: the row it shows on, not the plan step's id),
// and asks why it's resolved. Main stores the reason
// with the follow-up and its history, and logs the resolve to the session log.

interface Props {
  followUp: FollowUp
  name: string
  categoryLabel: string
  kindLabel: string
  onClose: () => void
  onResolved: () => void
}

const MAX_NOTE = 1000

export default function ResolveFollowUpDialog({ followUp: f, name, categoryLabel, kindLabel, onClose, onResolved }: Props): JSX.Element {
  const [detail, setDetail] = useState<{ data?: AssetDetail; error?: string; loading: boolean }>({ loading: true })
  const [history, setHistory] = useState<FollowUpHistoryEntry[]>()
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string>()
  // Run-level follow-ups and API groups aren't one Discover object; Network objects aren't compared.
  const row = f.discover
  const compared = row?.compared === true
  const isExchange = f.module === 'exchange'
  const isApim = f.module === 'api_manager'

  useEffect(() => {
    let cancelled = false
    if (!row || !row.compared) {
      setDetail({ loading: false })
    } else {
      window.api
        .getAssetDetail({ waveId: f.waveId, module: f.module, category: row.category, objectId: row.objectId })
        .then((data) => !cancelled && setDetail({ data, loading: false }))
        .catch((err: Error) => !cancelled && setDetail({ error: err.message, loading: false }))
    }
    window.api
      .followUpHistory({ followUpId: f.id })
      .then((rows) => !cancelled && setHistory(rows))
      .catch(() => !cancelled && setHistory([]))
    return () => {
      cancelled = true
    }
  }, [f.id, f.waveId, f.module, row])

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && !saving) onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, saving])

  async function resolve(): Promise<void> {
    setSaving(true)
    setError(undefined)
    try {
      await window.api.resolveFollowUp({ followUpId: f.id, note: note.trim() })
      onResolved()
    } catch (err) {
      setError((err as Error).message)
      setSaving(false)
    }
  }

  const now = Date.now()
  const d = detail.data

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="resolve-follow-up-title">
      <div className="modal resolve-follow-up">
        <h2 id="resolve-follow-up-title">
          Resolve follow-up #{f.id}
          <HelpButton page="report" section="resolve" />
        </h2>
        <div className="modal-body">
          <dl className="drawer-ids">
            <dt>Object</dt>
            <dd>
              {name} <span className="muted">· {categoryLabel}</span>
            </dd>
            <dt>Source id</dt>
            <dd className="mono-cell">{f.sourceObjectId}</dd>
            <dt>Kind</dt>
            <dd>{kindLabel}</dd>
            <dt>What to do</dt>
            <dd>{f.whatToDo}</dd>
            <dt>Raised</dt>
            <dd>
              {new Date(f.createdAt).toLocaleString()} · {f.createdBy}
            </dd>
          </dl>

          <h4>Discover comparison</h4>
          {row?.link === 'parent' && (
            <p className="note">Shows {row.name ?? row.objectId}, the object this belongs to.</p>
          )}
          {!row ? (
            <p className="muted">This follow-up isn&apos;t about one object, so there is no Discover comparison.</p>
          ) : !compared ? (
            <p className="muted">Network Configurations objects aren&apos;t compared with the target, so there is no Discover comparison.</p>
          ) : detail.loading ? (
            <p className="muted">Loading…</p>
          ) : detail.error ? (
            <p className="status-error">{detail.error}</p>
          ) : !d || d.mappingId === null ? (
            <p className="muted">No Discover comparison for this object yet. Run Discover to compare it with the target.</p>
          ) : (
            <>
              <dl className="drawer-ids">
                <dt>Status</dt>
                <dd>{d.reconcileStatus ?? '—'}</dd>
                <dt>Target</dt>
                <dd className="mono-cell">
                  {d.targetObjectId ? `${d.targetObjectName ?? ''} ${d.targetObjectId}`.trim() : 'No counterpart in the target yet'}
                </dd>
                <dt>Last reconciled</dt>
                <dd>{d.lastReconciledAt ? new Date(d.lastReconciledAt).toLocaleString() : 'Never'}</dd>
                {d.acknowledgedAt && (
                  <>
                    <dt>Acknowledged</dt>
                    <dd>
                      {new Date(d.acknowledgedAt).toLocaleString()}
                      {d.updatedBy && ` · ${d.updatedBy}`}
                      {d.ackReason && ` — ${d.ackReason}`}
                    </dd>
                  </>
                )}
              </dl>
              {isApim ? (
                <p className="muted">{d.detail ?? (d.targetObjectId ? 'Found in the target.' : '')}</p>
              ) : (
                <ComparedFields detail={d} isExchange={isExchange} />
              )}
            </>
          )}

          <h4>History</h4>
          {!history ? (
            <p className="muted">Loading…</p>
          ) : history.length === 0 ? (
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
                {history.map((h) => (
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

          <div className="drawer-ack">
            <h4>Why is this resolved?</h4>
            <textarea
              aria-label="Reason for resolving (required)"
              placeholder="Required, e.g. fixed by hand in the target; differences accepted by the platform team"
              rows={3}
              maxLength={MAX_NOTE}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
            <p className="note">
              Kept with the follow-up and its history, and written to the session log. {note.length}/{MAX_NOTE}
            </p>
          </div>
          {error && <p className="status-error">{error}</p>}
        </div>

        <div className="actions">
          <button type="button" disabled={saving} onClick={onClose}>
            Cancel
          </button>
          <button type="button" disabled={saving || !note.trim()} onClick={() => void resolve()}>
            {saving ? 'Resolving…' : 'Resolve'}
          </button>
        </div>
      </div>
    </div>
  )
}
