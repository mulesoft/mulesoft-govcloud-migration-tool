/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { Fragment, useState, type ReactNode, type JSX } from 'react'
import { ASSET_STATUSES, type AssetStatus, type ConsolidatedRow, type ConsolidatedStep, type WorkspaceModule } from '../../../shared/workspaceTypes'
import { useCatalogQuery } from './useCatalogQuery'
import StepMessage from './StepMessage'
import { ASSET_STATUS_LABELS, ASSET_STATUS_PILL, RUN_RESULT_PILL, ageText, assetStatusText } from './workspaceView'
import HelpButton from '../help/HelpButton'
import { stepCounts } from './reportExport'

// Report's consolidated view (F55): every Discover object in the wave's scope as the last sync left it, with the
// plan steps on it and its parts (current plan and the wave's runs). Collapsed until opened, so it reads nothing until then.

interface Props {
  waveId: number
  module: WorkspaceModule
  label: (category: string) => string
  order: (category: string) => number
}

export default function ConsolidatedReport({ waveId, module, label, order }: Props): JSX.Element {
  const [open, setOpen] = useState(false)
  const [status, setStatus] = useState<AssetStatus | ''>('')
  const [selectedOnly, setSelectedOnly] = useState(false)
  const q = useCatalogQuery(open ? `consolidated:${waveId}:${module}` : null, () => window.api.getConsolidatedReport({ waveId, module }))
  const now = Date.now()
  const all = q.data?.rows ?? []
  const counts = new Map<AssetStatus, number>()
  for (const r of all) counts.set(r.status, (counts.get(r.status) ?? 0) + 1)
  const rows = all
    .filter((r) => (!status || r.status === status) && (!selectedOnly || r.selected))
    .sort((a, b) => order(a.category) - order(b.category) || a.name.localeCompare(b.name))
  const sections = [...new Set(rows.map((r) => r.category))].map((c) => ({ category: c, rows: rows.filter((r) => r.category === c) }))

  return (
    <details className="card asset-section" open={open} onToggle={(e) => e.target === e.currentTarget && setOpen(e.currentTarget.open)}>
      <summary>
        <span className="asset-section-title">
          Consolidated report (current state) {q.data && <span className="muted">({all.length})</span>}
        </span>
        <HelpButton page="report" section="consolidated" />
      </summary>
      <p className="note">
        Every object Discover found in the wave&apos;s scope, as of its last sync, with every step the plan or this
        wave&apos;s runs have on it and its parts. Sync Discover first for the current state of the target.
      </p>
      <div className="asset-sync">
        <select value={status} onChange={(e) => setStatus(e.target.value as AssetStatus | '')} aria-label="Status">
          <option value="">All statuses ({all.length})</option>
          {ASSET_STATUSES.filter((s) => counts.has(s)).map((s) => (
            <option key={s} value={s}>
              {ASSET_STATUS_LABELS[s]} ({counts.get(s)})
            </option>
          ))}
        </select>
        <label className="row">
          <input type="checkbox" checked={selectedOnly} onChange={(e) => setSelectedOnly(e.target.checked)} />
          Selected in the wave only
        </label>
        <button type="button" onClick={() => q.reload()} disabled={q.loading}>
          ↻ Refresh
        </button>
        {q.loading && <span className="muted">Loading…</span>}
        {q.error && <span className="status-error">{q.error}</span>}
      </div>
      {q.data && sections.length === 0 && <p className="muted">No objects match.</p>}
      {sections.map((s) => (
        <details key={s.category} className="card asset-section" open>
          <summary>
            <span className="asset-section-title">
              {label(s.category)} <span className="muted">({s.rows.length})</span>
            </span>
          </summary>
          <table className="inventory-table fixed-cols">
            <colgroup>
              <col className="col-name" />
              <col className="col-status" />
              <col className="col-target" />
              <col className="col-result" />
              <col />
              <col className="col-updated" />
            </colgroup>
            <thead>
              <tr>
                <th scope="col">Name</th>
                <th scope="col">Status</th>
                <th scope="col">Target</th>
                <th scope="col">Last run</th>
                <th scope="col">Details</th>
                <th scope="col">Synced</th>
              </tr>
            </thead>
            <tbody>
              {s.rows.map((r) => (
                <Row key={`${r.category}:${r.objectId}`} r={r} now={now} label={label} />
              ))}
            </tbody>
          </table>
        </details>
      ))}
      {q.data && q.data.otherSteps.length > 0 && (
        <details className="card asset-section">
          <summary>
            <span className="asset-section-title">
              Other plan steps <span className="muted">({q.data.otherSteps.length})</span>
            </span>
          </summary>
          <p className="note">
            Steps on no one Discover object here: follow-up steps, Exchange dependencies from outside the org, and steps
            whose object is out of the wave&apos;s scope now.
          </p>
          <StepsTable steps={q.data.otherSteps} label={label} />
        </details>
      )}
    </details>
  )
}

