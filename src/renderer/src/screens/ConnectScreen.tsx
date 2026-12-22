/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { useEffect, useState, type JSX } from 'react'
import { OrgConnection } from '../types'
import { ipcError } from '../ipcError'
import HelpButton from '../help/HelpButton'
import { useHelpPage } from '../help/HelpContext'
import { CONTROL_PLANE_HOSTS, DEFAULT_CONTROL_PLANE, checkSsoPortalUrl } from '../../../shared/loginHosts'
import { checkLoopbackPorts, redirectUriFor } from '../../../shared/loginPorts'
import { IDLE_SIGN_OUT_CHOICES, idleLabel, isIdleSignOutMinutes, type IdleSignOutMinutes } from '../../../shared/idleSignOut'

interface Props {
  source: OrgConnection
  target: OrgConnection
  onChange: (label: 'source' | 'target', patch: Partial<OrgConnection>) => void
  onContinue: () => void
  // Sign-out after no activity (shared/idleSignOut.ts), for both orgs.
  idleMinutes: IdleSignOutMinutes
  onIdleMinutes: (minutes: IdleSignOutMinutes) => void
  // Why the cards are signed out, e.g. after no activity.
  notice?: string
}

type LoginResult = Awaited<ReturnType<typeof window.api.browserLogin>>

// The drop-down's "type your own control plane" choice.
const OTHER_PLANE = 'other'

// Main waits this long for the browser sign-in (browserLogin.ts).
const SIGN_IN_WAIT_MS = 10 * 60 * 1000

