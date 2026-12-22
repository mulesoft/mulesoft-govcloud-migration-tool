/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { useState, type JSX } from 'react'
import type { PlanItem } from '../../../shared/workspaceTypes'
import type { ApimGateway, ApimInstanceGatewayOptions, ApimOmniGateway, ApimOmniGatewayEnv, ApimPlanOptions } from '../../../shared/apimTypes'

// API Manager Plan options (OMNI_GATEWAY_APIM_PLAN.md A1–A3): the gateway an
// API proxy gets in the target, for the wave and per instance step. An Omni
// Gateway API is linked to the gateway picked for its target environment, not
// deployed; none picked = config only. An instance whose Mule app is the API
// (not a proxy) stays on Mule Gateway.

const GATEWAY_LABELS: Record<ApimGateway, string> = { mule: 'Mule Gateway', omni: 'Omni Gateway' }

const gatewayText = (g: ApimOmniGateway): string =>
  [g.name, g.status?.toLowerCase(), g.version, g.deploymentTarget].filter(Boolean).join(' · ')

export function ApimGatewayDefaultsPanel({
  waveId,
  options,
  onSaved
}: {
  waveId: number
  options: ApimPlanOptions
  onSaved: () => void
}): JSX.Element {
  const [error, setError] = useState<string>()
  async function save(gateway: ApimGateway): Promise<void> {
    setError(undefined)
    try {
      await window.api.setApimPlanOptions({ waveId, objectKey: '', options: { gateway } })
      onSaved()
    } catch (err) {
      setError((err as Error).message)
    }
  }
  return (
    <div className="card">
      <label className="row">
        Gateway for API proxies
        <select value={options.gateway} onChange={(e) => void save(e.target.value as ApimGateway)}>
          <option value="mule">{GATEWAY_LABELS.mule}</option>
          <option value="omni">{GATEWAY_LABELS.omni}</option>
        </select>
      </label>
      <p className="note">
        Only API proxies can move to Omni Gateway. An API whose Mule app is the API stays on Mule Gateway. With Omni
        Gateway the API instance is linked to the gateway you pick for its environment below, but not deployed: you
        deploy it from API Manager when the gateway is ready. Open an API instance step to choose for that API only or
        to change its base path. Re-plan after a change.
      </p>
      {error && <p className="status-error">{error}</p>}
    </div>
  )
}

// The Omni Gateway per target environment of the wave's Omni Gateway APIs (read live).
export function ApimOmniGatewaysPanel({
  waveId,
  envs,
  options,
  onSaved
}: {
  waveId: number
  envs: ApimOmniGatewayEnv[]
  options: ApimPlanOptions
  onSaved: () => void
}): JSX.Element | null {
  const [error, setError] = useState<string>()
  if (!envs.length) return null
  async function save(env: ApimOmniGatewayEnv, id: string): Promise<void> {
    setError(undefined)
    const g = env.gateways.find((x) => x.id === id)
    try {
      await window.api.setApimPlanOptions({ waveId, objectKey: `gw:${env.key}`, options: g ? { id: g.id, name: g.name } : null })
      onSaved()
    } catch (err) {
      setError((err as Error).message)
    }
  }
  return (
    <div className="card">
      <h4>Omni Gateway per environment</h4>
      {envs.map((env) => {
        const picked = options.omniGateways[env.key]
        const gone = picked && !env.error && !env.gateways.some((g) => g.id === picked.id)
        return (
          <div key={env.key}>
            <label className="row">
              {env.orgName} · {env.envName}
              <select value={picked?.id ?? ''} disabled={!!env.error} onChange={(e) => void save(env, e.target.value)}>
                <option value="">None — config only</option>
                {gone && <option value={picked.id}>{picked.name} (no longer in the target)</option>}
                {env.gateways.map((g) => (
                  <option key={g.id} value={g.id}>
                    {gatewayText(g)}
                  </option>
                ))}
              </select>
            </label>
            {env.error && <p className="status-error">Couldn&apos;t read the Omni Gateways: {env.error}</p>}
            {!env.error && !env.gateways.length && <p className="muted">No Omni Gateway in this environment yet: the APIs are copied config only.</p>}
          </div>
        )
      })}
      <p className="note">
        The APIs going to an environment are linked to its gateway, on port 8081 at their base path, and left undeployed.
        A base path another API already uses on that gateway blocks the step. Re-plan after a change.
      </p>
      {error && <p className="status-error">{error}</p>}
    </div>
  )
}

export function ApimInstanceGatewayPanel({
  waveId,
  item,
  options,
  onSaved
}: {
  waveId: number
  item: PlanItem
  options: ApimPlanOptions
  onSaved: () => void
}): JSX.Element {
  const saved = options.instances[item.sourceObjectId] ?? {}
  const [gateway, setGateway] = useState<ApimGateway | ''>(saved.gateway ?? '')
  const [basePath, setBasePath] = useState(saved.basePath ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()

  if (item.params.proxy !== true) {
    return (
      <>
        <h4>Gateway</h4>
        <p className="muted">Stays on Mule Gateway: the Mule app is the API, not a proxy.</p>
      </>
    )
  }

  const effective = gateway || options.gateway
  async function save(): Promise<void> {
    setBusy(true)
    setError(undefined)
    try {
      const next: ApimInstanceGatewayOptions = { ...(gateway && { gateway }), ...(basePath.trim() && { basePath: basePath.trim() }) }
      await window.api.setApimPlanOptions({ waveId, objectKey: item.sourceObjectId, options: Object.keys(next).length ? next : null })
      onSaved()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <h4>Gateway</h4>
      <p className="muted">Saved with the wave; Re-plan after a change.</p>
      <div className="deploy-grid">
        <div className="deploy-col">
          <label>
            Gateway for this proxy
            <select value={gateway} onChange={(e) => setGateway(e.target.value as ApimGateway | '')}>
              <option value="">Wave default ({GATEWAY_LABELS[options.gateway]})</option>
              <option value="mule">{GATEWAY_LABELS.mule}</option>
              <option value="omni">{GATEWAY_LABELS.omni}</option>
            </select>
          </label>
        </div>
        {effective === 'omni' && (
          <div className="deploy-col">
            <label>
              Base path on Omni Gateway
              <input
                value={basePath}
                placeholder={String(item.params.basePath ?? '')}
                spellCheck={false}
                onChange={(e) => setBasePath(e.target.value)}
              />
            </label>
          </div>
        )}
      </div>
      {effective === 'omni' && (
        <p className="note">
          Empty uses the path of the source proxy, else the API&apos;s asset id. The proxy listens on port 8081 and sends
          requests to the source API&apos;s implementation URL.{' '}
          {typeof item.params.omniGateway === 'string' && item.params.omniGateway
            ? `Linked to Omni Gateway ${item.params.omniGateway}, not deployed.`
            : 'No Omni Gateway picked for its environment: config only.'}
        </p>
      )}
      <p className="row deploy-actions">
        <button type="button" className="primary" disabled={busy} onClick={() => void save()}>
          {busy ? 'Saving…' : 'Save gateway'}
        </button>
        {error && <span className="status-error">{error}</span>}
      </p>
    </>
  )
}
