/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { useCallback, useState, type JSX } from 'react'
import type { FollowUp, ModuleReport as Report, ReportRow, WorkspaceModule } from '../../../shared/workspaceTypes'
import { invalidateCatalog, useCatalogQuery } from './useCatalogQuery'
import ResolveFollowUpDialog from './ResolveFollowUpDialog'
import StepMessage from './StepMessage'
import RunStepDrawer from './RunStepDrawer'
import { FOLLOW_UP_LABELS, followUpName } from './followUpView'
import { MODULE_CATEGORIES, PLAN_SECTION_LABELS, RUN_RESULT_PILL, ageText } from './workspaceView'
import StageTitle from './StageTitle'
import HelpButton from '../help/HelpButton'
import ConsolidatedReport from './ConsolidatedReport'
import { consolidatedCsv, download, toCsv } from './reportExport'
import CsvEncodingSelect from './CsvEncodingSelect'
import NetworkSetupReport from './NetworkSetupReport'

// Report stage of a ported module (MIGRATION_WORKSPACE_PLAN.md §5, W-4f):
// each object's latest outcome over the wave's runs, new connected-app client
// ids (API Manager: the D1 client app ids, from the follow-ups), follow-ups
// (Runtime Manager adds Object Store data, protected values and review),
// the run history, and CSV/JSON export. Read-only except Resolve on a
// follow-up, which asks why (ResolveFollowUpDialog).

interface Props {
  waveId: number
  module: WorkspaceModule
  title: string
  onBack: () => void
}

const DONE = new Set(['created', 'updated', 'invited'])

// "client_id <source> → <target>" in a D1 follow-up.
const D1_IDS = /client_id (\S+) → (\S+?)\.?(?=\s|$)/

const STEP_COLUMNS: (keyof ReportRow)[] = [
  'runId',
  'seq',
  'category',
  'name',
  'sourceObjectId',
  'action',
  'status',
  'targetObjectId',
  'message',
  'finishedAt'
]
const FOLLOW_UP_COLUMNS: (keyof FollowUp)[] = [
  'id',
  'category',
  'sourceObjectId',
  'reason',
  'whatToDo',
  'createdBy',
  'createdAt',
  'resolvedBy',
  'resolvedAt',
  'resolutionNote',
  'flag'
]

