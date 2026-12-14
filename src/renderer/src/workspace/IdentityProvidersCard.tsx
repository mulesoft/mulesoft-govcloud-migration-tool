/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { useState, type JSX } from 'react'
import type { IdentityProviderLinkRow } from '../../../shared/workspaceTypes'
import { invalidateCatalog, useCatalogQuery } from './useCatalogQuery'
import { ageText } from './workspaceView'
import HelpButton from '../help/HelpButton'

// Discover → Access Management: which target identity provider each source provider is linked to
// (USER_ONBOARDING_PLAN.md P3). Same name links itself; the user can change any link. Nothing in the target changes.

const NOT_IN_TARGET = '__not_in_target'

interface Props {
  waveId: number
}

export default function IdentityProvidersCard({ waveId }: Props): JSX.Element {
  const q = useCatalogQuery(`idp-links:${waveId}`, () => window.api.identityProviderLinks({ waveId }))
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState<string>()
  // Set when the user opens or closes the card; until then it's open only while a provider isn't linked.
  const [manualOpen, setManualOpen] = useState<boolean>()
  const rows = q.data?.rows ?? []
  const targets = q.data?.targetProviders ?? []
  const unlinked = rows.filter((r) => !r.target).length
  const now = Date.now()
  const open = manualOpen ?? unlinked > 0

  async function save(sourceProviderId: string, targetProviderId: string | null): Promise<void> {
    setBusy(true)
    setActionError(undefined)
    try {
      await window.api.setIdentityProviderLink({ waveId, sourceProviderId, targetProviderId })
      invalidateCatalog()
    } catch (err) {
      setActionError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  function linked(r: IdentityProviderLinkRow): JSX.Element {
    if (r.linkedBy === 'same_name') return <span>Same name</span>
    if (r.linkedBy === 'none') return <span className="muted">Not linked</span>
    return (
      <span title={r.linkedAt ? new Date(r.linkedAt).toLocaleString() : undefined}>
        By you
        <div className="note">
          {[r.linkedByUser, r.linkedAt && ageText(r.linkedAt, now)].filter(Boolean).join(' · ')}
        </div>
        <button type="button" className="link" disabled={busy} onClick={() => void save(r.source.id, 'auto')}>
          Use same name
        </button>
      </span>
    )
  }

  return (
    <details
      className="card asset-section"
      open={open}
      onToggle={(e) => {
        if (e.currentTarget.open !== open) setManualOpen(e.currentTarget.open)
      }}
    >
      <summary>
        <span className="asset-section-title">
          Identity providers <span className="muted">({rows.length})</span>
        </span>
        <span className="asset-section-counts">
          {unlinked > 0 && <span className="pill pill-differs">{unlinked} not linked</span>}
        </span>
      </summary>

      <p className="muted">
        The target identity provider each source provider becomes. Providers with the same name (case and spaces
        ignored) are linked for you; change any link here. A link changes nothing in the target.{' '}
        <HelpButton page="access-management" section="discover-identity-providers" />
      </p>
      {(q.error || actionError) && <p className="status-error">{q.error ?? actionError}</p>}

      {q.data && !q.data.syncedAt ? (
        <p className="muted">Not read yet. Run a sync to read both orgs&apos; identity providers.</p>
      ) : rows.length === 0 ? (
        <p className="muted">{q.loading ? 'Loading…' : 'The source has no identity providers.'}</p>
      ) : (
        <div className="table-scroll">
          <table className="inventory-table">
            <thead>
              <tr>
                <th scope="col">Source identity provider</th>
                <th scope="col">Users</th>
                <th scope="col">Target identity provider</th>
                <th scope="col">Linked</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.source.id}>
                  <td>
                    {r.source.name}
                    {r.source.type && <div className="note">{r.source.type}</div>}
                  </td>
                  <td>{r.users}</td>
                  <td>
                    <select
                      aria-label={`Target identity provider for ${r.source.name}`}
                      disabled={busy}
                      value={r.target?.id ?? (r.linkedBy === 'user' && !r.targetGone ? NOT_IN_TARGET : '')}
                      onChange={(e) => void save(r.source.id, e.target.value === NOT_IN_TARGET ? null : e.target.value)}
                    >
                      {!r.target && !(r.linkedBy === 'user' && !r.targetGone) && (
                        <option value="" disabled>
                          Choose a target provider…
                        </option>
                      )}
                      {targets.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name}
                          {t.type ? ` (${t.type})` : ''}
                        </option>
                      ))}
                      <option value={NOT_IN_TARGET}>Not in target</option>
                    </select>
                    {r.targetGone && <div className="status-error">The provider picked isn&apos;t in the target any more. Choose another.</div>}
                  </td>
                  <td>{linked(r)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </details>
  )
}
