/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { useCallback, useEffect, useMemo, useState, type JSX } from 'react'
import type { ScopeStructure, Wave, WaveScopeEntry, WaveStatus, WorkspaceModule } from '../../../shared/workspaceTypes'
import type { OrgConnection } from '../types'
import StageRail, { type StageStatus } from './StageRail'
import ScopePicker from './ScopePicker'
import OverviewPanel from './OverviewPanel'
import CicdGuide from './CicdGuide'
import HelpButton from '../help/HelpButton'
import { useCatalogQuery } from './useCatalogQuery'
import {
  CICD_STAGES,
  TABS,
  ageText,
  isStale,
  loadAutoSync,
  loadLastWaveId,
  loadView,
  saveAutoSync,
  saveLastWaveId,
  saveView,
  scopeSummary,
  stagesFor,
  type CicdStage,
  type DiscoverFocus,
  type Stage,
  type WorkspaceTab,
  type WorkspaceView
} from './workspaceView'

// The workspace shell (MIGRATION_WORKSPACE_PLAN.md §3, W-3): header with the
// org pair, wave, scope, snapshot age and auto-sync; module tabs; a stage rail
// per tab. The stage panels are the existing module sections for now.

interface Props {
  source: OrgConnection
  target: OrgConnection
  // dbSelected: objects ticked in the asset table for this wave + module.
  stageStatus: (module: WorkspaceModule, dbSelected?: number) => Record<Stage, StageStatus>
  // wave is undefined until one is open (or when the DB is unreachable).
  renderStage: (module: WorkspaceModule, stage: Stage, goTo: (stage: Stage) => void, wave?: Wave, focus?: DiscoverFocus) => JSX.Element
  onConnections: () => void
}

type Picker = { mode: 'create' } | { mode: 'edit'; wave: Wave; scope: WaveScopeEntry[] }

