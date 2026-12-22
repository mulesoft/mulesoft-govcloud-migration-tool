/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { useEffect, useMemo, useState, type JSX } from 'react'
import type { ScopeStructure, Wave, WaveScopeEntry, WaveStatus } from '../../../shared/workspaceTypes'
import HelpButton from '../help/HelpButton'
import { isProductionEnv } from './workspaceView'

// Wave + scope editor (MIGRATION_WORKSPACE_PLAN.md §3.2). The BG tree comes
// from the catalog (DB snapshot), so opening this makes no REST call.
// Per-env migrated counts arrive with the asset table (W-4).

type Env = ScopeStructure['environments'][number]

interface Props {
  structure: ScopeStructure
  // Absent = create a new wave.
  wave?: Wave
  scope: WaveScopeEntry[]
  owner: string
  onSave: (args: { name: string; notes: string; status: WaveStatus; scope: WaveScopeEntry[] }) => Promise<void>
  onCancel?: () => void
}

const envKey = (bgId: string, envId: string): string => `${bgId}:${envId}`

export default function ScopePicker({ structure, wave, scope, owner, onSave, onCancel }: Props): JSX.Element {
  const [name, setName] = useState(wave?.name ?? '')
  const [notes, setNotes] = useState(wave?.notes ?? '')
  const [status, setStatus] = useState<WaveStatus>(wave?.status ?? 'open')
  const [whole, setWhole] = useState<Set<string>>(() => new Set(scope.filter((e) => !e.envId).map((e) => e.bgId)))
  const [envs, setEnvs] = useState<Set<string>>(
    () => new Set(scope.filter((e) => e.envId).map((e) => envKey(e.bgId, e.envId as string)))
  )
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string>()
  // Open follow-ups block archiving (main checks it too).
  const [openFollowUps, setOpenFollowUps] = useState(0)
  const waveId = wave?.id
  useEffect(() => {
    if (waveId === undefined) return
    let cancelled = false
    window.api
      .listFollowUps({ waveId })
      .then((rows) => !cancelled && setOpenFollowUps(rows.length))
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [waveId])
  // Done and archived are read-only (main checks both too).
  const blocked = (s: WaveStatus): boolean => openFollowUps > 0 && wave?.status !== s
  const readOnly = wave !== undefined && wave.status !== 'open' && status !== 'open'
  // Back to read-only: drop scope edits made while Open was picked, so Save keeps the saved scope.
  useEffect(() => {
    if (!readOnly) return
    setWhole(new Set(scope.filter((e) => !e.envId).map((e) => e.bgId)))
    setEnvs(new Set(scope.filter((e) => e.envId).map((e) => envKey(e.bgId, e.envId as string))))
  }, [readOnly, scope])

  const { children, envsByBg, depth } = useMemo(() => {
    const children = new Map<string, string[]>()
    const envsByBg = new Map<string, Env[]>()
    const ids = new Set(structure.businessGroups.map((b) => b.id))
    for (const bg of structure.businessGroups) {
      const parent = bg.parentId && ids.has(bg.parentId) && bg.id !== structure.rootId ? bg.parentId : ''
      children.set(parent, [...(children.get(parent) ?? []), bg.id])
    }
    for (const env of structure.environments) envsByBg.set(env.bgId, [...(envsByBg.get(env.bgId) ?? []), env])
    const depth = new Map<string, number>()
    const walk = (id: string, d: number): void => {
      depth.set(id, d)
      for (const c of children.get(id) ?? []) walk(c, d + 1)
    }
    for (const top of children.get('') ?? []) walk(top, 0)
    return { children, envsByBg, depth }
  }, [structure])

  // Depth-first order, so children sit under their parent.
  const ordered = useMemo(() => {
    const out: string[] = []
    const walk = (id: string): void => {
      out.push(id)
      for (const c of children.get(id) ?? []) walk(c)
    }
    for (const top of children.get('') ?? []) walk(top)
    return out
  }, [children])

  const bgById = useMemo(() => new Map(structure.businessGroups.map((b) => [b.id, b])), [structure])

  function descendants(id: string): string[] {
    return [id, ...(children.get(id) ?? []).flatMap(descendants)]
  }

  function toggleWhole(bgId: string): void {
    setWhole((prev) => {
      const next = new Set(prev)
      if (next.has(bgId)) next.delete(bgId)
      else next.add(bgId)
      return next
    })
  }

  function toggleEnv(bgId: string, envId: string): void {
    setEnvs((prev) => {
      const next = new Set(prev)
      const k = envKey(bgId, envId)
      if (next.has(k)) next.delete(k)
      else next.add(k)
      return next
    })
  }

  function addWithChildren(bgId: string): void {
    setWhole((prev) => new Set([...prev, ...descendants(bgId)]))
  }

  function pickEnvs(match: (env: Env) => boolean): void {
    setEnvs((prev) => {
      const next = new Set(prev)
      for (const env of structure.environments) if (match(env)) next.add(envKey(env.bgId, env.id))
      return next
    })
  }

  function clearAll(): void {
    setWhole(new Set())
    setEnvs(new Set())
  }

  // A whole BG covers its envs, so explicit env picks under it are dropped.
  const entries: WaveScopeEntry[] = [
    ...[...whole].map((bgId) => ({ bgId })),
    ...[...envs]
      .map((k) => {
        const [bgId, envId] = k.split(':')
        return { bgId, envId }
      })
      .filter((e) => !whole.has(e.bgId))
  ]
  // Envs covered: every env of a whole BG, plus explicit picks elsewhere.
  const envCount =
    [...whole].reduce((n, bgId) => n + (envsByBg.get(bgId)?.length ?? 0), 0) +
    entries.filter((e) => e.envId).length

  async function save(): Promise<void> {
    setSaving(true)
    setError(undefined)
    try {
      await onSave({ name: name.trim(), notes, status, scope: entries })
    } catch (err) {
      setError((err as Error).message)
      setSaving(false)
    }
  }

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="scope-picker-title">
      <div className="modal scope-picker">
        <h2 id="scope-picker-title">
          {wave ? `Edit wave "${wave.name}"` : 'New wave'}
          <HelpButton page="overview" section="wave-dialog" />
        </h2>
        <p className="muted">
          A wave is a saved unit of work — a set of business groups and environments you migrate together, over as many
          sessions as it takes. Business groups and environments below come from the saved snapshot.
        </p>

        <div className="two-col">
          <label>
            Wave name
            <input value={name} maxLength={255} placeholder="Retail — Sandbox + QA" onChange={(e) => setName(e.target.value)} />
          </label>
          <label>
            Owner
            <input value={wave?.owner ?? owner} disabled />
          </label>
        </div>
        <label>
          Notes
          <input value={notes} maxLength={4000} onChange={(e) => setNotes(e.target.value)} />
        </label>
        {wave && (
          <label>
            Status
            <select value={status} onChange={(e) => setStatus(e.target.value as WaveStatus)}>
              <option value="open">Open</option>
              <option value="done" disabled={blocked('done')}>
                {blocked('done') ? `Done (resolve the ${openFollowUps} open follow-up(s) first)` : 'Done (read-only)'}
              </option>
              <option value="archived" disabled={blocked('archived')}>
                {blocked('archived')
                  ? `Archived (resolve the ${openFollowUps} open follow-up(s) first)`
                  : 'Archived (read-only, listed only with Show archived)'}
              </option>
            </select>
          </label>
        )}
        {readOnly && <p className="muted">The scope can&apos;t change while the wave is {status}. Set Status to Open to edit it.</p>}

        {/* Two fieldsets: the list must be a direct child of the dialog to scroll (Chromium doesn't
            size a fieldset's contents to the fieldset). */}
        <fieldset className="plain-fieldset" disabled={readOnly}>
        <div className="scope-quick">
          <span className="muted">Quick picks:</span>
          <button type="button" onClick={() => pickEnvs((e) => !isProductionEnv(e))}>
            All Sandbox / Design
          </button>
          <button type="button" onClick={() => pickEnvs(isProductionEnv)}>
            All Production
          </button>
          <button type="button" onClick={clearAll}>
            Clear
          </button>
        </div>
        </fieldset>

        <div className="scope-tree">
        <fieldset className="plain-fieldset" disabled={readOnly}>
          {ordered.map((bgId) => {
            const bg = bgById.get(bgId)
            if (!bg) return null
            const isWhole = whole.has(bgId)
            const bgEnvs = envsByBg.get(bgId) ?? []
            return (
              <div key={bgId} className="scope-bg" style={{ paddingLeft: (depth.get(bgId) ?? 0) * 20 }}>
                <div className="scope-bg-row">
                  <label className="scope-check">
                    <input type="checkbox" checked={isWhole} onChange={() => toggleWhole(bgId)} />
                    <strong>{bg.name}</strong>
                    {bgId === structure.rootId && <span className="muted"> (root — includes org-level objects)</span>}
                    <span className="muted"> · whole BG</span>
                  </label>
                  {(children.get(bgId)?.length ?? 0) > 0 && (
                    <button type="button" className="link scope-children" onClick={() => addWithChildren(bgId)}>
                      + this BG and its children
                    </button>
                  )}
                </div>
                {bgEnvs.length > 0 && (
                  <div className="scope-envs">
                    {bgEnvs.map((env) => (
                      <label key={env.id} className="scope-check scope-env">
                        <input
                          type="checkbox"
                          checked={isWhole || envs.has(envKey(bgId, env.id))}
                          disabled={isWhole}
                          onChange={() => toggleEnv(bgId, env.id)}
                        />
                        {env.name}
                        <span className={`env-type ${isProductionEnv(env) ? 'env-prod' : ''}`}>
                          {isProductionEnv(env) ? 'Production' : (env.type ?? 'Sandbox')}
                        </span>
                      </label>
                    ))}
                  </div>
                )}
              </div>
            )
          })}
        </fieldset>
        </div>

        {error && <p className="status-error">{error}</p>}
        <div className="actions">
          <span className="muted">
            {entries.length === 0
              ? 'Pick at least one business group or environment'
              : `${new Set(entries.map((e) => e.bgId)).size} BG(s) · ${envCount} env(s) · ${whole.size} whole BG(s)`}
          </span>
          <div className="row">
            {onCancel && (
              <button type="button" onClick={onCancel} disabled={saving}>
                Cancel
              </button>
            )}
            <button
              type="button"
              className="primary"
              disabled={saving || !name.trim() || entries.length === 0}
              onClick={() => void save()}
            >
              {saving ? 'Saving…' : wave ? 'Save wave' : 'Create wave'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
