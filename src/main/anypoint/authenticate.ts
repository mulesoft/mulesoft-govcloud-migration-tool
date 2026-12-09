/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { ALLOWED_ANYPOINT_HOSTS } from './allowedHosts'
import { logError, logInfo } from '../logging/logger'
import { registerSecret } from '../logging/redact'
import { loginStarted, loginSucceeded } from '../logging/runLog'
import { fetchWithRetry } from './rateLimit'

export interface LoginArgs {
  label: 'source' | 'target'
  baseUrl: string
  clientId: string
  clientSecret: string
  username: string
  password: string
}

export interface LoginResult {
  ok: true
  orgName: string
  orgId: string
  userFullName: string
  username: string
  // False when no refresh token was issued: sign-in is needed again when the token expires.
  silentRefresh: boolean
}

// What the rest of main may read about a signed-in org. Tokens are left out
// on purpose: API calls get them through accessTokenFor(), so a refreshed
// token is used everywhere (BROWSER_LOGIN_PLAN.md §4.2).
export interface SessionInfo {
  baseUrl: string
  orgId: string
  userId: string
  // Recorded as the actor on waves, selections, plans and runs.
  username: string
}

export type AuthMethod = 'password' | 'browser'

interface Session extends SessionInfo {
  authMethod: AuthMethod
  clientId: string
  // Only kept when a refresh or a browser re-login needs it. Memory only, never stored.
  clientSecret?: string
  // The SSO portal a browser sign-in started from, for signing in again.
  ssoPortalUrl?: string
  accessToken: string
  // Epoch ms; undefined when the token response had no expires_in.
  expiresAt?: number
  // The current token's expires_in, in ms; sizes the refresh margin.
  lifetimeMs?: number
  refreshToken?: string
}

// Access tokens live only in the main process, keyed by label — the
// renderer never sees them. Later phases (Discover/Plan/Execute) look
// tokens up here when calling the rest of the Anypoint Platform API.
const sessions = new Map<'source' | 'target', Session>()

export function getSession(label: 'source' | 'target'): SessionInfo | undefined {
  const s = sessions.get(label)
  return s && { baseUrl: s.baseUrl, orgId: s.orgId, userId: s.userId, username: s.username }
}

// Get a new token when the current one expires in under this, so a long step
// (a deploy, an upload) doesn't start with a token that lapses mid-flight.
// Capped at half the token's lifetime, so a short-lived token isn't refreshed
// on every call.
const REFRESH_MARGIN_MS = 10 * 60 * 1000
// After a refresh that failed for a reason other than a rejected refresh token
// (network, 5xx), the background check tries again this soon.
const REFRESH_RETRY_MS = 60 * 1000

function refreshMarginOf(session: Session): number {
  return session.lifetimeMs ? Math.min(REFRESH_MARGIN_MS, session.lifetimeMs / 2) : REFRESH_MARGIN_MS
}

function dueForRefresh(session: Session): boolean {
  return Boolean(session.refreshToken) && session.expiresAt !== undefined && session.expiresAt - Date.now() < refreshMarginOf(session)
}

// One refresh per org at a time; concurrent callers share it.
const refreshing = new Map<'source' | 'target', Promise<boolean>>()

// The background expiry check per org: fires when the token enters the refresh
// margin, so it is renewed even while no call is made (a run paused, the app idle).
const refreshTimers = new Map<'source' | 'target', ReturnType<typeof setTimeout>>()

function clearRefreshTimer(label: 'source' | 'target'): void {
  clearTimeout(refreshTimers.get(label))
  refreshTimers.delete(label)
}

function scheduleRefresh(label: 'source' | 'target', session: Session, delayMs?: number): void {
  clearRefreshTimer(label)
  if (!session.refreshToken || session.expiresAt === undefined) return
  const wait = delayMs ?? Math.max(0, session.expiresAt - refreshMarginOf(session) - Date.now())
  const timer = setTimeout(() => {
    refreshTimers.delete(label)
    if (sessions.get(label) !== session) return
    void refreshSession(label, session).then((ok) => {
      // Rejected refresh token: nothing left to retry with; the next call or step pauses for sign-in.
      if (!ok && sessions.get(label) === session && session.refreshToken) scheduleRefresh(label, session, REFRESH_RETRY_MS)
    })
  }, wait)
  // Don't keep the process alive just for this.
  timer.unref?.()
  refreshTimers.set(label, timer)
}

