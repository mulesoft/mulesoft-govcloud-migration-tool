/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { useEffect, useState, type JSX } from 'react'
import {
  LOG_PAGE_SIZE,
  type LogEntryPage,
  type LogEntryRow,
  type LogRunSummary,
  type LoginSession,
  type WorkspaceModule
} from '../../../shared/workspaceTypes'
import HelpButton from '../help/HelpButton'
import { TABS, ageText } from './workspaceView'

// Session logs on the wave page (RUN_LOGS_PLAN.md §2.6): one log per login session,
// holding login, the screens used and every Discover / Plan / Execute started in it,
// whichever stage the user got to. Each session shows the stages it ran; the viewer
// merges them in time order, with filters and JSONL / CSV export. Everything shown
// was redacted in main before it was stored.

const STATUS_PILL: Record<LogRunSummary['status'], string> = {
  running: 'pill pill-running',
  succeeded: 'pill pill-success',
  partial: 'pill pill-differs',
  failed: 'pill pill-failed',
  stopped: 'pill pill-skipped',
  aborted: 'pill pill-skipped'
}

const KIND_LABEL: Record<LogRunSummary['kind'], string> = {
  sync: 'Discover',
  plan: 'Plan',
  execute: 'Execute',
  session: 'Login & screens'
}

const MODULES = TABS.filter((t) => t.key !== 'overview') as { key: WorkspaceModule; label: string }[]
const moduleLabel = (m: string): string => MODULES.find((t) => t.key === m)?.label ?? m
const stageLabel = (r: LogRunSummary): string => (r.kind === 'session' ? KIND_LABEL.session : `${moduleLabel(r.module)} ${KIND_LABEL[r.kind]}`)
const statusText = (s: LogRunSummary['status']): string => (s === 'running' ? 'active' : s)
const SESSION_PAGE = 10
const LONG_MESSAGE = 400

