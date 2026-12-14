/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { useEffect, useState, type JSX } from 'react'
import { USER_MATCH_STATUSES, type UserMatchCandidate } from '../../../shared/workspaceTypes'
import { invalidateCatalog, useCatalogQuery } from './useCatalogQuery'
import HelpButton from '../help/HelpButton'

// The details drawer's Target user panel (USER_ONBOARDING_PLAN.md P4): which target user a source user is. Matched
// on email + identity provider by the Users sync; when that can't settle it, the user chooses here.

interface Props {
  waveId: number
  sourceUserId: string
}

const NONE = '__none'
const providers = (names: string[]): string => (names.length ? names.join(', ') : 'Anypoint password')

function candidateLabel(c: UserMatchCandidate): string {
  return `${c.username}${c.name && c.name !== c.username ? ` (${c.name})` : ''} · ${providers(c.identityProviders)}`
}

export default function UserMatchPanel({ waveId, sourceUserId }: Props): JSX.Element | null {
  const q = useCatalogQuery(`userMatch:${waveId}:${sourceUserId}`, () => window.api.userMatch({ waveId, sourceUserId }))
  const v = q.data
  const match = v?.match ?? null
  const [choice, setChoice] = useState<string>()
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string>()

  const current = match?.byHand ? (match.byHand.none ? NONE : match.target?.id) : undefined
  useEffect(() => setChoice(current), [current])

  if (!v || !match) return q.error ? <p className="status-error">{q.error}</p> : null

  const unsettled = (USER_MATCH_STATUSES as readonly string[]).includes(v.reconcileStatus ?? '')
  // Not linked: "None of these" is the way to invite anyway, even with no target user to choose.
  const canChoose = (match.candidates.length > 0 && (unsettled || match.byHand !== null)) || v.reconcileStatus === 'idp_not_linked' || !!match.byHand?.none

  async function save(targetUserId: string | null): Promise<void> {
    setSaving(true)
    setError(undefined)
    try {
      await window.api.setUserTarget({ waveId, sourceUserId, targetUserId })
      invalidateCatalog()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="drawer-ack">
      <h4>
        Target user
        <HelpButton page="access-management" section="discover-user-match" />
      </h4>
      <p className="note">Signs in to the source with {providers(match.sourceProviders)}.</p>
      {match.target && (
        <p>
          {match.byHand ? 'Chosen' : 'Matched'}: <strong>{candidateLabel(match.target)}</strong>
        </p>
      )}
      {match.byHand && (
        <p className="note">
          {match.byHand.none ? 'None of these: Execute invites a new user. ' : ''}
          Chosen by {match.byHand.by} on {new Date(match.byHand.at).toLocaleString()}.
        </p>
      )}
      {unsettled && v.detail && <p className="status-warn">{v.detail}</p>}
      {match.target && match.access && (
        <>
          <p className="note">
            Teams, role groups and direct roles the target user hasn&apos;t got are listed under Confirmation fields. Execute
            adds them.
            <HelpButton page="access-management" section="discover-user-access" />
          </p>
          {match.access.fromIdentityProvider.length > 0 && (
            <p className="note">
              From an SSO group mapping, so the identity provider gives it (not counted): {match.access.fromIdentityProvider.join(', ')}.
            </p>
          )}
          {match.access.onlyInTarget.length > 0 && <p className="note">Only in the target (not counted): {match.access.onlyInTarget.join(', ')}.</p>}
        </>
      )}

      {canChoose && (
        <>
          <ul className="user-match-list">
            {match.candidates.map((c) => {
              const takenBy = v.takenBy[c.id]
              return (
                <li key={c.id}>
                  <label>
                    <input
                      type="radio"
                      name={`user-match-${sourceUserId}`}
                      disabled={saving || !!takenBy}
                      checked={choice === c.id}
                      onChange={() => setChoice(c.id)}
                    />{' '}
                    {candidateLabel(c)}
                    {takenBy && <span className="note"> · chosen for source user {takenBy}</span>}
                  </label>
                </li>
              )
            })}
            <li>
              <label>
                <input
                  type="radio"
                  name={`user-match-${sourceUserId}`}
                  disabled={saving}
                  checked={choice === NONE}
                  onChange={() => setChoice(NONE)}
                />{' '}
                None of these: invite a new user
              </label>
            </li>
          </ul>
          <div className="row">
            <button type="button" disabled={saving || !choice || choice === current} onClick={() => void save(choice === NONE ? null : choice!)}>
              {saving ? 'Saving and syncing Users…' : 'Save and sync Users'}
            </button>
            {match.byHand && (
              <button type="button" disabled={saving} onClick={() => void save('clear')}>
                Clear my choice
              </button>
            )}
          </div>
        </>
      )}
      {error && <p className="status-error">{error}</p>}
    </div>
  )
}
