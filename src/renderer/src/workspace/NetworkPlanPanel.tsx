/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { useEffect, useState, type JSX } from 'react'
import { SPACE_ENVIRONMENT_LABELS, type NetworkPlanLookups, type NetworkPlanOptions, type SpaceEnvironments } from '../../../shared/networkTypes'
import type { PlanItem } from '../../../shared/workspaceTypes'
import HelpButton from '../help/HelpButton'

// Network Configurations Plan: which target business group each VPC's Private Space is created
// in. A default for the wave, and an override per VPC; with neither, the counterpart of the
// VPC's own business group is used. Saved with the wave; Re-plan after a change.

const MAPPED = ''

export default function NetworkPlanPanel({
  waveId,
  vpcs,
  tlsContexts,
  options,
  lookups,
  onSaved
}: {
  waveId: number
  vpcs: PlanItem[]
  tlsContexts: PlanItem[]
  options: NetworkPlanOptions
  lookups?: NetworkPlanLookups
  onSaved: () => void
}): JSX.Element {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const [saved, setSaved] = useState(options)
  useEffect(() => setSaved(options), [options])
  const [exported, setExported] = useState<string>()
  async function exportBlueprint(): Promise<void> {
    setBusy(true)
    setError(undefined)
    try {
      const r = await window.api.exportNetworkBlueprint({ waveId })
      setExported(r.saved ? r.path : undefined)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const [spaceName, setSpaceName] = useState('')
  const [transformed, setTransformed] = useState<string>()
  async function transformPoms(): Promise<void> {
    setBusy(true)
    setError(undefined)
    try {
      const r = await window.api.transformPomFiles({ spaceName: spaceName || undefined })
      setTransformed(r.saved ? `${r.changes} change(s) in ${r.poms} pom(s); report ${r.reportPath}` : undefined)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }
  // Certificate and key files per TLS context: chosen in native dialogs, kept in the main process only (names shown).
  const [tlsFiles, setTlsFiles] = useState<Record<string, { certFileName: string; keyFileName: string }>>({})
  useEffect(() => {
    void window.api.tlsFilesChosen({ waveId }).then(setTlsFiles).catch(() => undefined)
  }, [waveId])
  async function chooseTls(objectId: string): Promise<void> {
    setBusy(true)
    setError(undefined)
    try {
      await window.api.chooseTlsFiles({ waveId, objectId })
      setTlsFiles(await window.api.tlsFilesChosen({ waveId }))
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }
  async function clearTls(objectId: string): Promise<void> {
    await window.api.clearTlsFiles({ waveId, objectId }).catch((err) => setError((err as Error).message))
    setTlsFiles(await window.api.tlsFilesChosen({ waveId }))
  }
  const bgs = lookups?.targetBgs ?? []
  const nameOf = (id: string | undefined): string => bgs.find((b) => b.id === id)?.name ?? id ?? 'its mapped business group'

  async function save(objectKey: string, targetBgId: string): Promise<void> {
    setBusy(true)
    setError(undefined)
    try {
      await window.api.setNetworkPlanOptions({ waveId, objectKey, targetBgId: targetBgId || null })
      onSaved()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  async function saveEnvironments(value: string): Promise<void> {
    setBusy(true)
    setError(undefined)
    try {
      await window.api.setNetworkEnvironments({ waveId, environments: (value || null) as SpaceEnvironments | null })
      onSaved()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const choice = (value: string | undefined, onPick: (id: string) => void, blank: string): JSX.Element => (
    <select value={value ?? MAPPED} disabled={busy || !lookups} onChange={(e) => onPick(e.target.value)}>
      <option value={MAPPED}>{blank}</option>
      {bgs.map((b) => (
        <option key={b.id} value={b.id}>
          {b.name}
        </option>
      ))}
    </select>
  )

  return (
    <details className="card" open={!!error || !saved.defaultBgId || !saved.environments}>
      <summary>
        <strong>Private Space business group</strong>{' '}
        <span className="muted">— {saved.defaultBgId ? nameOf(saved.defaultBgId) : "each VPC's mapped business group"}</span>
      </summary>
      <p className="muted">
        A Private Space belongs to one business group, and its name and network can&apos;t be changed afterwards. Pick where
        each is created. <HelpButton page="network-configurations" section="plan-options" />
      </p>
      <p className="row">
        <label>
          Environments that can deploy to the spaces{' '}
          <select value={saved.environments ?? ''} disabled={busy} onChange={(e) => void saveEnvironments(e.target.value)}>
            <option value="" disabled>
              — choose (required) —
            </option>
            {(Object.keys(SPACE_ENVIRONMENT_LABELS) as SpaceEnvironments[]).map((k) => (
              <option key={k} value={k}>
                {SPACE_ENVIRONMENT_LABELS[k]}
              </option>
            ))}
          </select>
        </label>
        <span className="muted">Required. Applied to every Private Space created (all business groups); it replaces the space’s existing association. Re-plan after a change.</span>
      </p>
      {!lookups && <p className="muted">Reading the target&apos;s business groups…</p>}
      <p className="row">
        <label>
          Default for every VPC {choice(saved.defaultBgId, (id) => void save('', id), '— the VPC’s mapped business group —')}
        </label>
      </p>
      {vpcs.length > 0 && (
        <table className="inventory-table">
          <thead>
            <tr>
              <th scope="col">VPC</th>
              <th scope="col">Create the space in</th>
            </tr>
          </thead>
          <tbody>
            {vpcs.map((v) => (
              <tr key={v.sourceObjectId}>
                <td>{v.name ?? v.sourceObjectId}</td>
                <td>{choice(saved.spaces[v.sourceObjectId]?.targetBgId, (id) => void save(v.sourceObjectId, id), `— default (${nameOf(saved.defaultBgId)}) —`)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {tlsContexts.length > 0 && (
        <>
          <p className="muted">
            TLS contexts: the source never returns a certificate&apos;s private key, so choose the certificate and key file for
            each context to create it on the new Private Space. The files stay in memory for this session only. Without them the
            context becomes a follow-up.
          </p>
          <table className="inventory-table">
            <thead>
              <tr>
                <th scope="col">TLS context</th>
                <th scope="col">Certificate and key</th>
              </tr>
            </thead>
            <tbody>
              {tlsContexts.map((t) => {
                const f = tlsFiles[t.sourceObjectId]
                return (
                  <tr key={t.sourceObjectId}>
                    <td>{String(t.params.contextName ?? t.name ?? t.sourceObjectId)}</td>
                    <td>
                      {f ? `${f.certFileName} + ${f.keyFileName} ` : <span className="muted">none chosen </span>}
                      <button type="button" disabled={busy} onClick={() => void chooseTls(t.sourceObjectId)}>
                        {f ? 'Change…' : 'Choose files…'}
                      </button>{' '}
                      {f && (
                        <button type="button" disabled={busy} onClick={() => void clearTls(t.sourceObjectId)}>
                          Clear
                        </button>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </>
      )}
      <p className="row">
        <button type="button" disabled={busy} onClick={() => void exportBlueprint()}>
          Export network blueprint
        </button>
        <span className="muted">
          {exported ? `Saved ${exported} (and .json)` : 'CIDR plan, VPN / Transit Gateway, static IPs, ingress TLS and DNS cutover for the target'}
        </span>
      </p>
      <p className="row">
        <label>
          Private Space name for the apps <input value={spaceName} maxLength={100} onChange={(e) => setSpaceName(e.target.value)} />
        </label>
        <button type="button" disabled={busy} onClick={() => void transformPoms()}>
          Transform Maven poms…
        </button>
        <span className="muted">{transformed ?? 'cloudHubDeployment → cloudhub2Deployment; writes <pom>.cloudhub2.xml and a report, credentials masked'}</span>
      </p>
      {error && <p className="status-error">{error}</p>}
    </details>
  )
}