function download(name: string, type: string, body: string): void {
  const url = URL.createObjectURL(new Blob([body], { type }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  URL.revokeObjectURL(url)
}

function durationText(ms: number | null): string {
  if (ms === null) return ''
  return ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`
}

// One chip per module + stage, in the order first run; its colour is the latest run's status.
function StageChips({ stages }: { stages: LogRunSummary[] }): JSX.Element {
  if (stages.length === 0) return <span className="muted">Login only: no Discover, Plan or Execute</span>
  const groups = new Map<string, { label: string; latest: LogRunSummary; count: number; errors: number }>()
  for (const r of stages) {
    const key = `${r.module}:${r.kind}`
    const g = groups.get(key)
    if (g) groups.set(key, { ...g, latest: r, count: g.count + 1, errors: g.errors + r.errorCount })
    else groups.set(key, { label: stageLabel(r), latest: r, count: 1, errors: r.errorCount })
  }
  return (
    <span className="stage-chips">
      {[...groups.values()].map((g) => (
        <span
          key={g.label}
          className={STATUS_PILL[g.latest.status]}
          title={`${g.count} run${g.count === 1 ? '' : 's'}, latest ${statusText(g.latest.status)}${g.errors ? `, ${g.errors} error entries` : ''}`}
        >
          {g.label}
          {g.count > 1 ? ` ×${g.count}` : ''}
        </span>
      ))}
    </span>
  )
}

function Message({ text }: { text: string }): JSX.Element {
  const [all, setAll] = useState(false)
  if (text.length <= LONG_MESSAGE) return <span className="log-message">{text}</span>
  return (
    <span className="log-message">
      {all ? text : `${text.slice(0, LONG_MESSAGE)}…`}{' '}
      <button type="button" className="link" onClick={() => setAll((v) => !v)}>
        {all ? 'Show less' : `Show all (${text.length.toLocaleString()} chars)`}
      </button>
    </span>
  )
}

interface ViewerFilters {
  stage: string
  level: '' | 'info' | 'error'
  planSeq: string
  object: string
  httpStatus: string
  search: string
}

const BLANK: ViewerFilters = { stage: '', level: '', planSeq: '', object: '', httpStatus: '', search: '' }

// Keyed by session (and the list search), so another session starts with fresh filters.
function LogViewer({ log, initialSearch, onClose }: { log: LoginSession; initialSearch?: string; onClose: () => void }): JSX.Element {
  const { session, stages } = log
  const start: ViewerFilters = { ...BLANK, search: initialSearch ?? '' }
  const [draft, setDraft] = useState<ViewerFilters>(start)
  const [filters, setFilters] = useState<ViewerFilters>(start)
  const [page, setPage] = useState(1)
  const [data, setData] = useState<LogEntryPage>()
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string>()
  const [exporting, setExporting] = useState(false)
  const runs = new Map([session, ...stages].map((r) => [r.id, r]))

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError(undefined)
    const num = (s: string): number | undefined => (s.trim() === '' ? undefined : Number(s))
    window.api
      .logEntries({
        logRunId: session.id,
        stage: num(filters.stage),
        level: filters.level || undefined,
        planSeq: num(filters.planSeq),
        object: filters.object.trim() || undefined,
        httpStatus: num(filters.httpStatus),
        search: filters.search.trim() || undefined,
        offset: (page - 1) * LOG_PAGE_SIZE,
        limit: LOG_PAGE_SIZE
      })
      .then((d) => !cancelled && setData(d))
      .catch((err: Error) => !cancelled && setError(err.message))
      .finally(() => !cancelled && setLoading(false))
    return () => {
      cancelled = true
    }
  }, [session.id, filters, page])

  async function exportAs(format: 'jsonl' | 'csv'): Promise<void> {
    setExporting(true)
    setError(undefined)
    try {
      const file = await window.api.exportLog({ logRunId: session.id, format })
      download(file.fileName, format === 'csv' ? 'text/csv' : 'application/x-ndjson', file.body)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setExporting(false)
    }
  }

  function apply(next: ViewerFilters): void {
    setDraft(next)
    setFilters(next)
    setPage(1)
  }

  const rows: LogEntryRow[] = data?.rows ?? []
  const total = data?.total ?? 0
  const pages = Math.max(1, Math.ceil(total / LOG_PAGE_SIZE))
  const set = (k: keyof ViewerFilters) => (e: { target: { value: string } }) => setDraft((d) => ({ ...d, [k]: e.target.value }))
  const onEnter = (e: { key: string }): void => {
    if (e.key === 'Enter') apply(draft)
  }

  return (
    <div className="card">
      <div className="actions">
        <h3>
          Session log #{session.id} <span className={STATUS_PILL[session.status]}>{statusText(session.status)}</span>
          <HelpButton page="overview" section="log-viewer" />
        </h3>
        <span className="row">
          <button type="button" disabled={exporting || log.entryCount === 0} onClick={() => void exportAs('jsonl')}>
            Export JSONL
          </button>
          <button type="button" disabled={exporting || log.entryCount === 0} onClick={() => void exportAs('csv')}>
            Export CSV
          </button>
          <button type="button" onClick={onClose}>
            Close
          </button>
        </span>
      </div>
      <p className="muted">
        Started {new Date(session.startedAt).toLocaleString()} by {session.startedBy}
        {session.scopeLabel ? ` · ${session.scopeLabel}` : ''}
        {session.finishedAt ? ` · ended ${new Date(session.finishedAt).toLocaleString()}` : ''}
      </p>
      <div className="stage-summary">
        <StageChips stages={stages} />
      </div>

      <div className="asset-filters">
        <select aria-label="Stage" value={draft.stage} onChange={(e) => apply({ ...draft, stage: e.target.value })}>
          <option value="">All stages</option>
          <option value={session.id}>{KIND_LABEL.session}</option>
          {stages.map((r) => (
            <option key={r.id} value={r.id}>
              {stageLabel(r)} · {new Date(r.startedAt).toLocaleTimeString()} · {statusText(r.status)}
            </option>
          ))}
        </select>
        <select aria-label="Level" value={draft.level} onChange={(e) => apply({ ...draft, level: e.target.value as ViewerFilters['level'] })}>
          <option value="">All levels</option>
          <option value="info">Info</option>
          <option value="error">Errors</option>
        </select>
        <input aria-label="Plan step" placeholder="Step #" inputMode="numeric" value={draft.planSeq} onChange={set('planSeq')} onKeyDown={onEnter} />
        <input aria-label="Object" placeholder="Object id" value={draft.object} onChange={set('object')} onKeyDown={onEnter} />
        <input aria-label="HTTP status" placeholder="HTTP status" inputMode="numeric" value={draft.httpStatus} onChange={set('httpStatus')} onKeyDown={onEnter} />
        <input aria-label="Search the log" placeholder="Search text" value={draft.search} onChange={set('search')} onKeyDown={onEnter} />
        <button type="button" onClick={() => apply(draft)}>
          Apply
        </button>
        <button type="button" onClick={() => apply(BLANK)}>
          Clear
        </button>
      </div>

      {error && <p className="status-error">{error}</p>}

      <table className="inventory-table">
        <thead>
          <tr>
            <th scope="col">Time</th>
            <th scope="col">Stage</th>
            <th scope="col">Level</th>
            <th scope="col">Org</th>
            <th scope="col">Call</th>
            <th scope="col">Status</th>
            <th scope="col">Duration</th>
            <th scope="col">Retries</th>
            <th scope="col">Step</th>
            <th scope="col">Message</th>
          </tr>
        </thead>
        <tbody className={loading ? 'asset-loading' : undefined}>
          {rows.length === 0 ? (
            <tr>
              <td colSpan={10} className="muted">
                {loading ? 'Loading…' : 'No entries match.'}
              </td>
            </tr>
          ) : (
            rows.map((e) => {
              const run = runs.get(e.logRunId)
              return (
                <tr key={e.id} className={e.level === 'error' ? 'log-row-error' : undefined}>
                  <td className="mono-cell" title={new Date(e.ts).toLocaleString()}>
                    {new Date(e.ts).toLocaleTimeString()}
                  </td>
                  <td>{run ? stageLabel(run) : ''}</td>
                  <td>{e.level}</td>
                  <td>{e.orgLabel && <span className={`org-tag org-tag-${e.orgLabel}`}>{e.orgLabel}</span>}</td>
                  <td className="mono-cell">{e.method ? `${e.method} ${e.path ?? ''}` : ''}</td>
                  <td>{e.httpStatus ?? ''}</td>
                  <td>{durationText(e.durationMs)}</td>
                  <td>{e.retries ? e.retries : ''}</td>
                  <td>
                    {e.planSeq !== null ? `#${e.planSeq}` : ''}
                    {(e.category || e.sourceObjectId) && (
                      <div className="note">{[e.category, e.sourceObjectId].filter(Boolean).join(' · ')}</div>
                    )}
                  </td>
                  <td>
                    <Message text={e.message} />
                  </td>
                </tr>
              )
            })
          )}
        </tbody>
      </table>

      {total > 0 && (
        <div className="asset-footer">
          <span className="row">
            <button type="button" disabled={page <= 1} onClick={() => setPage((p) => p - 1)} aria-label="Previous page">
              «
            </button>
            <span>
              Page {Math.min(page, pages)} of {pages} · {total} entr{total === 1 ? 'y' : 'ies'}
            </span>
            <button type="button" disabled={page >= pages} onClick={() => setPage((p) => p + 1)} aria-label="Next page">
              »
            </button>
          </span>
        </div>
      )}
    </div>
  )
}

