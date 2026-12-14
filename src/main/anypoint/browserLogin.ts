/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { createHash, randomBytes } from 'node:crypto'
import { shell } from 'electron'
import { checkSsoPortalUrl } from '../../shared/loginHosts'
import { checkLoopbackPorts, DEFAULT_LOOPBACK_PORTS, portFailureMessage, redirectUriFor, type PortFailure } from '../../shared/loginPorts'
import {
  checkBaseUrl,
  completeLogin,
  getSession,
  tokenRequest,
  type LoginResult,
  type OAuth2TokenResponse,
  type ReauthOptions
} from './authenticate'
import { logError, logInfo } from '../logging/logger'
import { registerSecret } from '../logging/redact'
import { loginStarted } from '../logging/runLog'

// Browser sign-in (BROWSER_LOGIN_PLAN.md §4.1): OAuth 2.0 authorization code
// with PKCE and a loopback redirect (RFC 8252). The user signs in on the
// Anypoint page in their own browser, SSO and MFA included; only a one-time
// code comes back to 127.0.0.1, and main swaps it for the tokens directly.

// Anypoint matches the redirect URI exactly, port included (spike, §10), so
// these are the ports registered on the Connected App, tried in order. The
// defaults; each side can set its own (WINDOWS_COMPATIBILITY_PLAN.md §2).
export const LOOPBACK_PORTS = [...DEFAULT_LOOPBACK_PORTS]
const CALLBACK_PATH = '/callback'
const DONE_PATH = '/done'
// SSO and MFA can be slow.
export const SIGN_IN_TIMEOUT_MS = 10 * 60 * 1000
// offline_access is what gets a refresh token issued (spike runs 3 and 5).
const SCOPE = 'full offline_access'

export interface BrowserLoginArgs {
  label: 'source' | 'target'
  baseUrl: string
  clientId: string
  // Required: Anypoint rejects the code exchange without it (spike, R1). Memory only.
  clientSecret: string
  // Set when the org signs in only from an SSO portal: opened first, and the
  // authorize request then reuses the browser's session (no prompt=login).
  ssoPortalUrl?: string
  // Ports to listen on, in order; each must be a redirect URI on the Connected App. Default 53682, 53683.
  loopbackPorts?: number[]
}

interface Flow {
  label: 'source' | 'target'
  authorizeUrl?: string
  portalUrl?: string
  cancel: (reason: string) => void
  settled: Promise<void>
}

// The ports are fixed, so only one browser sign-in runs at a time.
let active: Flow | undefined

