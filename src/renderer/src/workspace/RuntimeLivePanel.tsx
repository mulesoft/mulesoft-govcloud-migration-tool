/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { useCallback, useEffect, useState, type JSX } from 'react'
import type { AssetRow, RuntimeAppLive } from '../../../shared/workspaceTypes'
import type { StoredArtifact } from '../runtimeTypes'
import AnalysisPanel from './RuntimeAnalysis'

// The Runtime Manager drawer's live part (MIGRATION_WORKSPACE_PLAN.md §9.1
// W-7b1b): the source app's properties and API autodiscovery bindings, read
// from Anypoint when the drawer opens (never stored; protected values never
// read), and Download & analyze / Save JAR with the existing artifact IPC.

interface Props {
  waveId: number
  row: AssetRow
}

function formatBytes(n: number): string {
  if (n > 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`
  return `${Math.max(1, Math.round(n / 1024))} KB`
}

export default function RuntimeLivePanel({ waveId, row }: Props): JSX.Element {
  const [, , platform, ...rest] = row.objectId.split('/')
  const appId = rest.join('/')
  const envId = row.envId ?? ''
  const [live, setLive] = useState<RuntimeAppLive>()
  const [liveError, setLiveError] = useState<string>()
  const [loading, setLoading] = useState(true)
  const [artifact, setArtifact] = useState<StoredArtifact>()
  const [busy, setBusy] = useState(false)
  const [jarError, setJarError] = useState<string>()
  const [notice, setNotice] = useState<string>()
  const [showAnalysis, setShowAnalysis] = useState(false)

  const loadLive = useCallback(async (): Promise<void> => {
    setLoading(true)
    setLiveError(undefined)
    try {
      setLive(await window.api.runtimeAppLive({ waveId, objectId: row.objectId }))
    } catch (err) {
      setLiveError((err as Error).message)
    } finally {
      setLoading(false)
    }
  }, [waveId, row.objectId])

  useEffect(() => {
    void loadLive()
    // A JAR downloaded earlier (this run, or recorded in the database).
    window.api
      .listStoredRuntimeArtifacts({ orgId: row.bgId, envId })
      .then((list) => {
        const mine = list.filter((a) => a.appId === appId && a.platform === platform)
        mine.sort((a, b) => b.downloadedAt.localeCompare(a.downloadedAt))
        if (mine[0]) setArtifact(mine[0])
      })
      .catch(() => undefined)
  }, [loadLive, row.bgId, envId, appId, platform])

  async function download(): Promise<void> {
    if (platform !== 'cloudhub1' && platform !== 'cloudhub2' && platform !== 'hybrid') return
    setBusy(true)
    setJarError(undefined)
    setNotice(undefined)
    try {
      setArtifact(await window.api.fetchAndAnalyzeRuntimeApp({ orgId: row.bgId, envId, appId, platform }))
      setShowAnalysis(true)
      // The bindings now come from the JAR's autodiscovery ids.
      await loadLive()
    } catch (err) {
      setJarError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  async function save(): Promise<void> {
    if (!artifact) return
    setJarError(undefined)
    setNotice(undefined)
    try {
      const res = await window.api.exportRuntimeArtifact({ sha256: artifact.sha256, suggestedName: artifact.artifactFilename })
      if (res.saved) setNotice(`Saved to ${res.path}`)
    } catch (err) {
      setJarError((err as Error).message)
    }
  }

  return (
    <>
      <h4>API autodiscovery</h4>
      {loading && !live && <p className="muted">Reading the deployment…</p>}
      {liveError && <p className="status-error">{liveError}</p>}
      {live && live.apis.length === 0 && (
        <p className="muted">
          {live.analyzed ? 'The app has no API autodiscovery.' : 'No api.id property. Download & analyze to check the app itself.'}
        </p>
      )}
      {live?.apis.map((b, i) => (
        <div key={`${b.property ?? ''}-${b.sourceApiId ?? ''}-${i}`} className="drawer-pair">
          <p>
            <span className={b.migrated ? 'pill pill-success' : 'pill pill-pending'}>{b.migrated ? 'Migrated' : 'Not migrated'}</span>{' '}
            {b.property ?? 'id in the app'}
            {b.sourceApiId && ` = ${b.sourceApiId}`}
            {b.target && <span className="mono-cell"> → {b.target}</span>}
          </p>
          <p className="note">{b.note}</p>
        </div>
      ))}

      <h4>Application JAR</h4>
      <p className="row">
        <button type="button" disabled={busy} onClick={() => void download()}>
          {busy ? 'Downloading…' : artifact ? 'Re-download & analyze' : 'Download & analyze'}
        </button>
        {artifact && (
          <>
            <button type="button" onClick={() => void save()}>
              Save JAR…
            </button>
            <button type="button" aria-expanded={showAnalysis} onClick={() => setShowAnalysis((v) => !v)}>
              {showAnalysis ? 'Hide analysis' : 'Analysis'}
            </button>
          </>
        )}
      </p>
      {artifact && (
        <p className="note">
          {artifact.artifactFilename ?? 'JAR'} · {formatBytes(artifact.sizeBytes)} · sha256 {artifact.sha256.slice(0, 12)}… · downloaded{' '}
          {new Date(artifact.downloadedAt).toLocaleString()}
        </p>
      )}
      {jarError && <p className="status-error">{jarError}</p>}
      {notice && <p className="muted">{notice}</p>}
      {artifact && showAnalysis && <AnalysisPanel analysis={artifact.analysis} />}

      <h4>Properties</h4>
      {live && live.properties.length === 0 && <p className="muted">No properties on the deployment.</p>}
      {live && live.properties.length > 0 && (
        <dl className="drawer-ids">
          {live.properties.map((p) => (
            <div key={p.name} className="drawer-pair">
              <dt>{p.name}</dt>
              <dd className={p.protected ? 'muted' : 'mono-cell'}>{p.protected ? `•••• (${p.note ?? 'protected'})` : p.value}</dd>
            </div>
          ))}
        </dl>
      )}
      {live && live.more > 0 && <p className="note">{live.more} more not listed.</p>}
    </>
  )
}
