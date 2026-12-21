/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import type { JSX } from 'react'
import type { NetworkSetupReportObject, NetworkSetupReportStep, NetworkStepStatus } from '../../../shared/networkSetup'
import { useCatalogQuery } from './useCatalogQuery'
import { ageText, MODULE_CATEGORIES } from './workspaceView'
import { download, toCsv } from './reportExport'
import HelpButton from '../help/HelpButton'

// Network Configurations' Report (NETWORK_GUIDED_SETUP_PLAN.md §5): Set up's progress for each object worked on in
// the wave, step by step: Done, Moved on (with its comment) or To do, and the last Check. Read only.

const STATUS: Record<NetworkStepStatus, { label: string; pill: string }> = {
  done: { label: 'Done', pill: 'pill pill-success' },
  moved_on: { label: 'Moved on', pill: 'pill pill-differs' },
  open: { label: 'To do', pill: 'pill pill-skipped' }
}

const CSV_COLUMNS = [
  'object',
  'type',
  'businessGroup',
  'targetBusinessGroup',
  'stepNumber',
  'step',
  'status',
  'lastCheck',
  'lastCheckMessage',
  'checkedAt',
  'comment',
  'updatedBy',
  'updatedAt'
] as const

const statusText = (s: NetworkSetupReportStep): string => (s.placeholder ? 'Placeholder' : STATUS[s.status].label)

export default function NetworkSetupReport({ waveId }: { waveId: number }): JSX.Element {
  const q = useCatalogQuery(`network-setup-report:${waveId}`, () => window.api.getNetworkSetupReport({ waveId }))
  const objects = q.data?.objects ?? []
  const label = (category: string): string =>
    MODULE_CATEGORIES.network_configurations?.find((c) => c.key === category)?.label ?? category

  function exportCsv(): void {
    const rows = objects.flatMap((o) =>
      o.steps.map((s, i) => ({
        object: o.name,
        type: label(o.category),
        businessGroup: o.bgName,
        targetBusinessGroup: o.targetBgName ?? '',
        stepNumber: i + 1,
        step: s.title,
        status: statusText(s),
        lastCheck: s.outcome ?? '',
        lastCheckMessage: s.message ?? '',
        checkedAt: s.checkedAt ?? '',
        comment: s.comment ?? '',
        updatedBy: s.updatedBy ?? '',
        updatedAt: s.updatedAt ?? ''
      }))
    )
    download(`network_configurations-wave-${waveId}-setup-${new Date().toISOString().slice(0, 10)}.csv`, 'text/csv', toCsv(rows, [...CSV_COLUMNS]))
  }

  return (
    <div className="card">
      <div className="drawer-section-head">
        <h3>
          Set up progress
          <HelpButton page="network-configurations" section="report" />
        </h3>
        <button type="button" disabled={!objects.some((o) => o.steps.length)} onClick={exportCsv}>
          Export Set up CSV
        </button>
      </div>
      {q.error && <p className="status-error">{q.error}</p>}
      {q.data && !objects.length && (
        <p className="muted">Nothing set up yet. Pick an object on Discover and work through its steps on Set up.</p>
      )}
      {objects.map((o) => (
        <SetupObject key={o.key} o={o} typeLabel={label(o.category)} />
      ))}
    </div>
  )
}

function SetupObject({ o, typeLabel }: { o: NetworkSetupReportObject; typeLabel: string }): JSX.Element {
  const now = Date.now()
  const real = o.steps.filter((s) => !s.placeholder)
  const count = (st: NetworkStepStatus): number => real.filter((s) => s.status === st).length
  return (
    <details className="card asset-section" open>
      <summary>
        <span className="asset-section-title">
          {o.name} {o.picked && <span className="muted">(picked now)</span>}
          <span className="note">
            {' '}
            · {typeLabel} in business group {o.bgName}
            {o.targetBgName && <> → target business group {o.targetBgName}</>}
          </span>
        </span>
        {real.length > 0 && (
          <span className="asset-section-counts">
            <span className="pill pill-success">{count('done')} done</span>
            <span className="pill pill-differs">{count('moved_on')} moved on</span>
            <span className="pill pill-skipped">{count('open')} to do</span>
          </span>
        )}
      </summary>
      {o.gone && <p className="status-warn">⚠ It isn&apos;t in the last sync of the source any more. Its saved steps are kept.</p>}
      {!o.steps.length ? (
        <p className="muted">The steps for this kind of object come in a later version.</p>
      ) : (
        <table className="inventory-table fixed-cols">
          <colgroup>
            <col className="col-name" />
            <col className="col-result" />
            <col />
            <col />
          </colgroup>
          <thead>
            <tr>
              <th scope="col">Step</th>
              <th scope="col">Status</th>
              <th scope="col">Last check</th>
              <th scope="col">Comment</th>
            </tr>
          </thead>
          <tbody>
            {o.steps.map((s, i) => (
              <tr key={s.step} className={s.placeholder ? 'muted' : undefined}>
                <td>
                  {i + 1}. {s.title}
                </td>
                <td>{s.placeholder ? <span className="muted">Placeholder</span> : <span className={STATUS[s.status].pill}>{STATUS[s.status].label}</span>}</td>
                <td>
                  {s.message ?? <span className="muted">{s.placeholder ? 'Nothing to check' : 'Not checked'}</span>}
                  {s.checkedAt && <div className="note">{ageText(s.checkedAt, now)}</div>}
                </td>
                <td>
                  {s.comment ?? <span className="muted">—</span>}
                  {s.updatedBy && (s.comment || s.checkedAt) && (
                    <div className="note">
                      {s.updatedBy}
                      {s.updatedAt && `, ${ageText(s.updatedAt, now)}`}
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </details>
  )
}
