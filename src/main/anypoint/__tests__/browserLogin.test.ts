/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createHash } from 'node:crypto'
import { createServer, request, type Server } from 'node:http'

const opened = vi.hoisted(() => [] as string[])
vi.mock('electron', () => ({ shell: { openExternal: vi.fn(async (url: string) => void opened.push(url)) } }))
vi.mock('../../logging/logger', () => ({ logInfo: vi.fn(), logError: vi.fn() }))
vi.mock('../../logging/runLog', () => ({ loginStarted: vi.fn(), loginSucceeded: vi.fn() }))

import { browserLogin, cancelBrowserLogin, reopenBrowserLogin, LOOPBACK_PORTS } from '../browserLogin'
import { getSession, logout, reauthDetails, revokeAndLogout } from '../authenticate'
import { redact } from '../../logging/redact'
import { loginStarted, loginSucceeded } from '../../logging/runLog'

const BASE = 'https://anypoint.mulesoft.com/some/path?x=1'
const ARGS = { label: 'source' as const, baseUrl: BASE, clientId: 'client-1', clientSecret: 'secret-value-1' }

let tokenCalls: Record<string, string>[]
let revokeCalls: { contentType: string | null; params: Record<string, string> }[]

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

// A plain GET to the loopback listener, with the Host header we choose.
function hit(port: number, path: string, host = `127.0.0.1:${port}`): Promise<{ status: number; location?: string }> {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path, method: 'GET', headers: { host } }, (res) => {
      res.resume()
      resolve({ status: res.statusCode ?? 0, location: res.headers.location })
    })
    req.on('error', reject)
    req.end()
  })
}

function portFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const s = createServer()
    s.once('error', () => resolve(false))
    s.listen(port, '127.0.0.1', () => s.close(() => resolve(true)))
  })
}

async function authorizeUrl(): Promise<URL> {
  await vi.waitFor(() => expect(opened.length).toBe(1))
  return new URL(opened[0])
}

function callbackPath(params: Record<string, string>): string {
  return `/callback?${new URLSearchParams(params).toString()}`
}

// Runs one browser sign-in to the end through the callback.
async function signIn(opts?: { expectedOrgId?: string }): ReturnType<typeof browserLogin> {
  const pending = browserLogin(ARGS, opts)
  // Handled by the caller once returned; this only keeps it from showing as unhandled meanwhile.
  pending.catch(() => undefined)
  const state = (await authorizeUrl()).searchParams.get('state') ?? ''
  await hit(LOOPBACK_PORTS[0], callbackPath({ code: 'auth-code', state }))
  opened.length = 0
  return pending
}

beforeEach(() => {
  vi.mocked(loginStarted).mockClear()
  vi.mocked(loginSucceeded).mockClear()
  opened.length = 0
  tokenCalls = []
  revokeCalls = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const path = new URL(url).pathname
      if (path === '/accounts/api/v2/oauth2/token') {
        tokenCalls.push(JSON.parse(String(init.body)))
        return json({ access_token: 'access-token-1', refresh_token: 'refresh-token-1', expires_in: 3600 })
      }
      if (path === '/accounts/api/v2/oauth2/revoke') {
        revokeCalls.push({
          contentType: new Headers(init.headers).get('Content-Type'),
          params: Object.fromEntries(new URLSearchParams(String(init.body)))
        })
        return json({})
      }
      if (path === '/accounts/api/profile') {
        return json({ id: 'u1', username: 'jane', organization: { id: 'org1', name: 'Acme' } })
      }
      return json({ message: 'not found' }, 404)
    })
  )
})

afterEach(() => {
  cancelBrowserLogin()
  logout('source')
  logout('target')
  vi.unstubAllGlobals()
})