export async function browserLogin(args: BrowserLoginArgs, opts: ReauthOptions = {}): Promise<LoginResult> {
  const { label } = args
  const clientId = args.clientId.trim()
  const clientSecret = args.clientSecret.trim()
  registerSecret(clientSecret)

  const previous = active
  if (previous && previous.label !== label) {
    throw new Error(`${label}: finish or cancel the ${previous.label} sign-in first`)
  }
  let settle!: () => void
  // Until the listener is up, a cancel is only recorded.
  let cancelReason: string | undefined
  let cancel = (reason: string): void => {
    cancelReason = reason
  }
  const flow: Flow = { label, cancel: (reason) => cancel(reason), settled: new Promise((r) => (settle = r)) }
  active = flow
  let server: Server | undefined
  try {
    // Starting again replaces the old flow; wait for it to free its port.
    if (previous) {
      previous.cancel('Sign-in was started again')
      await previous.settled
    }
    if (cancelReason) throw new Error(`${label}: ${cancelReason}`)

    // Signing this side in again starts a new login session log (RUN_LOGS_PLAN.md §2.1);
    // signing in again during a run keeps the current one.
    if (!opts.expectedOrgId) loginStarted(label, getSession(label === 'source' ? 'target' : 'source') !== undefined)
    logInfo(`Starting browser sign-in for ${label} org at ${args.baseUrl}`, label)
    if (!args.baseUrl.trim() || !clientId || !clientSecret) {
      logError('control plane URL, client ID and client secret are all required', label)
      throw new Error(`${label}: control plane URL, client ID and client secret are all required`)
    }
    // Only the origin is used: any path or query the user pasted is dropped (§4.10).
    // Browser sign-in is offered on every approved host: checkBaseUrl still
    // refuses any host outside ALLOWED_ANYPOINT_HOSTS, so the client secret
    // only goes where the password sign-in would send it.
    const base = checkBaseUrl(label, args.baseUrl.trim())
    const origin = base.origin
    const portalUrl = args.ssoPortalUrl?.trim() ? checkSsoPortalUrl(args.ssoPortalUrl) : undefined
    if (args.ssoPortalUrl?.trim() && !portalUrl) {
      logError('the SSO portal link is not a valid https:// link', label)
      throw new Error(`${label}: the SSO portal link must be an https:// link`)
    }

    const verifier = randomBytes(32).toString('base64url')
    const challenge = createHash('sha256').update(verifier).digest('base64url')
    const state = randomBytes(32).toString('base64url')
    registerSecret(verifier, state)

    const portCheck = checkLoopbackPorts(args.loopbackPorts)
    if ('error' in portCheck) {
      logError(`callback ports: ${portCheck.error}`, label)
      throw new Error(`${label}: callback ports — ${portCheck.error}`)
    }
    const listening = await listen(label, portCheck.ports)
    server = listening.server
    const redirectUri = redirectUriFor(listening.port)
    const codePromise = waitForCode(label, server, listening.port, state, (c) => (cancel = c))
    if (cancelReason) cancel(cancelReason)

    const authorize = new URL('/accounts/api/v2/oauth2/authorize', origin)
    authorize.search = new URLSearchParams({
      response_type: 'code',
      client_id: clientId,
      redirect_uri: redirectUri,
      scope: SCOPE,
      state,
      code_challenge: challenge,
      code_challenge_method: 'S256',
      // Ask for the sign-in page, so a browser already signed in to the other
      // org doesn't complete as that user (spike run 9, R3). Not with a portal:
      // the session the portal just made is the point (spike run 10).
      ...(portalUrl ? {} : { prompt: 'login' })
    }).toString()
    flow.authorizeUrl = authorize.toString()
    flow.portalUrl = portalUrl
    const first = portalUrl ?? flow.authorizeUrl
    logInfo(
      portalUrl
        ? `Opened the SSO portal at ${new URL(portalUrl).origin} — waiting for Finish sign-in`
        : `Opened browser sign-in at ${authorize.origin}${authorize.pathname} — waiting for the callback`,
      label
    )
    void shell.openExternal(first).catch((err) => cancel(`Could not open the browser — ${(err as Error).message}`))

    // The listener stays up until the exchange is done, only to serve /done.
    const code = await codePromise

    logInfo('POST /accounts/api/v2/oauth2/token (authorization code)', label)
    let tokenRes: Response
    try {
      tokenRes = await tokenRequest(label, origin, {
        grant_type: 'authorization_code',
        code,
        redirect_uri: redirectUri,
        client_id: clientId,
        client_secret: clientSecret,
        // Anypoint doesn't enforce PKCE today (spike); sent in case it starts to.
        code_verifier: verifier
      })
    } catch (err) {
      logError(`could not reach ${origin} — ${(err as Error).message}`, label)
      throw new Error(`${label}: could not reach ${origin} — ${(err as Error).message}`)
    }
    if (tokenRes.status === 401 || tokenRes.status === 403) {
      logError('the client ID or client secret was rejected', label)
      throw new Error(`${label}: the client ID or client secret was rejected — check the Connected App`)
    }
    if (!tokenRes.ok) {
      const detail = (await tokenRes.text().catch(() => '')).slice(0, 300).trim()
      logError(`sign-in failed (HTTP ${tokenRes.status})${detail ? ` — ${detail}` : ''}`, label)
      throw new Error(`${label}: sign-in failed (HTTP ${tokenRes.status})${detail ? ` — ${detail}` : ''}`)
    }
    const tokenBody = (await tokenRes.json()) as OAuth2TokenResponse
    if (!tokenBody.refresh_token) {
      logInfo('No refresh token issued — the Connected App needs the Refresh Token grant type; sign-in is needed again when the token expires', label)
    }
    return await completeLogin(label, origin, tokenBody, { clientId, clientSecret, ssoPortalUrl: portalUrl, loopbackPorts: portCheck.ports, ...opts })
  } finally {
    if (server) closeServer(server)
    if (active === flow) active = undefined
    settle()
  }
}

// Opens the sign-in page again (or, with a portal, finishes the sign-in once
// the portal has signed the browser in to Anypoint), e.g. after an
// IdP-initiated SSO login left the user on the Anypoint home page (§4.10).
// page 'portal' opens the portal again. Same state and listener.
export function reopenBrowserLogin(label: 'source' | 'target', page: 'signIn' | 'portal' = 'signIn'): boolean {
  const url = page === 'portal' ? active?.portalUrl : active?.authorizeUrl
  if (active?.label !== label || !url) return false
  if (page === 'signIn' && active.portalUrl) logInfo('Finishing the sign-in with the browser session from the SSO portal', label)
  void shell.openExternal(url)
  return true
}

// Cancels the waiting sign-in for this side, or any side. True if one was waiting.
export function cancelBrowserLogin(label?: 'source' | 'target'): boolean {
  if (!active || (label && active.label !== label)) return false
  active.cancel('Sign-in was cancelled')
  return true
}

