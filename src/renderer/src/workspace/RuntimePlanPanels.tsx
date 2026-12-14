/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { useEffect, useState, type JSX } from 'react'
import type {
  PlanItem,
  RuntimeAppOptions,
  RuntimeDeployTarget,
  RuntimeDestinationOptions,
  RuntimePlanLookups,
  RuntimePlanOptions
} from '../../../shared/workspaceTypes'

// Runtime Manager Plan options (MIGRATION_WORKSPACE_PLAN.md §9.1 W-7b2):
// the wave's destination defaults above the plan, and one app's own options
// in its step drawer. Both are saved in the database (no secrets) and need a Re-plan.
// Protected values are typed here and sent to main's memory only: the inputs
// are cleared after, and only the names held come back.

const VCORES = ['0.1', '0.2', '0.5', '1', '1.5', '2', '2.5', '3', '3.5', '4']

function DestinationFields({
  value,
  onChange,
  targets,
  blank
}: {
  value: RuntimeDestinationOptions
  onChange: (patch: Partial<RuntimeDestinationOptions>) => void
  targets: RuntimeDeployTarget[]
  // What an empty choice means: the defaults (an app) or nothing yet (the defaults).
  blank: string
}): JSX.Element {
  const target = targets.find((t) => t.id === value.targetId)
  const kind = target?.kind
  const text = (v: string): string | undefined => (v.trim() ? v.trim() : undefined)
  return (
    <div className="deploy-grid">
      <div className="deploy-col">
        <label>
          Deploy to (CloudHub 2.0 space, Runtime Fabric, or Hybrid server)
          <select value={value.targetId ?? ''} onChange={(e) => onChange({ targetId: text(e.target.value), runtimeVersion: undefined })}>
            <option value="">{blank}</option>
            {targets.map((t) => (
              <option key={t.id} value={t.id}>
                {t.kind === 'rtf' ? 'Runtime Fabric' : t.kind === 'hybrid' ? 'Hybrid' : 'CloudHub 2.0'} · {t.name}
                {t.detail ? ` — ${t.detail}` : ''}
              </option>
            ))}
          </select>
        </label>
        {value.targetId && !target && <span className="status-warn">Not available in the target business group(s) any more.</span>}
        <label>
          Runtime version
          {target && target.runtimeVersions.length > 0 ? (
            <select value={value.runtimeVersion ?? ''} onChange={(e) => onChange({ runtimeVersion: text(e.target.value) })}>
              <option value="">Newest on the source app&apos;s minor version</option>
              {target.runtimeVersions.map((v) => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))}
            </select>
          ) : (
            <input
              value={value.runtimeVersion ?? ''}
              onChange={(e) => onChange({ runtimeVersion: text(e.target.value) })}
              placeholder="Newest on the source app's minor version"
            />
          )}
        </label>
      </div>
      <div className="deploy-col">
        <label>
          Replicas
          <input
            type="number"
            min={1}
            max={8}
            value={value.replicas ?? ''}
            placeholder="As the source app"
            onChange={(e) => onChange({ replicas: e.target.value ? Number(e.target.value) : undefined })}
          />
        </label>
        {kind === 'cloudhub2' && (
          <label>
            vCores (CloudHub 2.0)
            <select value={value.vCores ?? ''} onChange={(e) => onChange({ vCores: text(e.target.value) })}>
              <option value="">As the source app</option>
              {VCORES.map((v) => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))}
            </select>
          </label>
        )}
        {kind === 'rtf' && (
          <>
            <label>
              CPU reserved / limit (Runtime Fabric)
              <span className="row">
                <input value={value.cpuReserved ?? ''} placeholder="500m" onChange={(e) => onChange({ cpuReserved: text(e.target.value) })} />
                <input value={value.cpuLimit ?? ''} placeholder="1000m" onChange={(e) => onChange({ cpuLimit: text(e.target.value) })} />
              </span>
            </label>
            <label>
              Memory reserved (Runtime Fabric)
              <input value={value.memoryReserved ?? ''} placeholder="1000Mi" onChange={(e) => onChange({ memoryReserved: text(e.target.value) })} />
            </label>
          </>
        )}
      </div>
    </div>
  )
}