describe('browserLogin', () => {
  it('signs in through the loopback callback and frees the port', async () => {
    const pending = browserLogin(ARGS)
    const auth = await authorizeUrl()
    expect(auth.origin + auth.pathname).toBe('https://anypoint.mulesoft.com/accounts/api/v2/oauth2/authorize')
    const q = auth.searchParams
    expect(q.get('response_type')).toBe('code')
    expect(q.get('client_id')).toBe('client-1')
    expect(q.get('redirect_uri')).toBe(`http://127.0.0.1:${LOOPBACK_PORTS[0]}/callback`)
    expect(q.get('scope')).toBe('full offline_access')
    expect(q.get('code_challenge_method')).toBe('S256')
    expect(q.get('prompt')).toBe('login')
    const state = q.get('state') ?? ''
    const port = LOOPBACK_PORTS[0]

    // Noise and stale callbacks don't end the wait.
    expect((await hit(port, '/favicon.ico')).status).toBe(404)
    expect((await hit(port, callbackPath({ code: 'c', state }), `localhost:${port}`)).status).toBe(404)
    expect((await hit(port, callbackPath({ code: 'stale', state: 'old-state' }))).status).toBe(400)

    const cb = await hit(port, callbackPath({ code: 'auth-code-1', state }))
    expect(cb).toEqual({ status: 302, location: '/done' })

    const result = await pending
    expect(result).toMatchObject({ ok: true, orgId: 'org1', orgName: 'Acme' })
    expect(getSession('source')).toEqual({ baseUrl: 'https://anypoint.mulesoft.com', orgId: 'org1', userId: 'u1', username: 'jane' })

    expect(tokenCalls).toHaveLength(1)
    const call = tokenCalls[0]
    expect(call).toMatchObject({
      grant_type: 'authorization_code',
      code: 'auth-code-1',
      redirect_uri: `http://127.0.0.1:${port}/callback`,
      client_id: 'client-1',
      client_secret: 'secret-value-1'
    })
    expect(createHash('sha256').update(call.code_verifier).digest('base64url')).toBe(q.get('code_challenge'))

    // Every value from the flow is masked in log text.
    const line = [call.code, call.code_verifier, state, 'access-token-1', 'refresh-token-1', 'secret-value-1'].join(' ')
    expect(redact(line)).toBe('*** *** *** *** *** ***')

    expect(await portFree(port)).toBe(true)
  })

  it('rejects when the user denies consent', async () => {
    const pending = browserLogin(ARGS)
    const auth = await authorizeUrl()
    const state = auth.searchParams.get('state') ?? ''
    const settled = expect(pending).rejects.toThrow(/cancelled or denied — access_denied/)
    await hit(LOOPBACK_PORTS[0], callbackPath({ error: 'access_denied', state }))
    await settled
    expect(tokenCalls).toHaveLength(0)
    expect(await portFree(LOOPBACK_PORTS[0])).toBe(true)
  })

  it('cancel ends the wait and frees the port', async () => {
    const pending = browserLogin(ARGS)
    await authorizeUrl()
    expect(cancelBrowserLogin('target')).toBe(false)
    expect(cancelBrowserLogin('source')).toBe(true)
    await expect(pending).rejects.toThrow(/Sign-in was cancelled/)
    expect(await portFree(LOOPBACK_PORTS[0])).toBe(true)
  })

  it('runs one sign-in at a time', async () => {
    const pending = browserLogin(ARGS)
    await authorizeUrl()
    await expect(browserLogin({ ...ARGS, label: 'target' })).rejects.toThrow(/finish or cancel the source sign-in first/)
    cancelBrowserLogin()
    await expect(pending).rejects.toThrow()
  })

  it('starting the same side again replaces the waiting sign-in', async () => {
    const first = browserLogin(ARGS)
    await authorizeUrl()
    const firstRejected = expect(first).rejects.toThrow(/started again/)
    const second = browserLogin(ARGS)
    await firstRejected
    await vi.waitFor(() => expect(opened.length).toBe(2))
    const auth = new URL(opened[1])
    expect(auth.searchParams.get('redirect_uri')).toBe(`http://127.0.0.1:${LOOPBACK_PORTS[0]}/callback`)
    await hit(LOOPBACK_PORTS[0], callbackPath({ code: 'auth-code-2', state: auth.searchParams.get('state') ?? '' }))
    await expect(second).resolves.toMatchObject({ orgId: 'org1' })
  })

  it('falls back to the second port when the first is taken', async () => {
    const blocker: Server = createServer()
    await new Promise<void>((r) => blocker.listen(LOOPBACK_PORTS[0], '127.0.0.1', () => r()))
    try {
      const pending = browserLogin(ARGS)
      const auth = await authorizeUrl()
      expect(auth.searchParams.get('redirect_uri')).toBe(`http://127.0.0.1:${LOOPBACK_PORTS[1]}/callback`)
      cancelBrowserLogin()
      await expect(pending).rejects.toThrow()
    } finally {
      await new Promise((r) => blocker.close(r))
    }
  })

  it('is offered on any approved host, never an unapproved one, and needs the client secret', async () => {
    const pending = browserLogin({ ...ARGS, baseUrl: 'https://eu1.anypoint.mulesoft.com' })
    expect((await authorizeUrl()).origin).toBe('https://eu1.anypoint.mulesoft.com')
    cancelBrowserLogin()
    await expect(pending).rejects.toThrow()
    opened.length = 0

    await expect(browserLogin({ ...ARGS, baseUrl: 'https://evil.example.com' })).rejects.toThrow(/not an approved/)
    await expect(browserLogin({ ...ARGS, clientSecret: ' ' })).rejects.toThrow(/client secret are all required/)
    expect(opened).toHaveLength(0)
  })

  it('with an SSO portal, opens the portal first and finishes without prompt=login', async () => {
    const portal = 'https://example.okta.com/home/app_1/0oa1/aln1'
    const pending = browserLogin({ ...ARGS, ssoPortalUrl: ` ${portal} ` })
    await vi.waitFor(() => expect(opened).toEqual([portal]))

    expect(reopenBrowserLogin('source', 'portal')).toBe(true)
    expect(reopenBrowserLogin('source')).toBe(true)
    expect(opened).toHaveLength(3)
    expect(opened[1]).toBe(portal)
    const auth = new URL(opened[2])
    expect(auth.pathname).toBe('/accounts/api/v2/oauth2/authorize')
    expect(auth.searchParams.get('prompt')).toBeNull()

    await hit(LOOPBACK_PORTS[0], callbackPath({ code: 'auth-code', state: auth.searchParams.get('state') ?? '' }))
    await expect(pending).resolves.toMatchObject({ orgId: 'org1' })
    // Kept so signing in again during a run starts from the portal too.
    expect(reauthDetails('source')?.ssoPortalUrl).toBe(portal)
  })

  it('listens on a custom port, registers it as the redirect URI and keeps it for re-sign-in', async () => {
    const probe = createServer()
    await new Promise<void>((r) => probe.listen(0, '127.0.0.1', r))
    const port = (probe.address() as { port: number }).port
    await new Promise<void>((r) => probe.close(() => r()))
    const pending = browserLogin({ ...ARGS, loopbackPorts: [port] })
    await vi.waitFor(() => expect(opened).toHaveLength(1))
    const auth = new URL(opened[0])
    expect(auth.searchParams.get('redirect_uri')).toBe(`http://127.0.0.1:${port}/callback`)
    await hit(port, callbackPath({ code: 'auth-code', state: auth.searchParams.get('state') ?? '' }))
    await expect(pending).resolves.toMatchObject({ orgId: 'org1' })
    expect(reauthDetails('source')?.loopbackPorts).toEqual([port])
  })

  it('refuses ports that are not usable', async () => {
    await expect(browserLogin({ ...ARGS, loopbackPorts: [80] })).rejects.toThrow(/callback ports — "80" isn't a usable port/)
    expect(opened).toEqual([])
  })

  it('refuses an SSO portal link that is not https', async () => {
    await expect(browserLogin({ ...ARGS, ssoPortalUrl: 'http://example.okta.com/home' })).rejects.toThrow(/must be an https:\/\/ link/)
    await expect(browserLogin({ ...ARGS, ssoPortalUrl: 'javascript:alert(1)' })).rejects.toThrow(/must be an https:\/\/ link/)
    expect(opened).toEqual([])
  })

  it('signing in again during a run must be the same org, and keeps the session log', async () => {
    await signIn()
    expect(loginStarted).toHaveBeenCalledTimes(1)
    expect(loginSucceeded).toHaveBeenCalledTimes(1)

    await expect(signIn({ expectedOrgId: 'org2' })).rejects.toThrow(/run needs org org2/)
    expect(getSession('source')?.orgId).toBe('org1')

    await expect(signIn({ expectedOrgId: 'org1' })).resolves.toMatchObject({ orgId: 'org1' })
    expect(loginStarted).toHaveBeenCalledTimes(1)
    expect(loginSucceeded).toHaveBeenCalledTimes(1)
    expect(await portFree(LOOPBACK_PORTS[0])).toBe(true)
  })

  it('sign-out revokes both tokens with a form body and drops the session', async () => {
    const pending = browserLogin(ARGS)
    const auth = await authorizeUrl()
    await hit(LOOPBACK_PORTS[0], callbackPath({ code: 'auth-code-3', state: auth.searchParams.get('state') ?? '' }))
    await pending

    await revokeAndLogout('source')
    expect(getSession('source')).toBeUndefined()
    expect(revokeCalls.map((c) => c.contentType)).toEqual([
      'application/x-www-form-urlencoded',
      'application/x-www-form-urlencoded'
    ])
    expect(revokeCalls.map((c) => c.params).sort((a, b) => a.token.localeCompare(b.token))).toEqual([
      { token: 'access-token-1', token_type_hint: 'access_token', client_id: 'client-1', client_secret: 'secret-value-1' },
      { token: 'refresh-token-1', token_type_hint: 'refresh_token', client_id: 'client-1', client_secret: 'secret-value-1' }
    ])
    // Nothing left to revoke the second time.
    await revokeAndLogout('source')
    expect(revokeCalls).toHaveLength(2)
  })
})
