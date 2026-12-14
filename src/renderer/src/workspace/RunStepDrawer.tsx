/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { useEffect, type JSX } from 'react'
import type { RunItemStatus, StepDetails, StepDetailSection } from '../../../shared/workspaceTypes'
import HelpButton from '../help/HelpButton'
import StepMessage from './StepMessage'
import { RUN_RESULT_PILL } from './workspaceView'

// A run step's result, opened from its row on Execute or Report: where it went,
// what it added by name, and what's left to do by hand and why.

interface Props {
  seq: number
  name: string
  categoryLabel: string
  action: string
  reason?: string | null
  runId?: number
  status: RunItemStatus
  message: string | null
  targetObjectId: string | null
  details: StepDetails | null
  help: 'execute' | 'report'
  onClose: () => void
}

const KIND_CLASS: Record<StepDetailSection['kind'], string> = {
  done: 'step-section step-section-done',
  manual: 'step-section step-section-manual',
  info: 'step-section step-section-info'
}

const KIND_LABEL: Record<StepDetailSection['kind'], string> = {
  done: 'Done',
  manual: 'To do by hand',
  info: 'For your information'
}

export default function RunStepDrawer(p: Props): JSX.Element {
  const { onClose } = p
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const sections = p.details?.sections ?? []
  const manual = sections.filter((s) => s.kind === 'manual').length

  return (
    <aside className="drawer" role="dialog" aria-label={`Step ${p.seq} result`}>
      <div className="drawer-head">
        <div>
          <h3>
            #{p.seq} {p.name}
          </h3>
          <div className="muted">
            {p.categoryLabel}
            {p.runId !== undefined && ` · run #${p.runId}`}
          </div>
        </div>
        <button type="button" onClick={onClose} aria-label="Close details">
          ✕
        </button>
      </div>

      <p className="row">
        <span className={RUN_RESULT_PILL[p.status]}>{p.status}</span>
        <span className="muted">Plan: {p.action}</span>
      </p>
      {p.message && <StepMessage message={p.message} />}

      <h4>
        Where
        <HelpButton page={p.help} section="step-result" />
      </h4>
      <dl className="drawer-ids">
        <div className="drawer-pair">
          <dt>Source</dt>
          <dd>{p.details?.source ?? '—'}</dd>
        </div>
        <div className="drawer-pair">
          <dt>Target</dt>
          <dd>{p.details?.target ?? '—'}</dd>
        </div>
        {p.targetObjectId && (
          <div className="drawer-pair">
            <dt>Target id</dt>
            <dd className="mono-cell">{p.targetObjectId}</dd>
          </div>
        )}
        {p.reason && (
          <div className="drawer-pair">
            <dt>Why planned</dt>
            <dd>{p.reason}</dd>
          </div>
        )}
      </dl>

      {manual > 0 && (
        <p className="status-warn">
          {manual} thing{manual === 1 ? '' : 's'} to do by hand below. They are also on the Report&apos;s Follow-ups.
        </p>
      )}
      {sections.length === 0 && (
        <p className="muted">
          {p.details ? 'Nothing more to show for this step.' : 'No details recorded for this step: it ran before the tool kept them, or this type doesn’t record them yet. Run it again for details.'}
        </p>
      )}
      {sections.map((s) => (
        <section key={s.title} className={KIND_CLASS[s.kind]}>
          <h4>
            {s.title} <span className="muted step-section-kind">{KIND_LABEL[s.kind]}</span>
          </h4>
          <ul>
            {s.items.map((item, n) => (
              <li key={n}>{item}</li>
            ))}
          </ul>
          {s.note && <p className="note">{s.note}</p>}
        </section>
      ))}
    </aside>
  )
}
