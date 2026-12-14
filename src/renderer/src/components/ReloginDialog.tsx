/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { useEffect, useState, type JSX } from 'react'
import { ipcError } from '../ipcError'
import HelpButton from '../help/HelpButton'

// Execute paused because a side's session expired (BROWSER_LOGIN_PLAN.md §4.3).
// Signing in again to the same org lets the run retry the step it was on;
// Stop ends the run after that step. Main closes the pause (and this dialog,
// through App) once the sign-in works, the run stops, or 45 minutes pass.

type ReloginRequest = Parameters<Parameters<typeof window.api.onReloginRequired>[0]>[0]
type LoginResult = Awaited<ReturnType<typeof window.api.reauthenticate>>

interface Props {
  req: ReloginRequest
  // When the pause started, for the stop time shown.
  since: number
  username: string
  onSignedIn: (result: LoginResult) => void
}

// Main's wait (sessionPause.ts).
const RELOGIN_WAIT_MS = 45 * 60 * 1000

export default function ReloginDialog({ req, since, username: savedUsername, onSignedIn }: Props): JSX.Element {
  const browser = req.method === 'browser'
  const [username, setUsername] = useState(savedUsername)
  const [password, setPassword] = useState('')
  const [clientSecret, setClientSecret] = useState('')
  const [busy, setBusy] = useState(false)
  const [stopping, setStopping] = useState(false)
  const [signedIn, setSignedIn] = useState(false)
  const [error, setError] = useState<string>()

  // A sign-in still waiting in the browser when the pause ends is cancelled.
  useEffect(() => {
    return () => {
      if (browser) void window.api.cancelBrowserLogin({ label: req.label }).catch(() => undefined)
    }
  }, [browser, req.label])

  async function signIn(): Promise<void> {
    setBusy(true)
    setError(undefined)
    try {
      const result = await window.api.reauthenticate(
        browser ? { label: req.label } : { label: req.label, username, password, clientSecret: req.needsSecret ? clientSecret : undefined }
      )
      setPassword('')
      setClientSecret('')
      setSignedIn(true)
      onSignedIn(result)
    } catch (err) {
      setError(ipcError(err))
    } finally {
      setBusy(false)
    }
  }

  async function stop(): Promise<void> {
    setStopping(true)
    setError(undefined)
    try {
      await window.api.stopRun({ runId: req.runId })
    } catch (err) {
      setError(ipcError(err))
      setStopping(false)
    }
  }

  const ready = browser || (username.trim() && password && (!req.needsSecret || clientSecret.trim()))
  const stopsAt = new Date(since + RELOGIN_WAIT_MS).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="relogin-title">
      <div className="modal relogin">
        <h2 id="relogin-title">
          Sign in to the {req.label} org again
          <HelpButton page="execute" section="sign-in-again" />
        </h2>
        <div className="modal-body">
          <p>
            The {req.label} session has expired, so Execute run #{req.runId} is paused. Nothing has been lost: once you sign in again, the
            run retries the step it was on and carries on.
          </p>
          <p className="muted">
            Sign in as a user of org <span className="mono-cell">{req.orgId}</span>. If nobody signs in by {stopsAt}, the run stops; the
            rest can be run again from Plan.
          </p>
          {!browser && (
            <div>
              <label>
                Username
                <input value={username} autoComplete="username" onChange={(e) => setUsername(e.target.value)} disabled={busy || signedIn} />
              </label>
              <label>
                Password
                <input
                  type="password"
                  value={password}
                  autoComplete="current-password"
                  onChange={(e) => setPassword(e.target.value)}
                  disabled={busy || signedIn}
                />
              </label>
              {req.needsSecret && (
                <label>
                  Client secret
                  <input
                    type="password"
                    value={clientSecret}
                    autoComplete="off"
                    placeholder="not saved, entered each session"
                    onChange={(e) => setClientSecret(e.target.value)}
                    disabled={busy || signedIn}
                  />
                </label>
              )}
            </div>
          )}
          {browser && busy && !req.ssoPortal && (
            <p className="muted">Waiting for browser sign-in… finish signing in in the browser tab that opened.</p>
          )}
          {browser && busy && req.ssoPortal && (
            <p className="muted">
              In the portal tab, open the Anypoint app and sign in. Once Anypoint has opened, select <strong>Finish sign-in</strong>.
            </p>
          )}
          {signedIn && <p className="status-ok">Signed in — resuming the run…</p>}
          {stopping && <p className="muted">Stopping the run…</p>}
          {error && <p className="status-error">{error}</p>}
        </div>

        <div className="actions">
          <button type="button" disabled={stopping || signedIn} onClick={() => void stop()}>
            Stop run
          </button>
          {browser && busy && req.ssoPortal && (
            <>
              <button type="button" className="primary" onClick={() => void window.api.reopenBrowserLogin({ label: req.label })}>
                Finish sign-in
              </button>
              <button type="button" onClick={() => void window.api.reopenBrowserLogin({ label: req.label, page: 'portal' })}>
                Open portal again
              </button>
              <button type="button" onClick={() => void window.api.cancelBrowserLogin({ label: req.label })}>
                Cancel sign-in
              </button>
            </>
          )}
          {browser && busy && !req.ssoPortal && (
            <>
              <button type="button" onClick={() => void window.api.reopenBrowserLogin({ label: req.label })}>
                Open sign-in page again
              </button>
              <button type="button" onClick={() => void window.api.cancelBrowserLogin({ label: req.label })}>
                Cancel sign-in
              </button>
            </>
          )}
          {!(browser && busy) && (
            <button type="button" disabled={!ready || busy || stopping || signedIn} onClick={() => void signIn()}>
              {browser ? (req.ssoPortal ? 'Sign in from the SSO portal' : 'Sign in with browser') : busy ? 'Signing in…' : 'Sign in'}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