export default function RunLogs(): JSX.Element {
  const [searchDraft, setSearchDraft] = useState('')
  const [search, setSearch] = useState('')
  const [sessions, setSessions] = useState<{ rows: LoginSession[]; total: number }>({ rows: [], total: 0 })
  const [page, setPage] = useState(1)
  const [selected, setSelected] = useState<{ log: LoginSession; search?: string }>()
  const [error, setError] = useState<string>()
  const [reload, setReload] = useState(0)

  useEffect(() => {
    let cancelled = false
    window.api
      .listSessionLogs({ offset: (page - 1) * SESSION_PAGE, limit: SESSION_PAGE, search: search.trim() || undefined })
      .then((r) => {
        if (cancelled) return
        setSessions(r)
        // Keep the open viewer's stages and counts current.
        setSelected((s) => {
          const fresh = s && r.rows.find((x) => x.session.id === s.log.session.id)
          return fresh ? { ...s, log: fresh } : s
        })
      })
      .catch((err: Error) => !cancelled && setError(err.message))
    return () => {
      cancelled = true
    }
  }, [page, search, reload])

  function runSearch(): void {
    setSearch(searchDraft)
    setPage(1)
  }

  function clearSearch(): void {
    setSearchDraft('')
    setSearch('')
    setPage(1)
  }

  const now = Date.now()
  const pages = Math.max(1, Math.ceil(sessions.total / SESSION_PAGE))

  return (
    <>
      <div className="card">
        <div className="actions">
          <h3>
            Session logs
            <HelpButton page="overview" section="session-logs" />
          </h3>
          <button type="button" onClick={() => setReload((n) => n + 1)}>
            Refresh
          </button>
        </div>
        <p className="muted">
          One log per login, kept whatever stage it reached: the login itself, the screens used, and every Discover, Plan and
          Execute started before the next login.
        </p>
        {error && <p className="status-error">{error}</p>}
        <div className="asset-filters">
          <input
            aria-label="Search all session logs"
            placeholder="Search log text"
            value={searchDraft}
            onChange={(e) => setSearchDraft(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && runSearch()}
          />
          <button type="button" onClick={runSearch}>
            Search
          </button>
          <button type="button" disabled={!searchDraft && !search} onClick={clearSearch}>
            Clear
          </button>
        </div>
        {sessions.rows.length === 0 ? (
          <p className="muted">{search ? 'No session log contains that text.' : 'No session logs yet.'}</p>
        ) : (
          <>
            <table className="inventory-table">
              <thead>
                <tr>
                  <th scope="col">Started</th>
                  <th scope="col">By</th>
                  <th scope="col">Orgs</th>
                  <th scope="col">Stages run</th>
                  <th scope="col">Status</th>
                  <th scope="col">Entries</th>
                  <th scope="col">Errors</th>
                </tr>
              </thead>
              <tbody>
                {sessions.rows.map((l) => (
                  <tr
                    key={l.session.id}
                    className={`asset-row ${l.session.id === selected?.log.session.id ? 'row-current' : ''}`}
                    onClick={() => setSelected({ log: l, search: search.trim() || undefined })}
                  >
                    <td title={new Date(l.session.startedAt).toLocaleString()}>
                      {ageText(l.session.startedAt, now)}
                      <div className="note">{new Date(l.session.startedAt).toLocaleString()}</div>
                    </td>
                    <td>{l.session.startedBy}</td>
                    <td>{l.session.scopeLabel ?? <span className="muted">not logged in</span>}</td>
                    <td>
                      <StageChips stages={l.stages} />
                    </td>
                    <td>
                      <span className={STATUS_PILL[l.session.status]}>{statusText(l.session.status)}</span>
                    </td>
                    <td>{l.entryCount}</td>
                    <td>{l.errorCount}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="asset-footer">
              <span className="row">
                <button type="button" disabled={page <= 1} onClick={() => setPage((p) => p - 1)} aria-label="Previous page">
                  «
                </button>
                <span>
                  Page {Math.min(page, pages)} of {pages} · {sessions.total} session{sessions.total === 1 ? '' : 's'}
                </span>
                <button type="button" disabled={page >= pages} onClick={() => setPage((p) => p + 1)} aria-label="Next page">
                  »
                </button>
              </span>
            </div>
          </>
        )}
      </div>

      {selected && (
        <LogViewer
          key={`${selected.log.session.id}:${selected.search ?? ''}`}
          log={selected.log}
          initialSearch={selected.search}
          onClose={() => setSelected(undefined)}
        />
      )}
    </>
  )
}