function StepResult({ s }: { s: ConsolidatedStep | null }): ReactNode {
  if (s?.run) {
    return (
      <>
        <span className={RUN_RESULT_PILL[s.run.status]}>{s.run.status}</span>
        <div className="note">
          #{s.run.runId} · {s.action}
        </div>
      </>
    )
  }
  if (s?.inCurrentPlan) return <span className="pill pill-queued">planned: {s.action}</span>
  return <span className="muted">Not run</span>
}

function partsText(parts: ConsolidatedStep[]): string {
  const c = stepCounts(parts)
  const bits = [
    c.done && `${c.done} done`,
    c.failed && `${c.failed} failed`,
    c.skipped && `${c.skipped} skipped`,
    c.running && `${c.running} running`,
    c.notRun && `${c.notRun} not run`
  ].filter(Boolean)
  return `${parts.length} part step${parts.length === 1 ? '' : 's'}: ${bits.join(', ')}`
}

function StepsTable({ steps, label }: { steps: ConsolidatedStep[]; label: (category: string) => string }): JSX.Element {
  return (
    <table className="inventory-table fixed-cols">
      <colgroup>
        <col className="col-name" />
        <col className="col-action" />
        <col className="col-result" />
        <col className="col-target" />
        <col />
      </colgroup>
      <thead>
        <tr>
          <th scope="col">Step</th>
          <th scope="col">Plan</th>
          <th scope="col">Result</th>
          <th scope="col">Target</th>
          <th scope="col">Details</th>
        </tr>
      </thead>
      <tbody>
        {steps.map((s) => (
          <tr key={`${s.category}:${s.sourceObjectId}`}>
            <td>
              {s.name ?? s.sourceObjectId}
              <div className="note">{label(s.category)}</div>
            </td>
            <td>
              {s.action}
              {!s.inCurrentPlan && <div className="note">Not in the current plan</div>}
            </td>
            <td>
              <StepResult s={s} />
            </td>
            <td className="mono-cell">{s.run?.targetObjectId ?? '—'}</td>
            <td>{s.run?.message ? <StepMessage message={s.run.message} /> : s.reason && <span className="note">{s.reason}</span>}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function Row({ r, now, label }: { r: ConsolidatedRow; now: number; label: (category: string) => string }): JSX.Element {
  const [showParts, setShowParts] = useState(false)
  const failedParts = r.parts.some((s) => s.run?.status === 'failed')
  return (
    <Fragment>
      <tr>
        <td>
          {r.name}
          {(r.bgName || r.envName) && <div className="note">{[r.bgName, r.envName].filter(Boolean).join(' / ')}</div>}
          {!r.selected && <div className="note">Not selected</div>}
        </td>
        <td>
          <span className={ASSET_STATUS_PILL[r.status]}>{assetStatusText(r.status, r.reconcileStatus, r.diffCount, r.followUps)}</span>
          {r.differingFields.length > 0 && <div className="note">{r.differingFields.join(', ')}</div>}
          {r.acknowledgedAt && r.ackReason && <div className="note">Acknowledged: {r.ackReason}</div>}
        </td>
        <td className="mono-cell">
          {r.targetObjectName ?? '—'}
          {r.targetObjectId && r.targetObjectId !== r.targetObjectName && <div className="note">{r.targetObjectId}</div>}
        </td>
        <td>
          <StepResult s={r.step} />
          {r.parts.length > 0 && (
            <div>
              <button type="button" className={`link${failedParts ? ' status-warn' : ''}`} aria-expanded={showParts} onClick={() => setShowParts((v) => !v)}>
                {showParts ? '▾' : '▸'} {partsText(r.parts)}
              </button>
            </div>
          )}
        </td>
        <td>
          {r.step?.run?.message ? <StepMessage message={r.step.run.message} /> : r.step?.reason && <span className="note">{r.step.reason}</span>}
          {r.followUpNotes.map((n, i) => (
            <div key={i} className="note">
              Follow-up {n}
            </div>
          ))}
        </td>
        <td title={r.lastReconciledAt ? new Date(r.lastReconciledAt).toLocaleString() : undefined}>
          {r.lastReconciledAt ? ageText(r.lastReconciledAt, now) : '—'}
        </td>
      </tr>
      {showParts && (
        <tr>
          <td colSpan={6}>
            <StepsTable steps={r.parts} label={label} />
          </td>
        </tr>
      )}
    </Fragment>
  )
}
