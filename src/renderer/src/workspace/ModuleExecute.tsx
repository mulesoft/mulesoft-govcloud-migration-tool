/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import StepMessage from './StepMessage'
import RunStepDrawer from './RunStepDrawer'
import { useCallback, useEffect, useRef, useState, type JSX } from 'react'
import type { RunItem, RunItemStatus, RunStatus, RunSummary, WorkspaceModule } from '../../../shared/workspaceTypes'
import { invalidateCatalog, useCatalogQuery } from './useCatalogQuery'
import { MODULE_CATEGORIES, PLAN_SECTION_LABELS, RUN_RESULT_PILL, ageText } from './workspaceView'
import StageTitle from './StageTitle'
import HelpButton from '../help/HelpButton'

// Execute stage of a ported module (MIGRATION_WORKSPACE_PLAN.md §5, W-4e):
// runs the saved plan in main and follows the latest run's steps. A run left
// running by a quit shows as aborted; Re-plan picks up what's still to do.
// Stop (EXECUTE_STOP_PLAN.md) lets the step in progress finish and runs no more.

interface Props {
  waveId: number
  module: WorkspaceModule
  title: string
  onBack: () => void
  onContinue: () => void
}

const POLL_MS = 1500

const RUN_TEXT: Record<RunStatus, string> = {
  running: 'Running…',
  succeeded: 'Finished: every step done',
  partial: 'Finished with failures',
  failed: 'Failed',
  stopped: 'Stopped on request before it finished. What ran stays in the target; re-plan and run again for the rest.',
  aborted: 'Stopped before it finished (app closed?). Re-plan and run again for what is left.'
}

