/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { useEffect, useState, type JSX } from 'react'
import type { BgCreateOverrides, BgCreateView } from '../../../shared/businessGroupCreate'
import HelpButton from '../help/HelpButton'

// Access Management Plan drawer, business group create steps: what the create sends. Name, parent and owner are set by
// the run; each entitlement starts at the source's value and can be changed (e.g. when the target parent has fewer
// load balancers or network connections to give). Saved with the wave; Execute reads it when the run starts.

const shown = (v: number | boolean): string => (typeof v === 'boolean' ? (v ? 'yes' : 'no') : String(v))

export default function BusinessGroupCreatePanel({ waveId, bgId }: { waveId: number; bgId: string }): JSX.Element {
  const [view, setView] = useState<BgCreateView>()
  const [draft, setDraft] = useState<Record<string, number | boolean>>({})
  const [loadError, setLoadError] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const [savedAt, setSavedAt] = useState<string>()

  async function load(): Promise<void> {
    setLoadError(undefined)
    try {
      const v = await window.api.getBusinessGroupCreate({ waveId, bgId })
      setView(v)
      setDraft(Object.fromEntries(v.fields.map((f) => [f.path, f.saved ?? f.source])))
    } catch (err) {
      setLoadError((err as Error).message)
    }
  }

  useEffect(() => {
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [waveId, bgId])

  async function save(reset: boolean): Promise<void> {
    if (!view) return
    setBusy(true)
    setError(undefined)
    try {
      // Only what differs from the source is saved; the rest keeps following the source.
      const changed: BgCreateOverrides = {}
      for (const f of view.fields) if (draft[f.path] !== f.source) changed[f.path] = draft[f.path]
      const entitlements = reset || Object.keys(changed).length === 0 ? null : changed
      await window.api.setBusinessGroupCreate({ waveId, bgId, entitlements })
      setSavedAt(entitlements ? 'Saved. The next run sends these values.' : 'Back to the source values.')
      await load()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  if (loadError) {
    return (
      <>
        <h4>Create request</h4>
        <p className="status-error">Couldn&apos;t read the create request: {loadError}</p>
        <button type="button" onClick={() => void load()}>
          Try again
        </button>
      </>
    )
  }
  if (!view) return <p className="muted">Reading the create request…</p>

  const over = view.fields.filter((f) => f.kind === 'number' && f.parentFree !== undefined && Number(draft[f.path]) > f.parentFree)
  const changedCount = view.fields.filter((f) => draft[f.path] !== f.source).length

  return (
    <>
      <h4>
        Create request
        <HelpButton page="access-management" section="plan-bg-create" />
      </h4>
      <p className="muted">
        What the run sends to create this business group. Entitlements start at the source&apos;s values; change any the
        target can&apos;t give. A value of 0 or &quot;no&quot; isn&apos;t sent.
      </p>
      <dl className="drawer-ids">
        <div className="drawer-pair">
          <dt>Name</dt>
          <dd>{view.name} (as in the source: the tool finds it in the target by name)</dd>
        </div>
        <div className="drawer-pair">
          <dt>Parent in the target</dt>
          <dd>
            {view.parent.name}
            {view.parent.note && <div className="note">{view.parent.note}</div>}
          </dd>
        </div>
        <div className="drawer-pair">
          <dt>Owner</dt>
          <dd>{view.owner} (the user signed in to the target)</dd>
        </div>
      </dl>

      <table className="inventory-table bg-create-table">
        <thead>
          <tr>
            <th scope="col">Entitlement</th>
            <th scope="col">Source</th>
            <th scope="col">Send</th>
            <th scope="col" title="What the target parent has left: its assigned minus what its business groups already have">
              Parent free
            </th>
          </tr>
        </thead>
        <tbody>
          {view.fields.map((f) => {
            const value = draft[f.path]
            const tooMuch = f.kind === 'number' && f.parentFree !== undefined && Number(value) > f.parentFree
            return (
              <tr key={f.path} className={tooMuch ? 'row-warn' : undefined}>
                <td>{f.label}</td>
                <td className="muted">{shown(f.source)}</td>
                <td>
                  {f.kind === 'boolean' ? (
                    <input
                      type="checkbox"
                      aria-label={f.label}
                      checked={value === true}
                      onChange={(e) => setDraft((d) => ({ ...d, [f.path]: e.target.checked }))}
                    />
                  ) : (
                    <input
                      type="number"
                      aria-label={f.label}
                      min={0}
                      step={f.decimals ? 0.1 : 1}
                      value={String(value)}
                      onChange={(e) => setDraft((d) => ({ ...d, [f.path]: e.target.value === '' ? 0 : Number(e.target.value) }))}
                    />
                  )}
                  {value !== f.source && <span className="note"> changed</span>}
                </td>
                <td className={tooMuch ? 'status-warn' : 'muted'}>{f.parentFree ?? '—'}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
      {view.parentReadError && <p className="note">Couldn&apos;t read the target parent&apos;s capacity: {view.parentReadError}</p>}
      {over.length > 0 && (
        <p className="status-warn">
          More than the target parent has free: {over.map((f) => f.label).join(', ')}. The create will fail unless you lower
          them, or raise the parent&apos;s in the target first.
        </p>
      )}
      <p className="row deploy-actions">
        <button type="button" className="primary" disabled={busy} onClick={() => void save(false)}>
          {busy ? 'Saving…' : 'Save create request'}
        </button>
        <button type="button" disabled={busy || (changedCount === 0 && !view.fields.some((f) => f.saved !== undefined))} onClick={() => void save(true)}>
          Use the source values
        </button>
        {savedAt && !error && <span className="status-ok">{savedAt}</span>}
        {error && <span className="status-error">{error}</span>}
      </p>
    </>
  )
}