// The access token for the next call, refreshed first when it expires in
// under the refresh margin and a refresh token is held. Without one the
// current token is returned until it lapses; after that the call fails here,
// and a running Execute pauses for a new sign-in (BROWSER_LOGIN_PLAN.md §4.3).
export async function accessTokenFor(label: 'source' | 'target'): Promise<string> {
  const session = sessions.get(label)
  if (!session) throw new Error(`${label}: not logged in — connect this org before fetching or replicating inventory`)
  if (sessionExpired(label)) throw new Error(`${label}: the session has expired — sign in again to continue`)
  if (dueForRefresh(session)) await refreshSession(label, session)
  return sessions.get(label)?.accessToken ?? session.accessToken
}

// After a 401 sent with `usedToken`: true if the call is worth retrying once,
// because another call has already refreshed the token, or this refresh worked.
export async function refreshAfterUnauthorized(label: 'source' | 'target', usedToken: string): Promise<boolean> {
  const session = sessions.get(label)
  if (!session) return false
  if (session.accessToken !== usedToken) return true
  if (!session.refreshToken) return false
  return refreshSession(label, session)
}

// True when the token has lapsed and can't be refreshed: the user has to sign in again.
export function sessionExpired(label: 'source' | 'target'): boolean {
  const session = sessions.get(label)
  if (!session) return false
  return !session.refreshToken && session.expiresAt !== undefined && Date.now() >= session.expiresAt
}

// Dev only (DEV_SESSION_TTL_SECONDS, set from index.ts): new sessions lapse
// this soon and get no refresh, to try the re-login pause by hand.
let devSessionTtlMs: number | undefined
export function setDevSessionTtl(seconds: number): void {
  devSessionTtlMs = seconds * 1000
}

function refreshSession(label: 'source' | 'target', session: Session): Promise<boolean> {
  const pending = refreshing.get(label)
  if (pending) return pending
  const run = doRefresh(label, session).finally(() => refreshing.delete(label))
  refreshing.set(label, run)
  return run
}

async function doRefresh(label: 'source' | 'target', session: Session): Promise<boolean> {
  logInfo('Refreshing the access token — POST /accounts/api/v2/oauth2/token', label)
  let res: Response
  try {
    res = await tokenRequest(label, session.baseUrl, {
      grant_type: 'refresh_token',
      refresh_token: session.refreshToken ?? '',
      client_id: session.clientId,
      ...(session.clientSecret ? { client_secret: session.clientSecret } : {})
    })
  } catch (err) {
    logError(`token refresh failed — ${(err as Error).message}`, label)
    return false
  }
  if (!res.ok) {
    // A refresh token that's been rejected won't work later either.
    logError(`token refresh failed (HTTP ${res.status}) — sign in again to continue`, label)
    if (sessions.get(label) === session) session.refreshToken = undefined
    return false
  }
  const body = (await res.json().catch(() => ({}))) as OAuth2TokenResponse
  if (!body.access_token) {
    logError('token refresh response did not include an access token', label)
    return false
  }
  registerSecret(body.access_token, body.refresh_token)
  // Signed out, or signed in again, while this was in flight: leave the new session alone.
  if (sessions.get(label) !== session) return false
  session.accessToken = body.access_token
  session.lifetimeMs = lifetimeOf(body)
  session.expiresAt = session.lifetimeMs !== undefined ? Date.now() + session.lifetimeMs : undefined
  // Anypoint may rotate the refresh token; keep the newest one.
  if (body.refresh_token) session.refreshToken = body.refresh_token
  logInfo('Access token refreshed', label)
  scheduleRefresh(label, session)
  return true
}

function lifetimeOf(body: OAuth2TokenResponse): number | undefined {
  const seconds = Number(body.expires_in)
  return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : undefined
}

export function tokenRequest(label: 'source' | 'target', baseUrl: string, params: Record<string, string>): Promise<Response> {
  return fetchWithRetry(label, 'POST /accounts/api/v2/oauth2/token', joinUrl(baseUrl, '/accounts/api/v2/oauth2/token'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(params)
  })
}

interface AccountsProfileResponse {
  id?: string
  username: string
  firstName?: string
  lastName?: string
  organization?: {
    id: string
    name: string
  }
}

export interface OAuth2TokenResponse {
  access_token: string
  expires_in?: number | string
  refresh_token?: string
}