export default function ModuleExecute({ waveId, module, title, onBack, onContinue }: Props): JSX.Element {
  const q = useCatalogQuery(`plan:${waveId}:${module}`, () => window.api.getPlan({ waveId, module }))
  const view = q.data
  const planId = view?.plan.id
  const [latest, setLatest] = useState<{ run: RunSummary; items: RunItem[]; stopping: boolean } | null>(null)
  const [starting, setStarting] = useState(false)
  const [askingStop, setAskingStop] = useState(false)
  const [error, setError] = useState<string>()
  const [showSkipped, setShowSkipped] = useState(false)
  const [openSeq, setOpenSeq] = useState<number | null>(null)
  const close = useCallback(() => setOpenSeq(null), [])
  const wasRunning = useRef(false)

  const load = useCallback(async (): Promise<void> => {
    if (planId === undefined) return setLatest(null)
    try {
      const r = await window.api.getLatestRun({ planId })
      setLatest(r)
      const running = r?.run.status === 'running'
      // The run just ended: the catalog and the plan's state changed.
      if (wasRunning.current && !running) invalidateCatalog()
      wasRunning.current = running
    } catch (err) {
      setError((err as Error).message)
    }
  }, [planId])

  useEffect(() => {
    void load()
  }, [load])

  const running = latest?.run.status === 'running'
  useEffect(() => {
    if (!running) return
    const t = setInterval(() => void load(), POLL_MS)
    return () => clearInterval(t)
  }, [running, load])

  const items = view?.items ?? []
  // Network Configurations has no create steps yet: Execute turns every step into a follow-up.
  const followUpOnly = module === 'network_configurations'
  const actionable = followUpOnly ? items.length : items.filter((i) => i.action === 'create' || i.action === 'update').length
  const results = new Map((latest?.items ?? []).map((r) => [r.seq, r]))
  const shown = showSkipped || followUpOnly ? items : items.filter((i) => i.action === 'create' || i.action === 'update')
  const categories = MODULE_CATEGORIES[module] ?? []
  const label = (key: string): string => categories.find((c) => c.key === key)?.plural ?? PLAN_SECTION_LABELS[module]?.[key] ?? key
  const sections = [...new Set(shown.map((i) => i.category))].map((c) => ({ category: c, rows: shown.filter((i) => i.category === c) }))
  const count = (s: RunItemStatus[]): number => (latest?.items ?? []).filter((r) => s.includes(r.status)).length
  const now = Date.now()
  const opened = openSeq === null ? undefined : items.find((i) => i.seq === openSeq)
  const openedResult = opened && results.get(opened.seq)

  const blockedReason = !view
    ? 'Build the plan first'
    : running
      ? 'Running'
      : view.outOfDate
        ? 'The plan is out of date. Re-plan first.'
        : actionable === 0
          ? 'Nothing to create or update'
          : undefined

  async function run(): Promise<void> {
    const question = followUpOnly
      ? `Create ${items.filter((i) => i.action === 'create').length} Private Space(s) in the target and record the other ${items.filter((i) => i.action !== 'create').length} step(s) as follow-ups? A Private Space can't be renamed, and its network can't be changed after creation.`
      : module === 'exchange'
        ? `Publish ${actionable} Exchange version(s) to the target org? Dependencies go first. A published version can't be overwritten, only deleted in the target.`
        : module === 'api_manager'
          ? `Create ${actionable} API Manager object(s) in the target org? The plan is read again from both orgs first; dependencies go first. Proxies are not deployed.`
          : module === 'anypoint_mq'
            ? `Create or update ${actionable} Anypoint MQ object(s) in the target org? Dead-letter queues go first. Messages are not copied, and FIFO or encryption can't be changed after create.`
            : module === 'runtime_manager'
              ? `Deploy ${actionable} app(s) to the target org, one at a time? Each JAR is published to the target Exchange, then deployed; an app already there by name is skipped. The JARs are discarded after.`
              : `Create or update ${actionable} object(s) in the target org? This writes to the target.`
    if (!window.confirm(question)) return
    setStarting(true)
    setError(undefined)
    try {
      await window.api.executePlan({ waveId, module })
      wasRunning.current = true
      await load()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setStarting(false)
    }
  }

  // What finishes before the run stops: Access Management replicates a whole type at once.
  const inProgress =
    module === 'access_management'
      ? 'The type in progress finishes (e.g. all of its role groups): Access Management creates a type in one batch.'
      : module === 'runtime_manager'
        ? 'The app being deployed finishes (its publish and deploy), which can take a few minutes.'
        : 'The step in progress finishes.'

  async function stop(): Promise<void> {
    if (!latest) return
    const question = [
      `Stop run #${latest.run.id} after the current step?`,
      '',
      `• ${inProgress} A call already sent to the target can't be pulled back halfway.`,
      '• Steps not started yet are not run. They show as skipped: "Not run: Execute was stopped".',
      '• Nothing is rolled back: what was already created stays in the target.',
      '• What ran is synced again so Discover shows it, and its follow-ups are written. Follow-ups of the steps not run stay as they were.',
      '• The run ends as Stopped. To finish the rest, re-plan and run again.'
    ].join('\n')
    if (!window.confirm(question)) return
    setAskingStop(true)
    setError(undefined)
    try {
      await window.api.stopRun({ runId: latest.run.id })
      await load()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setAskingStop(false)
    }
  }
  const stopping = !!latest?.stopping

  return (
    <div className={`screen ${openedResult ? 'with-drawer' : ''}`}>
      <StageTitle module={module} title={title} stage="execute" />
      <p className="muted">
        {followUpOnly
          ? 'Creates each VPC\'s Private Space in the target, and records every other step as a follow-up for the network team.'
          : "Runs the plan's create and update steps against the target, in plan order. Each type is synced again afterwards so Discover shows the new state. Stop ends the run after the current step; nothing done is undone."}
      </p>

      <div className="asset-sync">
        <button type="button" className="primary" onClick={() => void run()} disabled={starting || !!blockedReason} title={blockedReason}>
          {starting ? 'Starting…' : running ? 'Running…' : `Run plan (${actionable} step${actionable === 1 ? '' : 's'})`}
        </button>
        <HelpButton page="execute" section="run" />
        {running && (
          <button
            type="button"
            className="danger"
            onClick={() => void stop()}
            disabled={askingStop || stopping}
            title={`${inProgress} The steps not started yet aren't run; nothing done is rolled back.`}
          >
            {stopping ? 'Stopping after the current step…' : 'Stop after the current step'}
          </button>
        )}
        {running && <HelpButton page="execute" section="stop" />}
        {view && !running && view.outOfDate && (
          <span className="status-warn">
            {latest ? 'The last run changed the target, so this plan is out of date. ' : 'Out of date. '}
            Re-plan to run again.
            <HelpButton page="execute" section="rerun" />
          </span>
        )}
        {view && !latest && !view.outOfDate && <span className="muted">Plan #{view.plan.id} hasn&apos;t run yet.</span>}
        {!view && !q.loading && !q.error && <span className="muted">No plan yet. Build one on the Plan stage.</span>}
        {(error || q.error) && <span className="status-error">{error ?? q.error}</span>}
      </div>

      {latest && (
        <div className="asset-status-chips">
          <span className={latest.run.status === 'succeeded' ? 'status-ok' : latest.run.status === 'running' ? 'muted' : 'status-warn'}>
            Run #{latest.run.id} · started {ageText(latest.run.startedAt, now)} by {latest.run.startedBy} ·{' '}
            {RUN_TEXT[latest.run.status]}
            <HelpButton page="execute" section="results" />
          </span>
          <span className="pill pill-success">{count(['created', 'updated', 'invited'])} done</span>
          <span className="pill pill-failed">{count(['failed'])} failed</span>
          {running && <span className="pill pill-running">{count(['running'])} running</span>}
          <label className="row">
            <input type="checkbox" checked={showSkipped} onChange={(e) => setShowSkipped(e.target.checked)} />
            Show skipped
          </label>
        </div>
      )}

      {view &&
        sections.map((s) => (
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
                  <th scope="col">#</th>
                  <th scope="col">Name</th>
                  <th scope="col">Plan</th>
                  <th scope="col">Result</th>
                  <th scope="col">Details</th>
                </tr>
              </thead>
              <tbody>
                {s.rows.map((i) => {
                  const r = results.get(i.seq)
                  return (
                    <tr
                      key={i.seq}
                      className={r ? `asset-row ${i.seq === openSeq ? 'row-current' : ''}` : undefined}
                      title={r ? "Show the step's result: names, and what's left to do by hand" : undefined}
                      onClick={r ? () => setOpenSeq(i.seq) : undefined}
                    >
                      <td className="muted">{i.seq}</td>
                      <td>{i.name ?? i.sourceObjectId}</td>
                      <td>{i.action}</td>
                      <td>
                        {r ? <span className={RUN_RESULT_PILL[r.status]}>{r.status}</span> : <span className="muted">—</span>}
                      </td>
                      <td>
                        {r?.message ? <StepMessage message={r.message} /> : (r ? null : <span className="muted">{i.reason}</span>)}
                        {r?.targetObjectId && <div className="note mono-cell">Target {r.targetObjectId}</div>}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </details>
        ))}

      {opened && openedResult && (
        <RunStepDrawer
          key={opened.seq}
          seq={opened.seq}
          name={opened.name ?? opened.sourceObjectId}
          categoryLabel={label(opened.category)}
          action={opened.action}
          reason={opened.reason}
          runId={latest?.run.id}
          status={openedResult.status}
          message={openedResult.message}
          targetObjectId={openedResult.targetObjectId}
          details={openedResult.details}
          help="execute"
          onClose={close}
        />
      )}

      <div className="actions">
        <button type="button" onClick={onBack}>
          Back
        </button>
        <button type="button" className="primary" disabled={running} onClick={onContinue}>
          Continue to Report
        </button>
      </div>
    </div>
  )
}