function timeLeft(startedAt: number, now: number): string {
  const s = Math.max(0, Math.ceil((startedAt + SIGN_IN_WAIT_MS - now) / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

function OrgConnectionForm({
  conn,
  title,
  hint,
  otherWaiting,
  onWaiting,
  onChange
}: {
  conn: OrgConnection
  title: string
  hint: string
  // The other side's browser sign-in is waiting: the ports are shared, so this one can't start.
  otherWaiting: boolean
  onWaiting: (waiting: boolean) => void
  onChange: (patch: Partial<OrgConnection>) => void
}): JSX.Element {
  const [waitingSince, setWaitingSince] = useState<number | null>(null)
  const [now, setNow] = useState(Date.now())
  const [signingOut, setSigningOut] = useState(false)

  useEffect(() => {
    if (waitingSince === null) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [waitingSince])

  function signedIn(result: LoginResult): Partial<OrgConnection> {
    return {
      connected: true,
      orgName: result.orgName,
      orgId: result.orgId,
      userFullName: result.userFullName,
      username: result.username,
      silentRefresh: result.silentRefresh,
      error: undefined
    }
  }

  async function handleBrowserLogin(): Promise<void> {
    setWaitingSince(Date.now())
    setNow(Date.now())
    onWaiting(true)
    onChange({ error: undefined })
    try {
      const result = await window.api.browserLogin({
        label: conn.label,
        baseUrl: conn.baseUrl,
        clientId: conn.clientId,
        clientSecret: conn.clientSecret,
        ssoPortalUrl: conn.ssoPortalUrl?.trim() || undefined,
        loopbackPorts: 'ports' in ports ? ports.ports : undefined
      })
      // Main keeps the secret for this session; the screen doesn't need it any more.
      onChange({ ...signedIn(result), clientSecret: '' })
    } catch (err) {
      onChange({ connected: false, error: ipcError(err) })
    } finally {
      setWaitingSince(null)
      onWaiting(false)
    }
  }

  async function handleSignOut(): Promise<void> {
    setSigningOut(true)
    try {
      await window.api.logout({ label: conn.label })
      onChange({
        connected: false,
        orgName: undefined,
        orgId: undefined,
        userFullName: undefined,
        silentRefresh: undefined,
        error: undefined
      })
    } catch (err) {
      onChange({ error: ipcError(err) })
    } finally {
      setSigningOut(false)
    }
  }

  const knownPlane = CONTROL_PLANE_HOSTS.map((h) => `https://${h}`).find((u) => u === conn.baseUrl.trim().replace(/\/+$/, ''))
  const waiting = waitingSince !== null
  const portal = Boolean(conn.ssoPortalUrl?.trim())
  const portalInvalid = portal && !checkSsoPortalUrl(conn.ssoPortalUrl ?? '')
  const ports = checkLoopbackPorts(conn.callbackPorts)
  const portsInvalid = 'error' in ports

  if (conn.connected) {
    return (
      <div className="card">
        <h3>{title}</h3>
        <p className="muted">{hint}</p>
        <p className="status-ok">
          ✓ {conn.userFullName}
          {conn.username && conn.username !== conn.userFullName ? ` (${conn.username})` : ''} — {conn.orgName}
        </p>
        <p className="muted">
          Org ID {conn.orgId} ·{' '}
          {portal ? 'browser sign-in from the SSO portal' : 'browser sign-in'}
        </p>
        {conn.silentRefresh === false && (
          <p className="status-warn">
            No silent refresh — this Connected App has no Refresh Token grant type, so you&apos;ll be asked to sign in
            again every hour.
          </p>
        )}
        <div className="row">
          <button type="button" onClick={handleSignOut} disabled={signingOut}>
            {signingOut ? 'Signing out…' : 'Sign out'}
          </button>
          {conn.error && <span className="status-error">{conn.error}</span>}
        </div>
      </div>
    )
  }

  return (
    <div className="card">
      <h3>{title}</h3>
      <p className="muted">{hint}</p>

      {/* htmlFor: the label also holds a ⓘ button, which would otherwise be its control. */}
      <label htmlFor={`${conn.label}-control-plane`}>
        Anypoint control plane
        <HelpButton page="connect" section="methods" />
        {/* A real drop-down: a datalist only lists options matching the text already in the field. */}
        <select
          id={`${conn.label}-control-plane`}
          value={knownPlane ?? OTHER_PLANE}
          disabled={waiting}
          onChange={(e) => onChange({ baseUrl: e.target.value === OTHER_PLANE ? '' : e.target.value })}
        >
          {CONTROL_PLANE_HOSTS.map((h) => (
            <option key={h} value={`https://${h}`}>
              {`https://${h}`}
            </option>
          ))}
          <option value={OTHER_PLANE}>Other…</option>
        </select>
        {!knownPlane && (
          <input
            type="text"
            aria-label="Anypoint control plane URL"
            placeholder={DEFAULT_CONTROL_PLANE}
            value={conn.baseUrl}
            disabled={waiting}
            onChange={(e) => onChange({ baseUrl: e.target.value })}
          />
        )}
      </label>

      <label htmlFor={`${conn.label}-client-id`}>
        Connected App client ID
        <HelpButton page="connect" section="connected-apps" />
        <input
          id={`${conn.label}-client-id`}
          type="text"
          placeholder="client ID"
          value={conn.clientId}
          disabled={waiting}
          onChange={(e) => onChange({ clientId: e.target.value })}
        />
      </label>

      <label>
        Connected App client secret
        <input
          type="password"
          placeholder="client secret — not saved, entered each session"
          autoComplete="off"
          value={conn.clientSecret}
          disabled={waiting}
          onChange={(e) => onChange({ clientSecret: e.target.value })}
        />
      </label>

      <label htmlFor={`${conn.label}-sso-portal`}>
        SSO portal link (optional)
        <HelpButton page="connect" section="methods" />
        <input
          id={`${conn.label}-sso-portal`}
          type="text"
          placeholder="only if your org signs in from a portal tile, e.g. https://yourorg.okta.com/home/…"
          value={conn.ssoPortalUrl ?? ''}
          disabled={waiting}
          onChange={(e) => onChange({ ssoPortalUrl: e.target.value })}
        />
      </label>
      {portalInvalid && <p className="status-error">The SSO portal link must be an https:// link.</p>}

      <label htmlFor={`${conn.label}-callback-ports`}>
        Callback ports (optional)
        <input
          id={`${conn.label}-callback-ports`}
          type="text"
          placeholder="53682, 53683"
          value={conn.callbackPorts ?? ''}
          disabled={waiting}
          onChange={(e) => onChange({ callbackPorts: e.target.value })}
        />
      </label>
      {'error' in ports ? (
        <p className="status-error">{ports.error}</p>
      ) : (
        <div className="muted">
          Register these on the Connected App&apos;s redirect URIs:
          <ul>
            {ports.ports.map((p) => (
              <li key={p}>
                <code>{redirectUriFor(p)}</code>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="row">
        {waiting && portal ? (
          <>
            <span className="muted">Waiting for the SSO portal… ({timeLeft(waitingSince, now)} left)</span>
            <button type="button" className="primary" onClick={() => void window.api.reopenBrowserLogin({ label: conn.label })}>
              Finish sign-in
            </button>
            <button type="button" onClick={() => void window.api.reopenBrowserLogin({ label: conn.label, page: 'portal' })}>
              Open portal again
            </button>
            <button type="button" onClick={() => void window.api.cancelBrowserLogin({ label: conn.label })}>
              Cancel
            </button>
          </>
        ) : waiting ? (
          <>
            <span className="muted">Waiting for browser sign-in… ({timeLeft(waitingSince, now)} left)</span>
            <button type="button" onClick={() => void window.api.reopenBrowserLogin({ label: conn.label })}>
              Open sign-in page again
            </button>
            <button type="button" onClick={() => void window.api.cancelBrowserLogin({ label: conn.label })}>
              Cancel
            </button>
          </>
        ) : (
          <button
            onClick={handleBrowserLogin}
            disabled={otherWaiting || portalInvalid || portsInvalid}
            title={otherWaiting ? 'Finish or cancel the other sign-in first' : undefined}
          >
            {portal ? 'Sign in from the SSO portal' : 'Sign in with browser'}
          </button>
        )}
      </div>
      {otherWaiting && !waiting && <p className="muted">Finish or cancel the other sign-in first.</p>}
      {waiting && portal && (
        <p className="muted">
          In the portal tab, open the Anypoint app and sign in as a user of this org. Once Anypoint has opened, select{' '}
          <strong>Finish sign-in</strong>: it uses that browser session. If the browser is still signed in to another
          Anypoint org, sign out of Anypoint there first.
        </p>
      )}
      {waiting && !portal && (
        <p className="muted">
          Sign in on the Anypoint page in your browser, with SSO or MFA if your org uses them. Sign in as a user of
          this org — the page asks even if the browser is signed in already.
        </p>
      )}
      {conn.error && <p className="status-error">{conn.error}</p>}
    </div>
  )
}

export default function ConnectScreen({ source, target, onChange, onContinue, idleMinutes, onIdleMinutes, notice }: Props): JSX.Element {
  const bothConnected = source.connected && target.connected
  // Compared by ID: two orgs can have the same name.
  const sameOrg = bothConnected && !!source.orgId && source.orgId === target.orgId
  const [waitingSide, setWaitingSide] = useState<'source' | 'target' | null>(null)
  useHelpPage('connect')

  // The control plane and client ID each side used last time; never a secret.
  useEffect(() => {
    void window.api.getLoginSettings().then((saved) => {
      for (const conn of [source, target]) {
        const s = saved[conn.label]
        if (s && !conn.connected && !conn.clientId) {
          onChange(conn.label, { baseUrl: s.baseUrl, clientId: s.clientId, ssoPortalUrl: s.ssoPortalUrl, callbackPorts: s.loopbackPorts?.join(', ') })
        }
      }
    })
    // Once, when the screen opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // The database was opened (and its tables created or upgraded) at launch;
  // this only says if that failed (SQLITE_MIGRATION_PLAN.md §8.2.1).
  const [dbFailed, setDbFailed] = useState(false)
  useEffect(() => {
    void window.api.getDbStatus().then((s) => setDbFailed(!s.ok))
  }, [])

  return (
    <div className="screen">
      <div className="screen-title">
        <h2>Connect source and target orgs</h2>
        <HelpButton page="connect" />
      </div>
      <p className="muted">
        You sign in on the Anypoint page in your browser, so no password is entered
        in this tool. Credentials and tokens go only to the source and target Anypoint Platform
        directly from this machine. The client secret and tokens are held in memory for this session
        only and never written to disk.
      </p>

      {notice && <p className="status-error">{notice}</p>}

      {dbFailed && (
        <p className="muted status-error">
          The local database couldn&apos;t be opened, so waves, plans and logs can&apos;t be saved this session. The
          app log has the file path and the reason.
        </p>
      )}

      <div className="two-col">
        <OrgConnectionForm
          conn={source}
          title="Source — MS Gov Cloud"
          hint="CloudHub 1.0 or Hybrid (HSA), FedRAMP Moderate"
          otherWaiting={waitingSide === 'target'}
          onWaiting={(w) => setWaitingSide(w ? 'source' : null)}
          onChange={(patch) => onChange('source', patch)}
        />
        <OrgConnectionForm
          conn={target}
          title="Target — GovCloud Plus"
          hint="CloudHub 2.0, Runtime Fabric, or HSA — FedRAMP High / IL5"
          otherWaiting={waitingSide === 'source'}
          onWaiting={(w) => setWaitingSide(w ? 'target' : null)}
          onChange={(patch) => onChange('target', patch)}
        />
      </div>

      {sameOrg && (
        <p className="status-error">
          Source and target are the same org ({source.orgId}). Sign out of one side and sign in to the other org
          as a user of that org.
        </p>
      )}

      <label htmlFor="idle-sign-out" className="idle-sign-out">
        Sign out after no activity for
        <HelpButton page="connect" section="idle-sign-out" />
        <select
          id="idle-sign-out"
          value={idleMinutes}
          onChange={(e) => {
            const m = Number(e.target.value)
            if (isIdleSignOutMinutes(m)) onIdleMinutes(m)
          }}
        >
          {IDLE_SIGN_OUT_CHOICES.map((m) => (
            <option key={m} value={m}>
              {idleLabel(m)}
            </option>
          ))}
        </select>
      </label>
      <p className="muted">
        Both orgs are signed out, with a warning 5 minutes before. Never while Execute is running: the time starts again
        when the run ends.
      </p>

      <div className="actions">
        <button className="primary" disabled={!bothConnected || sameOrg} onClick={onContinue}>
          Continue to Discover
        </button>
      </div>
    </div>
  )
}