export default function WorkspaceShell({ source, target, stageStatus, renderStage, onConnections }: Props): JSX.Element {
  const sourceOrgId = source.orgId ?? ''
  const targetOrgId = target.orgId ?? ''

  const [structure, setStructure] = useState<ScopeStructure>()
  const [structureError, setStructureError] = useState<string>()
  const [refreshing, setRefreshing] = useState(false)
  // Every wave, archived too; the header and first load use the unarchived ones.
  const [allWaves, setAllWaves] = useState<Wave[]>([])
  const waves = useMemo(() => allWaves.filter((w) => w.status !== 'archived'), [allWaves])
  const [showArchived, setShowArchived] = useState(false)
  const [wavesError, setWavesError] = useState<string>()
  const [wave, setWave] = useState<Wave>()
  const [scope, setScope] = useState<WaveScopeEntry[]>([])
  const [view, setView] = useState<WorkspaceView>(() => loadView(undefined))
  const [picker, setPicker] = useState<Picker | null>(null)
  const [autoSync, setAutoSyncState] = useState(loadAutoSync)
  const [now, setNow] = useState(Date.now())
  const [loadAttempt, setLoadAttempt] = useState(0)
  const [focus, setFocus] = useState<DiscoverFocus>()

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(t)
  }, [])

  useEffect(() => {
    void window.api.setAutoSync({ on: autoSync }).catch(() => undefined)
  }, [autoSync])

  const openWave = useCallback(
    async (w: Wave): Promise<void> => {
      setWave(w)
      setView(loadView(w.id))
      saveLastWaveId(sourceOrgId, targetOrgId, w.id)
      try {
        setScope(await window.api.getWaveScope({ waveId: w.id }))
      } catch (err) {
        setScope([])
        setWavesError((err as Error).message)
      }
    },
    [sourceOrgId, targetOrgId]
  )

  const reloadWaves = useCallback(async (): Promise<void> => {
    try {
      setAllWaves(await window.api.listWaves({ includeArchived: true }))
      setWavesError(undefined)
    } catch (err) {
      setWavesError((err as Error).message)
    }
  }, [])

  // First load: the snapshot (no REST unless there is none yet), then the
  // waves — reopening the last wave, or offering to create the first one.
  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const s = await window.api.getSourceStructure()
        if (!cancelled) {
          setStructure(s)
          setStructureError(undefined)
        }
      } catch (err) {
        if (!cancelled) setStructureError((err as Error).message)
      }
      try {
        const all = await window.api.listWaves({ includeArchived: true })
        if (cancelled) return
        setAllWaves(all)
        setWavesError(undefined)
        const list = all.filter((w) => w.status !== 'archived')
        const lastId = loadLastWaveId(sourceOrgId, targetOrgId)
        const last = list.find((w) => w.id === lastId) ?? list[0]
        if (last) await openWave(last)
        else setPicker({ mode: 'create' })
      } catch (err) {
        if (!cancelled) setWavesError((err as Error).message)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [sourceOrgId, targetOrgId, openWave, loadAttempt])

  async function refreshStructure(): Promise<void> {
    setRefreshing(true)
    try {
      setStructure(await window.api.getSourceStructure({ refresh: true }))
      setStructureError(undefined)
    } catch (err) {
      setStructureError((err as Error).message)
    } finally {
      setRefreshing(false)
    }
  }

  function updateView(patch: (v: WorkspaceView) => WorkspaceView): void {
    setView((prev) => {
      const next = patch(prev)
      saveView(wave?.id, next)
      return next
    })
  }

  async function editWave(waveId: number): Promise<void> {
    const w = allWaves.find((x) => x.id === waveId) ?? (wave?.id === waveId ? wave : undefined)
    if (!w) return
    const s = w.id === wave?.id ? scope : await window.api.getWaveScope({ waveId })
    setPicker({ mode: 'edit', wave: w, scope: s })
  }

  async function savePicker(args: { name: string; notes: string; status: WaveStatus; scope: WaveScopeEntry[] }): Promise<void> {
    let saved: Wave
    if (picker?.mode === 'edit') {
      // Main refuses scope changes on a done/archived wave: set the scope while the wave is open.
      const update = (): Promise<Wave> =>
        window.api.updateWave({ waveId: picker.wave.id, name: args.name, notes: args.notes || null, status: args.status })
      if (args.status === 'open') {
        saved = await update()
        await window.api.setWaveScope({ waveId: saved.id, entries: args.scope })
      } else {
        await window.api.setWaveScope({ waveId: picker.wave.id, entries: args.scope })
        saved = await update()
      }
    } else {
      saved = await window.api.createWave({ name: args.name, notes: args.notes || undefined })
      await window.api.setWaveScope({ waveId: saved.id, entries: args.scope })
    }
    setPicker(null)
    await reloadWaves()
    if (picker?.mode === 'create' || saved.id === wave?.id) await openWave(saved)
  }

  function toggleAutoSync(on: boolean): void {
    setAutoSyncState(on)
    saveAutoSync(on)
  }

  // A done or archived wave is read-only: only Overview (and the CI/CD Setup guide) opens until Edit sets it back to Open.
  const locked = wave !== undefined && wave.status !== 'open'
  const opensWhenLocked = (t: WorkspaceTab): boolean => t === 'overview' || t === 'cicd'
  const tab = locked && !opensWhenLocked(view.tab) ? 'overview' : view.tab
  const module = tab === 'overview' || tab === 'cicd' ? undefined : tab
  const cicdStage: CicdStage = view.cicdStage ?? 'cicd-setup'
  const goToCicd = (c: CicdStage): void => updateView((v) => ({ ...v, cicdStage: c }))
  // A stage saved before the tab lost it (Network's Plan and Execute) opens Discover.
  const savedStage = module ? view.stages[module] : undefined
  const stage: Stage = module && savedStage && stagesFor(module).some((s) => s.key === savedStage) ? savedStage : 'discover'
  // Same key as the asset table's read, so the two share one IPC call.
  const dbSelection = useCatalogQuery(wave && module ? `selection:${wave.id}:${module}` : null, () =>
    window.api.getSelection({ waveId: wave?.id ?? 0, module })
  )
  // Each screen opened goes into the session log, with the state it shows.
  const waveId = wave?.id
  useEffect(() => {
    if (waveId) void window.api.logView({ waveId, module, stage: module ? stage : undefined }).catch(() => undefined)
  }, [waveId, module, stage])
  // A focus applies once: moving to another stage or tab drops it.
  const goTo = (s: Stage): void => {
    setFocus(undefined)
    if (module) updateView((v) => ({ ...v, stages: { ...v.stages, [module]: s } }))
  }
  const openInDiscover = (to: Omit<DiscoverFocus, 'n'>): void => {
    setFocus((prev) => ({ ...to, n: (prev?.n ?? 0) + 1 }))
    updateView((v) => ({ ...v, tab: to.module, stages: { ...v.stages, [to.module]: 'discover' } }))
  }
  // The current wave stays selectable even when archived.
  const waveOptions = wave && !waves.some((w) => w.id === wave.id) ? [wave, ...waves] : waves

  return (
    <div className="workspace">
      <header className="ws-header">
        <div className="ws-header-row">
          <span className="ws-org">
            <span className="org-tag org-tag-source">Source</span> {source.orgName ?? sourceOrgId}
            <span className="muted"> · {source.username}</span>
          </span>
          <span className="arrow-inline">→</span>
          <span className="ws-org">
            <span className="org-tag org-tag-target">Target</span> {target.orgName ?? targetOrgId}
            <span className="muted"> · {target.username}</span>
          </span>
          <button type="button" className="ws-connections" onClick={onConnections}>
            Connections
          </button>
        </div>
        <div className="ws-header-row">
          <span className="ws-field">
            <span className="muted">
              Wave
              <HelpButton page="overview" section="waves" />
            </span>
            <select
              aria-label="Wave"
              value={wave?.id ?? ''}
              onChange={(e) => {
                const w = waveOptions.find((x) => x.id === Number(e.target.value))
                if (w) void openWave(w)
              }}
            >
              {!wave && <option value="">No wave</option>}
              {waveOptions.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                  {w.status !== 'open' ? ` (${w.status})` : ''}
                </option>
              ))}
            </select>
            <button type="button" disabled={!structure || !!wavesError} onClick={() => setPicker({ mode: 'create' })}>
              New
            </button>
          </span>
          <span className="ws-field">
            <span className="muted">
              Scope
              <HelpButton page="overview" section="wave-dialog" />
            </span>{' '}
            {wave ? scopeSummary(scope, structure) : '—'}
            <button type="button" disabled={!wave || !structure} onClick={() => wave && void editWave(wave.id)}>
              Edit
            </button>
          </span>
          <span className="ws-field" title={structure ? `Read from ${structure.loadedFrom === 'db' ? 'the saved DB snapshot' : 'Anypoint'}` : undefined}>
            <span className="muted">
              Snapshot
              <HelpButton page="overview" section="header" />
            </span>
            {structure ? (
              <span className={isStale(structure.refreshedAt, now) ? 'status-warn' : undefined}>
                {ageText(structure.refreshedAt, now)}
              </span>
            ) : (
              '—'
            )}
            <button type="button" disabled={refreshing} onClick={() => void refreshStructure()} title="Re-read business groups and environments from both orgs">
              {refreshing ? '…' : '↻'}
            </button>
          </span>
          <label className="ws-toggle" title="On: opening a business group or environment syncs it into the DB when the copy is over 10 minutes old">
            <input type="checkbox" checked={autoSync} onChange={(e) => toggleAutoSync(e.target.checked)} />
            Auto-sync
          </label>
        </div>
        {locked && (
          <p className="status-warn ws-banner">
            This wave is {wave?.status}, so it is read-only: the module tabs are closed. To work in it again, select Edit and
            set Status to Open.
          </p>
        )}
        {(wavesError || structureError) && (
          <p className="status-error ws-banner">
            {wavesError && `Waves need the database: ${wavesError}. The module sections still work, but nothing is saved to a wave.`}
            {wavesError && structureError && ' '}
            {structureError && `Could not load business groups: ${structureError}`}
            <button type="button" className="link ws-retry" onClick={() => setLoadAttempt((n) => n + 1)}>
              Retry
            </button>
          </p>
        )}
      </header>

      <nav className="ws-tabs" aria-label="Modules">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            className={`ws-tab ${t.key === tab ? 'active' : ''}`}
            aria-current={t.key === tab ? 'page' : undefined}
            disabled={locked && !opensWhenLocked(t.key)}
            title={locked && !opensWhenLocked(t.key) ? `This wave is ${wave?.status}. Edit it and set Status to Open to make changes` : undefined}
            onClick={() => {
              setFocus(undefined)
              updateView((v) => ({ ...v, tab: t.key }))
            }}
          >
            {t.label}
          </button>
        ))}
      </nav>

      <div className="ws-body">
        {module ? (
          <>
            <StageRail current={stage} status={stageStatus(module, dbSelection.data?.length)} onSelect={goTo} stages={stagesFor(module)} />
            <div className="ws-stage">{renderStage(module, stage, goTo, wave, focus)}</div>
          </>
        ) : tab === 'cicd' ? (
          <>
            <StageRail
              stages={CICD_STAGES}
              current={cicdStage}
              status={Object.fromEntries(CICD_STAGES.map((c) => [c.key, { line: c.line }])) as Record<CicdStage, StageStatus>}
              onSelect={goToCicd}
            />
            <div className="ws-stage">
              <CicdGuide chapter={cicdStage} onChapter={goToCicd} />
            </div>
          </>
        ) : (
          <div className="ws-stage">
            <OverviewPanel
              waves={showArchived ? allWaves : waves}
              archivedCount={allWaves.length - waves.length}
              showArchived={showArchived}
              onShowArchived={setShowArchived}
              currentWaveId={wave?.id}
              structure={structure}
              onOpen={(id) => {
                const w = allWaves.find((x) => x.id === id)
                if (w) void openWave(w)
              }}
              onEdit={(id) => void editWave(id)}
              onOpenInDiscover={locked ? undefined : openInDiscover}
              onNew={() => setPicker({ mode: 'create' })}
            />
          </div>
        )}
      </div>

      {picker && structure && (
        <ScopePicker
          key={picker.mode === 'edit' ? picker.wave.id : 'new'}
          structure={structure}
          wave={picker.mode === 'edit' ? picker.wave : undefined}
          scope={picker.mode === 'edit' ? picker.scope : []}
          owner={source.username}
          onSave={savePicker}
          onCancel={() => setPicker(null)}
        />
      )}
    </div>
  )
}