// The first of the ports that can be used. A port is skipped when another
// program has it (EADDRINUSE) or the OS refuses it (EACCES: on Windows, a range
// reserved for Hyper-V, WSL2 or Docker). Any other error isn't about the port.
export async function listen(
  label: 'source' | 'target',
  ports: readonly number[],
  make: () => Server = createServer
): Promise<{ server: Server; port: number }> {
  const failures: PortFailure[] = []
  for (const port of ports) {
    const server = make()
    const result = await new Promise<'ok' | PortFailure['reason']>((resolve, reject) => {
      server.once('error', (err: NodeJS.ErrnoException) => {
        if (err.code === 'EADDRINUSE') resolve('in-use')
        else if (err.code === 'EACCES') resolve('denied')
        else reject(new Error(`${label}: couldn't listen on 127.0.0.1:${port} — ${err.code ?? 'error'} ${err.message}`))
      })
      // 127.0.0.1 only: not localhost, not every interface.
      server.listen(port, '127.0.0.1', () => resolve('ok'))
    })
    if (result === 'ok') {
      if (failures.length) logInfo(`Callback port ${failures.map((f) => f.port).join(', ')} unavailable — using ${port}`, label)
      return { server, port }
    }
    failures.push({ port, reason: result })
    logInfo(`Callback port ${port} unavailable (${result === 'in-use' ? 'in use' : 'access denied'})`, label)
  }
  const message = portFailureMessage(failures, process.platform)
  logError(message, label)
  throw new Error(`${label}: ${message}`)
}

// Resolves with the code from the one callback that carries this flow's state.
// Every other request gets a 404, or an error page, and doesn't end the wait.
function waitForCode(
  label: 'source' | 'target',
  server: Server,
  port: number,
  state: string,
  onCancel: (cancel: (reason: string) => void) => void
): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    let done = false
    const finish = (err?: Error, code?: string): void => {
      if (done) return
      done = true
      clearTimeout(timer)
      if (err) reject(err)
      else resolve(code ?? '')
    }
    const timer = setTimeout(() => {
      logError('no browser sign-in within 10 minutes', label)
      finish(new Error(`${label}: no sign-in within 10 minutes — try again`))
    }, SIGN_IN_TIMEOUT_MS)
    onCancel((reason) => {
      logInfo(reason, label)
      finish(new Error(`${label}: ${reason}`))
    })

    server.on('request', (req: IncomingMessage, res: ServerResponse) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      // A Host other than our own means a page on another name (DNS rebinding) is calling in.
      if (req.method !== 'GET' || req.headers.host !== `127.0.0.1:${port}`) return notFound(res)
      if (url.pathname === DONE_PATH) return page(res, 200, 'You can close this tab and go back to the migration tool.')
      if (url.pathname !== CALLBACK_PATH || done) return notFound(res)

      // A stale tab from an earlier attempt, or a forged request: ignore it and keep waiting.
      if (url.searchParams.get('state') !== state) {
        logInfo('Browser sign-in callback ignored — it does not belong to this sign-in', label)
        return page(res, 400, 'This sign-in page is out of date. Go back to the migration tool and use the newest one.')
      }
      const error = url.searchParams.get('error')
      if (error) {
        const description = url.searchParams.get('error_description')?.slice(0, 200)
        logError(`Browser sign-in callback received with error=${error}`, label)
        page(res, 200, 'Sign-in did not complete. Go back to the migration tool.')
        return finish(new Error(`${label}: sign-in was cancelled or denied — ${error}${description ? ` (${description})` : ''}`))
      }
      const code = url.searchParams.get('code')
      if (!code) {
        page(res, 400, 'Sign-in did not complete. Go back to the migration tool.')
        return finish(new Error(`${label}: the sign-in response had no code — try again`))
      }
      registerSecret(code)
      logInfo('Browser sign-in callback received', label)
      // Off the URL that holds the code, so it isn't left on screen.
      res.writeHead(302, { Location: DONE_PATH, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' }).end()
      finish(undefined, code)
    })
  })
}

function notFound(res: ServerResponse): void {
  res.writeHead(404, { 'Cache-Control': 'no-store' }).end()
}

function page(res: ServerResponse, status: number, message: string): void {
  res
    .writeHead(status, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': "default-src 'none'"
    })
    .end(`<!doctype html><meta charset="utf-8"><title>Anypoint sign-in</title><p>${message}</p>`)
}

// Stops listening and drops open connections, so the port is free right away.
function closeServer(server: Server): void {
  if (!server.listening) return
  server.close()
  server.closeAllConnections()
}