// Every target business group's targets, once each.
export function allTargets(lookups: RuntimePlanLookups | undefined, bgId?: string): RuntimeDeployTarget[] {
  const seen = new Map<string, RuntimeDeployTarget>()
  for (const bg of lookups?.targetBgs ?? []) {
    if (bgId && bg.id !== bgId) continue
    for (const t of bg.targets) if (!seen.has(t.id)) seen.set(t.id, t)
  }
  return [...seen.values()].sort((a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name))
}

export function RuntimeDestinationPanel({
  waveId,
  lookups,
  lookupsError,
  options,
  onSaved,
  onRefreshTargets
}: {
  waveId: number
  lookups?: RuntimePlanLookups
  lookupsError?: string
  options: RuntimePlanOptions
  onSaved: () => void
  onRefreshTargets: () => void
}): JSX.Element {
  const [draft, setDraft] = useState<RuntimeDestinationOptions>(options.defaults)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  useEffect(() => setDraft(options.defaults), [options.defaults])
  const targets = allTargets(lookups)
  const chosen = targets.find((t) => t.id === options.defaults.targetId)
  const changed = JSON.stringify(draft) !== JSON.stringify(options.defaults)

  async function save(): Promise<void> {
    setBusy(true)
    setError(undefined)
    try {
      await window.api.setPlanOptions({ waveId, module: 'runtime_manager', objectKey: '', options: draft })
      onSaved()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <details className="card" open={!options.defaults.targetId}>
      <summary>
        <strong>Destination defaults</strong>{' '}
        <span className="muted">— {chosen ? `${chosen.name}${options.defaults.runtimeVersion ? ` · ${options.defaults.runtimeVersion}` : ''}` : 'no space or fabric picked yet'}</span>
      </summary>
      <p className="muted">
        For every selected app, unless its own options (open its step) say otherwise. Saved with the wave; Re-plan after
        a change.
      </p>
      {!lookups && !lookupsError && <p className="muted">Reading the target&apos;s spaces and fabrics…</p>}
      {lookupsError && <p className="status-error">{lookupsError}</p>}
      {lookups?.targetBgs.filter((b) => b.error).map((b) => (
        <p key={b.id} className="status-error">
          {b.name}: {b.error}
        </p>
      ))}
      {lookups && lookups.targetBgs.length === 0 && (
        <p className="muted">None of the selected apps&apos; business groups is in the target yet.</p>
      )}
      <DestinationFields value={draft} onChange={(p) => setDraft((d) => ({ ...d, ...p }))} targets={targets} blank="— pick one —" />
      <p className="row deploy-actions">
        <button type="button" className="primary" disabled={busy || !changed} onClick={() => void save()}>
          {busy ? 'Saving…' : 'Save defaults'}
        </button>
        <button type="button" onClick={onRefreshTargets} title="Read the target's spaces and fabrics again">
          ↻ Spaces and fabrics
        </button>
        {error && <span className="status-error">{error}</span>}
      </p>
    </details>
  )
}

function propertiesText(p: Record<string, string> | undefined): string {
  return Object.entries(p ?? {})
    .map(([k, v]) => `${k}=${v}`)
    .join('\n')
}

function parseProperties(text: string): Record<string, string> | undefined {
  const out: Record<string, string> = {}
  for (const line of text.split('\n')) {
    if (!line.trim()) continue
    const at = line.indexOf('=')
    if (at < 1) throw new Error(`"${line.slice(0, 40)}" isn't name=value`)
    out[line.slice(0, at).trim()] = line.slice(at + 1)
  }
  return Object.keys(out).length ? out : undefined
}

export function RuntimeAppOptionsPanel({
  waveId,
  item,
  lookups,
  saved,
  held,
  onSaved,
  onHeld
}: {
  waveId: number
  item: PlanItem
  lookups?: RuntimePlanLookups
  saved: RuntimeAppOptions | undefined
  held: string[]
  onSaved: () => void
  onHeld: (names: string[]) => void
}): JSX.Element {
  const initial = saved ?? {}
  const [draft, setDraft] = useState<RuntimeAppOptions>(initial)
  const [props, setProps] = useState(propertiesText(initial.properties))
  const [secrets, setSecrets] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const [secretError, setSecretError] = useState<string>()
  const targetBgId = typeof item.params.targetBgId === 'string' ? item.params.targetBgId : undefined
  const protectedKeys = Array.isArray(item.params.protectedKeys) ? item.params.protectedKeys.map(String) : []
  const text = (v: string): string | undefined => (v.trim() ? v.trim() : undefined)

  async function save(): Promise<void> {
    setBusy(true)
    setError(undefined)
    try {
      const options: RuntimeAppOptions = { ...draft, properties: parseProperties(props) }
      const empty = Object.values(options).every((v) => v === undefined)
      await window.api.setPlanOptions({ waveId, module: 'runtime_manager', objectKey: item.sourceObjectId, options: empty ? null : options })
      onSaved()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  async function hold(): Promise<void> {
    setSecretError(undefined)
    try {
      onHeld(await window.api.setRuntimeSecureValues({ waveId, objectId: item.sourceObjectId, values: Object.fromEntries(Object.entries(secrets).filter(([, v]) => v)) }))
      setSecrets({})
    } catch (err) {
      setSecretError((err as Error).message)
    }
  }

  return (
    <>
      <h4>This app&apos;s options</h4>
      <p className="muted">Empty fields use the destination defaults. Saved with the wave; Re-plan after a change.</p>
      <div className="deploy-grid">
        <div className="deploy-col">
          <label>
            Target name
            <input
              value={draft.appName ?? ''}
              placeholder={String(item.params.targetName ?? '')}
              onChange={(e) => setDraft((d) => ({ ...d, appName: text(e.target.value) }))}
            />
          </label>
        </div>
        <div className="deploy-col">
          <label>
            Version (in the target Exchange)
            <input
              value={draft.version ?? ''}
              placeholder={String(item.params.version ?? 'As deployed, else 1.0.0')}
              onChange={(e) => setDraft((d) => ({ ...d, version: text(e.target.value) }))}
            />
          </label>
        </div>
      </div>
      <DestinationFields
        value={draft}
        onChange={(p) => setDraft((d) => ({ ...d, ...p }))}
        targets={allTargets(lookups, targetBgId)}
        blank="The destination default"
      />
      <label className="deploy-props">
        Property overrides (name=value, one per line; the others are copied from the source deployment)
        <textarea rows={4} value={props} onChange={(e) => setProps(e.target.value)} spellCheck={false} />
      </label>
      <p className="row deploy-actions">
        <button type="button" className="primary" disabled={busy} onClick={() => void save()}>
          {busy ? 'Saving…' : 'Save app options'}
        </button>
        {error && <span className="status-error">{error}</span>}
      </p>

      {protectedKeys.length > 0 && (
        <>
          <h4>Protected values</h4>
          <p className="muted">
            Runtime Manager never returns them, so enter them for the target. They stay in this app&apos;s memory only,
            never saved or logged, and are asked for again after a restart.
          </p>
          {protectedKeys.map((k) => (
            <label key={k} className="deploy-props">
              <span>
                {k} {held.includes(k) ? <span className="pill pill-success">held</span> : <span className="pill pill-pending">needed</span>}
              </span>
              <input
                type="password"
                autoComplete="off"
                value={secrets[k] ?? ''}
                placeholder={held.includes(k) ? 'Held: type to replace' : ''}
                onChange={(e) => setSecrets((s) => ({ ...s, [k]: e.target.value }))}
              />
            </label>
          ))}
          <p className="row deploy-actions">
            <button type="button" disabled={Object.values(secrets).every((v) => !v)} onClick={() => void hold()}>
              Hold values
            </button>
            {secretError && <span className="status-error">{secretError}</span>}
          </p>
        </>
      )}
    </>
  )
}