function joinUrl(baseUrl: string, path: string): string {
  return new URL(path, baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`).toString()
}

// Checks a control-plane URL before any credential or token is sent to it:
// HTTPS and an approved Anypoint host. Throws with a message for the user.
export function checkBaseUrl(label: 'source' | 'target', baseUrl: string): URL {
  let parsed: URL
  try {
    parsed = new URL(baseUrl)
  } catch {
    logError(`"${baseUrl}" is not a valid URL`, label)
    throw new Error(`${label}: "${baseUrl}" is not a valid URL`)
  }
  if (parsed.protocol !== 'https:') {
    logError('Anypoint Platform endpoints require HTTPS', label)
    throw new Error(`${label}: Anypoint Platform endpoints require HTTPS`)
  }
  if (!ALLOWED_ANYPOINT_HOSTS.includes(parsed.hostname)) {
    logError(`"${parsed.hostname}" is not an approved Anypoint Platform host`, label)
    throw new Error(
      `${label}: "${parsed.hostname}" is not an approved Anypoint Platform host — add it to allowedHosts.ts if this is expected`
    )
  }
  return parsed
}

// Implements the Anypoint Platform Access Management (accounts) API: a single
// password-grant call to POST /accounts/api/v2/oauth2/token (client_id,
// client_secret, username, password) mints the access token, then
// GET /accounts/api/profile resolves the org and user identity. This
// Connected App type only supports grant_type=password — a separate
// client_credentials call (no username/password) gets rejected with HTTP 400.
export async function login(args: LoginArgs, opts: ReauthOptions = {}): Promise<LoginResult> {
  const { label, baseUrl, clientId, clientSecret, username, password } = args
  // Masked wherever they'd appear in a log line (RUN_LOGS_PLAN.md §2.4).
  registerSecret(clientSecret, password)
  // Logging this side in again starts a new login session log (RUN_LOGS_PLAN.md §2.1);
  // signing in again during a run keeps the current one.
  if (!opts.expectedOrgId) loginStarted(label, sessions.has(label === 'source' ? 'target' : 'source'))

  logInfo(`Starting login for ${label} org at ${baseUrl}`, label)

  if (!baseUrl.trim() || !clientId.trim() || !clientSecret.trim() || !username.trim() || !password.trim()) {
    logError('base URL, client ID, client secret, username, and password are all required', label)
    throw new Error(`${label}: base URL, client ID, client secret, username, and password are all required`)
  }
  checkBaseUrl(label, baseUrl)

  logInfo('POST /accounts/api/v2/oauth2/token', label)
  let tokenRes: Response
  try {
    tokenRes = await tokenRequest(label, baseUrl, {
      grant_type: 'password',
      client_id: clientId,
      client_secret: clientSecret,
      username,
      password
    })
  } catch (err) {
    logError(`could not reach ${baseUrl} — ${(err as Error).message}`, label)
    throw new Error(`${label}: could not reach ${baseUrl} — ${(err as Error).message}`)
  }

  if (tokenRes.status === 401 || tokenRes.status === 403) {
    logError('invalid username, password, client ID, or client secret', label)
    throw new Error(`${label}: invalid username, password, client ID, or client secret`)
  }
  if (!tokenRes.ok) {
    const detail = (await tokenRes.text().catch(() => '')).slice(0, 300).trim()
    logError(`login failed (HTTP ${tokenRes.status})${detail ? ` — ${detail}` : ''}`, label)
    throw new Error(`${label}: login failed (HTTP ${tokenRes.status})${detail ? ` — ${detail}` : ''}`)
  }

  const tokenBody = (await tokenRes.json()) as OAuth2TokenResponse
  return completeLogin(label, baseUrl, tokenBody, { authMethod: 'password', clientId, clientSecret, ...opts })
}

// Signing in again while a run waits (BROWSER_LOGIN_PLAN.md §4.3): the new
// session must be for the same org, or it is refused and the old one kept.
export interface ReauthOptions {
  expectedOrgId?: string
}

// What a re-sign-in needs from the session it replaces. Main only: it holds the secret.
export function reauthDetails(
  label: 'source' | 'target'
):
  | { authMethod: AuthMethod; baseUrl: string; clientId: string; clientSecret?: string; ssoPortalUrl?: string; orgId: string; username: string }
  | undefined {
  const s = sessions.get(label)
  return (
    s && {
      authMethod: s.authMethod,
      baseUrl: s.baseUrl,
      clientId: s.clientId,
      clientSecret: s.clientSecret,
      ssoPortalUrl: s.ssoPortalUrl,
      orgId: s.orgId,
      username: s.username
    }
  )
}

// The part every sign-in method shares, once it has a token response: resolve
// the org and user, then keep the session (BROWSER_LOGIN_PLAN.md §4.1).
export async function completeLogin(
  label: 'source' | 'target',
  baseUrl: string,
  tokenBody: OAuth2TokenResponse,
  meta: { authMethod: AuthMethod; clientId: string; clientSecret?: string; ssoPortalUrl?: string } & ReauthOptions
): Promise<LoginResult> {
  if (!tokenBody.access_token) {
    logError('login response did not include an access token', label)
    throw new Error(`${label}: login response did not include an access token`)
  }
  registerSecret(tokenBody.access_token, tokenBody.refresh_token)

  logInfo('GET /accounts/api/profile', label)
  const profileRes = await fetchWithRetry(label, 'GET /accounts/api/profile', joinUrl(baseUrl, '/accounts/api/profile'), {
    headers: { Authorization: `Bearer ${tokenBody.access_token}`, Accept: 'application/json' }
  })
  if (!profileRes.ok) {
    logError(`authenticated, but failed to load org profile (HTTP ${profileRes.status})`, label)
    throw new Error(`${label}: authenticated, but failed to load org profile (HTTP ${profileRes.status})`)
  }
  const profile = (await profileRes.json()) as AccountsProfileResponse
  const orgId = profile.organization?.id ?? ''
  if (meta.expectedOrgId && orgId !== meta.expectedOrgId) {
    logError(`signed in to org ${orgId}, but the run needs org ${meta.expectedOrgId}`, label)
    throw new Error(
      `${label}: that sign-in is for org "${profile.organization?.name ?? orgId}" (${orgId}), but the run needs org ${meta.expectedOrgId} — sign in as a user of that org`
    )
  }

  // Business Group creation needs an ownerId (see replicate.ts) — no verified
  // example response exists for that field, so we default it to the
  // authenticating user's own profile id, the only owner we can vouch for.
  // The client secret is kept (memory only) when a refresh needs it, or for a
  // browser sign-in, whose re-login needs it again (BROWSER_LOGIN_PLAN.md §4.3).
  const keepSecret = Boolean(tokenBody.refresh_token) || meta.authMethod === 'browser'
  if (devSessionTtlMs) logInfo(`Dev: this session lapses in ${devSessionTtlMs / 1000}s, with no refresh`, label)
  const lifetimeMs = devSessionTtlMs ?? lifetimeOf(tokenBody)
  const session: Session = {
    baseUrl,
    authMethod: meta.authMethod,
    clientId: meta.clientId,
    clientSecret: keepSecret ? meta.clientSecret : undefined,
    ssoPortalUrl: meta.ssoPortalUrl,
    accessToken: tokenBody.access_token,
    expiresAt: lifetimeMs !== undefined ? Date.now() + lifetimeMs : undefined,
    lifetimeMs,
    refreshToken: devSessionTtlMs ? undefined : tokenBody.refresh_token,
    orgId,
    userId: profile.id ?? '',
    username: profile.username
  }
  sessions.set(label, session)
  scheduleRefresh(label, session)

  if (!meta.expectedOrgId) loginSucceeded(label, { orgId, orgName: profile.organization?.name ?? orgId, username: profile.username })
  logInfo(`Login succeeded for ${label} org "${profile.organization?.name ?? orgId}"${meta.expectedOrgId ? ' (signed in again)' : ''}`, label)

  return {
    ok: true,
    orgName: profile.organization?.name ?? 'Unknown organization',
    orgId,
    userFullName: [profile.firstName, profile.lastName].filter(Boolean).join(' ') || profile.username,
    username: profile.username,
    silentRefresh: Boolean(tokenBody.refresh_token)
  }
}

export function logout(label: 'source' | 'target'): void {
  sessions.delete(label)
  refreshing.delete(label)
  clearRefreshTimer(label)
}

// Each revoke call gets this long; sign-out and quit don't wait on a slow network.
const REVOKE_TIMEOUT_MS = 2000

// Sign-out (BROWSER_LOGIN_PLAN.md §4.5): revoke the refresh token and the
// access token, best effort, then drop the session. Revoke failures are logged
// and otherwise ignored — the tokens are gone from memory either way.
export async function revokeAndLogout(label: 'source' | 'target'): Promise<void> {
  const session = sessions.get(label)
  if (!session) return
  logout(label)
  const tokens: [string, string][] = [
    ...(session.refreshToken ? ([['refresh_token', session.refreshToken]] as [string, string][]) : []),
    ['access_token', session.accessToken]
  ]
  // In parallel, so the whole sign-out takes at most REVOKE_TIMEOUT_MS.
  await Promise.all(tokens.map(async ([hint, token]) => {
    try {
      // Form body: the revoke endpoint answers JSON with 415 (spike, §10).
      const res = await fetch(joinUrl(session.baseUrl, '/accounts/api/v2/oauth2/revoke'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
        body: new URLSearchParams({
          token,
          token_type_hint: hint,
          client_id: session.clientId,
          ...(session.clientSecret ? { client_secret: session.clientSecret } : {})
        }).toString(),
        signal: AbortSignal.timeout(REVOKE_TIMEOUT_MS)
      })
      if (res.ok) logInfo(`Revoked the ${hint.replace('_', ' ')}`, label)
      else logError(`could not revoke the ${hint.replace('_', ' ')} (HTTP ${res.status}) — it lapses on its own`, label)
    } catch (err) {
      logError(`could not revoke the ${hint.replace('_', ' ')} — ${(err as Error).message}; it lapses on its own`, label)
    }
  }))
  logInfo('Signed out', label)
}