export default function ModuleReport({ waveId, module, title, onBack }: Props): JSX.Element {
  const q = useCatalogQuery(`report:${waveId}:${module}`, () => window.api.getReport({ waveId, module }))
  const [showSkipped, setShowSkipped] = useState(false)
  const [showResolved, setShowResolved] = useState(false)
  const [resolving, setResolving] = useState<FollowUp>()
  // The step whose result drawer is open: "runId:seq".
  const [openKey, setOpenKey] = useState<string | null>(null)
  const close = useCallback(() => setOpenKey(null), [])
  const keyOf = (r: ReportRow): string => `${r.runId}:${r.seq}`
  const report: Report | undefined = q.data
  const now = Date.now()
  const categories = MODULE_CATEGORIES[module] ?? []
  // Plan step types (API Manager) come after the asset table categories, in plan order.
  const steps = Object.keys(PLAN_SECTION_LABELS[module] ?? {})
  const label = (key: string): string =>
    categories.find((c) => c.key === key)?.plural ?? PLAN_SECTION_LABELS[module]?.[key] ?? key
  const order = (key: string): number => {
    const i = categories.findIndex((c) => c.key === key)
    if (i >= 0) return i
    const j = steps.indexOf(key)
    return categories.length + (j < 0 ? steps.length : j)
  }

  const latest = [...(report?.latest ?? [])].sort(
    (a, b) => order(a.category) - order(b.category) || (a.name ?? '').localeCompare(b.name ?? '')
  )
  const shown = showSkipped ? latest : latest.filter((r) => r.status !== 'skipped')
  const sections = [...new Set(shown.map((r) => r.category))].map((c) => ({ category: c, rows: shown.filter((r) => r.category === c) }))
  // Each connected app a run of the wave created, from the run that created it: a later run that updates or skips it
  // doesn't drop it (F21). Older runs marked one whose scopes then failed as failed, with its target id.
  const created = (r: ReportRow): boolean =>
    r.category === 'connected_apps' && !!r.targetObjectId && (r.status === 'created' || (r.status === 'failed' && !!r.message?.includes('scopes not applied')))
  // Runs are newest first, so the oldest (creating) run's row is set last and kept.
  const newClients = [...new Map((report?.runs ?? []).flatMap((x) => x.rows.filter(created)).map((r) => [r.sourceObjectId, r])).values()].sort(
    (a, b) => (a.name ?? '').localeCompare(b.name ?? '')
  )
  const names = new Map((report?.runs ?? []).flatMap((x) => x.rows).map((r) => [`${r.category}:${r.sourceObjectId}`, r.name]))
  const nameOf = (f: FollowUp): string =>
    names.get(`${f.category}:${f.sourceObjectId}`) ?? followUpName(f)
  const clientIds = (report?.followUps ?? [])
    .filter((f) => f.reason === 'new_client_credentials' && !f.resolvedAt)
    .map((f) => {
      const ids = D1_IDS.exec(f.whatToDo)
      return { id: f.id, name: f.whatToDo.split(' — ')[0], source: ids?.[1] ?? '?', target: ids?.[2] ?? '?' }
    })
  const followUps = (report?.followUps ?? []).filter((f) => showResolved || !f.resolvedAt)
  const openCount = (report?.followUps ?? []).filter((f) => !f.resolvedAt).length
  const count = (pred: (r: ReportRow) => boolean): number => latest.filter(pred).length
  const stamp = new Date().toISOString().slice(0, 10)

  const [exportError, setExportError] = useState<string>()

  // Read fresh at export, so the file has every object's state as stored now.
  async function exportJson(): Promise<void> {
    if (!report) return
    setExportError(undefined)
    try {
      const c = await window.api.getConsolidatedReport({ waveId, module })
      const body = { generatedAt: new Date().toISOString(), waveId, module, consolidated: { rows: c.rows, otherSteps: c.otherSteps }, ...report }
      download(`${module}-wave-${waveId}-report-${stamp}.json`, 'application/json', JSON.stringify(body, null, 2))
    } catch (err) {
      setExportError((err as Error).message)
    }
  }

  async function exportConsolidatedCsv(): Promise<void> {
    setExportError(undefined)
    try {
      const c = await window.api.getConsolidatedReport({ waveId, module })
      download(`${module}-wave-${waveId}-consolidated-${stamp}.csv`, 'text/csv', consolidatedCsv(c, label))
    } catch (err) {
      setExportError((err as Error).message)
    }
  }

  const opened = openKey === null ? undefined : (report?.runs ?? []).flatMap((x) => x.rows).find((r) => keyOf(r) === openKey)
  const rowProps = (r: ReportRow): { className: string; title: string; onClick: () => void } => ({
    className: `asset-row ${keyOf(r) === openKey ? 'row-current' : ''}`,
    title: "Show the step's result: names, and what's left to do by hand",
    onClick: () => setOpenKey(keyOf(r))
  })

  return (
    <div className={`screen ${opened ? 'with-drawer' : ''}`}>
      <StageTitle module={module} title={title} stage="report" />
      <p className="muted">What the wave&apos;s runs did in the target, and what is left to do by hand.</p>

      <div className="asset-sync">
        {/* Network's Set up progress is its own query: re-read both. */}
        <button type="button" onClick={() => (module === 'network_configurations' ? invalidateCatalog() : q.reload())} disabled={q.loading}>
          ↻ Refresh
        </button>
        <button type="button" disabled={!report} onClick={() => void exportJson()}>
          Export JSON
        </button>
        <button type="button" disabled={!report} onClick={() => void exportConsolidatedCsv()}>
          Export consolidated CSV
        </button>
        <button
          type="button"
          disabled={!report?.runs.length}
          onClick={() =>
            report && download(`${module}-wave-${waveId}-steps-${stamp}.csv`, 'text/csv', toCsv(report.runs.flatMap((x) => x.rows), STEP_COLUMNS))
          }
        >
          Export steps CSV
        </button>
        <button
          type="button"
          disabled={!report?.followUps.length}
          onClick={() =>
            report && download(`${module}-wave-${waveId}-follow-ups-${stamp}.csv`, 'text/csv', toCsv(report.followUps, FOLLOW_UP_COLUMNS))
          }
        >
          Export follow-ups CSV
        </button>
        <CsvEncodingSelect />
        <HelpButton page="report" section="exports" />
        {q.error && <span className="status-error">{q.error}</span>}
        {exportError && <span className="status-error">Export failed: {exportError}</span>}
      </div>

      {report && <ConsolidatedReport waveId={waveId} module={module} label={label} order={order} />}

      {report && report.runs.length === 0 && (
        <p className="muted">
          {module === 'network_configurations'
            ? 'Network Configurations writes nothing to the target: the network team sets it up, following the guide. Its follow-ups are listed here.'
            : 'No runs in this wave yet. Run the plan on the Execute stage.'}
        </p>
      )}

      {module === 'network_configurations' && <NetworkSetupReport waveId={waveId} />}

      {report && report.runs.length > 0 && (
        <>
          <div className="asset-status-chips">
            <span className="pill pill-success">{count((r) => DONE.has(r.status))} done</span>
            <span className="pill pill-failed">{count((r) => r.status === 'failed')} failed</span>
            <span className="pill pill-skipped">{count((r) => r.status === 'skipped')} skipped</span>
            <span className={openCount > 0 ? 'pill pill-differs' : 'pill pill-success'}>{openCount} open follow-up(s)</span>
            <span className="muted">
              over {report.runs.length} run(s), last {ageText(report.runs[0].run.startedAt, now)}
            </span>
            <HelpButton page="report" section="summary" />
          </div>

          <h3>
            Latest result per object
            <HelpButton page="report" section="latest" />
          </h3>
          <label className="row">
            <input type="checkbox" checked={showSkipped} onChange={(e) => setShowSkipped(e.target.checked)} />
            Show skipped
          </label>
          {sections.length === 0 && <p className="muted">Every object was skipped.</p>}
          {sections.map((s) => (
            <details key={s.category} className="card asset-section" open>
              <summary>
                <span className="asset-section-title">
                  {label(s.category)} <span className="muted">({s.rows.length})</span>
                </span>
              </summary>
              <table className="inventory-table fixed-cols">
                <colgroup>
                  <col className="col-lead" />
                  <col className="col-name" />
                  <col className="col-action" />
                  <col className="col-result" />
                  <col />
                </colgroup>
                <thead>
                  <tr>
                    <th scope="col">Run</th>
                    <th scope="col">Name</th>
                    <th scope="col">Plan</th>
                    <th scope="col">Result</th>
                    <th scope="col">Details</th>
                  </tr>
                </thead>
                <tbody>
                  {s.rows.map((r) => (
                    <tr key={`${r.category}:${r.sourceObjectId}`} {...rowProps(r)}>
                      <td className="muted">#{r.runId}</td>
                      <td>{r.name ?? r.sourceObjectId}</td>
                      <td>{r.action}</td>
                      <td>
                        <span className={RUN_RESULT_PILL[r.status]}>{r.status}</span>
                      </td>
                      <td>
                        <StepMessage message={r.message} />
                        {r.targetObjectId && <div className="note mono-cell">Target {r.targetObjectId}</div>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          ))}

          {newClients.length > 0 && (
            <div className="card">
              <h3>
                New connected app client ids
                <HelpButton page="access-management" section="report-client-ids" />
              </h3>
              <p className="note">Client secrets are never stored. Give each app&apos;s owner the new id, and a new secret from the target.</p>
              <table className="inventory-table fixed-cols">
                <colgroup>
                  <col className="col-lead" />
                  <col className="col-name" />
                  <col />
                </colgroup>
                <thead>
                  <tr>
                    <th scope="col">Run</th>
                    <th scope="col">Name</th>
                    <th scope="col">Target client id</th>
                  </tr>
                </thead>
                <tbody>
                  {newClients.map((r) => (
                    <tr key={r.sourceObjectId}>
                      <td className="muted">#{r.runId}</td>
                      <td>{r.name ?? r.sourceObjectId}</td>
                      <td className="mono-cell">{r.targetObjectId}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {clientIds.length > 0 && (
            <div className="card">
              <h3>
                Client app client ids
                <HelpButton page="api-manager" section="report-client-ids" />
              </h3>
              <p className="note">
                Client secrets are never stored. Give each app&apos;s consumers the new client id, and a new secret from
                the target. Resolve its New client credentials follow-up below once it&apos;s handed over.
              </p>
              <table className="inventory-table fixed-cols">
                <colgroup>
                  <col className="col-name" />
                  <col />
                  <col />
                </colgroup>
                <thead>
                  <tr>
                    <th scope="col">Client app</th>
                    <th scope="col">Source client id</th>
                    <th scope="col">Target client id</th>
                  </tr>
                </thead>
                <tbody>
                  {clientIds.map((c) => (
                    <tr key={c.id}>
                      <td>{c.name}</td>
                      <td className="mono-cell">{c.source}</td>
                      <td className="mono-cell">{c.target}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      {report && (report.followUps.length > 0 || report.runs.length > 0) && (
        <div className="card">
          <div className="drawer-section-head">
            <h3>
              Follow-ups
              <HelpButton page="report" section="follow-ups" />
            </h3>
            <label className="row">
              <input type="checkbox" checked={showResolved} onChange={(e) => setShowResolved(e.target.checked)} />
              Show resolved
            </label>
          </div>
          {module === 'api_manager' && (
            <p className="muted">
              What each kind (New client credentials, Client provider …) means
              <HelpButton page="api-manager" section="report-codes" />
            </p>
          )}
          {followUps.length === 0 ? (
            <p className="muted">{showResolved ? 'No follow-ups.' : 'Nothing open.'}</p>
          ) : (
            <table className="inventory-table fixed-cols">
              <colgroup>
                <col className="col-lead" />
                <col className="col-name" />
                <col className="col-action" />
                <col />
                <col className="col-updated" />
              </colgroup>
              <thead>
                <tr>
                  <th scope="col">#</th>
                  <th scope="col">Name</th>
                  <th scope="col">Kind</th>
                  <th scope="col">What to do</th>
                  <th scope="col">Status</th>
                </tr>
              </thead>
              <tbody>
                {followUps.map((f) => (
                  <tr key={f.id}>
                    <td className="muted">{f.id}</td>
                    <td>
                      {nameOf(f)}
                      <div className="note">{label(f.category)}</div>
                    </td>
                    <td>{FOLLOW_UP_LABELS[f.reason] ?? f.reason}</td>
                    <td>{f.whatToDo}</td>
                    <td>
                      {f.resolvedAt ? (
                        <span className="muted" title={new Date(f.resolvedAt).toLocaleString()}>
                          Resolved {ageText(f.resolvedAt, now)}
                          {f.resolvedBy && <div className="note">{f.resolvedBy}</div>}
                          {f.resolutionNote && <div className="note">Reason: {f.resolutionNote}</div>}
                          {f.flag && <div className="status-warn">{f.flag}</div>}
                        </span>
                      ) : (
                        <button type="button" onClick={() => setResolving(f)}>
                          Resolve
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {report && report.runs.length > 0 && (
        <>
          <h3>
            Runs
            <HelpButton page="report" section="runs" />
          </h3>
          {report.runs.map(({ run, rows }) => (
            <details key={run.id} className="card asset-section">
              <summary>
                <span className="asset-section-title">
                  Run #{run.id} <span className="muted">· plan #{run.planId} · {ageText(run.startedAt, now)} by {run.startedBy}</span>
                </span>
                <span className="asset-section-counts">
                  <span className="pill pill-queued">{run.status}</span>
                  <span className="pill pill-success">{rows.filter((r) => DONE.has(r.status)).length} done</span>
                  <span className="pill pill-failed">{rows.filter((r) => r.status === 'failed').length} failed</span>
                </span>
              </summary>
              <table className="inventory-table fixed-cols">
                <colgroup>
                  <col className="col-lead" />
                  <col className="col-name" />
                  <col className="col-action" />
                  <col className="col-result" />
                  <col />
                </colgroup>
                <thead>
                  <tr>
                    <th scope="col">#</th>
                    <th scope="col">Name</th>
                    <th scope="col">Plan</th>
                    <th scope="col">Result</th>
                    <th scope="col">Details</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.seq} {...rowProps(r)}>
                      <td className="muted">{r.seq}</td>
                      <td>
                        {r.name ?? r.sourceObjectId}
                        <div className="note">{label(r.category)}</div>
                      </td>
                      <td>{r.action}</td>
                      <td>
                        <span className={RUN_RESULT_PILL[r.status]}>{r.status}</span>
                      </td>
                      <td>
                        <StepMessage message={r.message} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          ))}
        </>
      )}

      <div className="actions">
        <button type="button" onClick={onBack}>
          Back
        </button>
      </div>

      {opened && (
        <RunStepDrawer
          key={openKey}
          seq={opened.seq}
          name={opened.name ?? opened.sourceObjectId}
          categoryLabel={label(opened.category)}
          action={opened.action}
          runId={opened.runId}
          status={opened.status}
          message={opened.message}
          targetObjectId={opened.targetObjectId}
          details={opened.details}
          help="report"
          onClose={close}
        />
      )}

      {resolving && (
        <ResolveFollowUpDialog
          followUp={resolving}
          name={nameOf(resolving)}
          categoryLabel={label(resolving.category)}
          kindLabel={FOLLOW_UP_LABELS[resolving.reason] ?? resolving.reason}
          onClose={() => setResolving(undefined)}
          onResolved={() => {
            setResolving(undefined)
            invalidateCatalog()
          }}
        />
      )}
    </div>
  )
}
