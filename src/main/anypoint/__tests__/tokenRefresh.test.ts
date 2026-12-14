/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../logging/logger', () => ({ logInfo: vi.fn(), logError: vi.fn() }))
vi.mock('../../logging/runLog', () => ({ loginStarted: vi.fn(), loginSucceeded: vi.fn() }))

import { accessTokenFor, completeLogin, getSession, logout, sessionExpired } from '../authenticate'
import { authedGet } from '../httpClient'

const BASE = 'https://anypoint.mulesoft.com'
const HOUR = 3600

interface TokenReply {
  status?: number
  access_token?: string
  refresh_token?: string
  expires_in?: number
}

// A fake Anypoint: token endpoint replies come from `tokenReplies` in order;
// the API accepts only the tokens in `validTokens`.
let tokenReplies: TokenReply[]
let tokenCalls: Record<string, string>[]
let validTokens: Set<string>
let apiAuth: string[]

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-10-29T10:00:00Z'))
  tokenReplies = []
  tokenCalls = []
  validTokens = new Set()
  apiAuth = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const path = new URL(url).pathname
      if (path === '/accounts/api/v2/oauth2/token') {
        tokenCalls.push(JSON.parse(String(init.body)))
        const reply = tokenReplies.shift() ?? { status: 400 }
        if (reply.status && reply.status !== 200) return json({ error: 'invalid_grant' }, reply.status)
        if (reply.access_token) validTokens.add(reply.access_token)
        return json(reply)
      }
      const auth = new Headers(init.headers).get('Authorization') ?? ''
      apiAuth.push(auth)
      if (!validTokens.has(auth.replace(/^Bearer /, ''))) return json({ message: 'unauthorized' }, 401)
      if (path === '/accounts/api/profile') {
        return json({ id: 'u1', username: 'jane', organization: { id: 'org1', name: 'Acme' } })
      }
      return json({ ok: true })
    })
  )
})

afterEach(() => {
  logout('source')
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

async function signIn(first: TokenReply): Promise<void> {
  validTokens.add(first.access_token ?? '')
  tokenCalls.push({ grant_type: 'authorization_code' })
  await completeLogin('source', BASE, { ...first, access_token: first.access_token ?? '' }, { clientId: 'cid', clientSecret: 'csecret' })
}

describe('session tokens', () => {
  it('never exposes tokens through getSession', async () => {
    await signIn({ access_token: 'A1', refresh_token: 'R1', expires_in: HOUR })
    const info = getSession('source') as unknown as Record<string, unknown>
    expect(info).toEqual({ baseUrl: BASE, orgId: 'org1', userId: 'u1', username: 'jane' })
    expect(JSON.stringify(info)).not.toMatch(/A1|R1|csecret/)
  })

  it('uses the token as is while it is not close to expiry', async () => {
    await signIn({ access_token: 'A1', refresh_token: 'R1', expires_in: HOUR })
    await authedGet('source', '/x')
    expect(apiAuth.at(-1)).toBe('Bearer A1')
    expect(tokenCalls).toHaveLength(1)
  })

  it('refreshes before a call when the token is about to expire, once for concurrent calls', async () => {
    await signIn({ access_token: 'A1', refresh_token: 'R1', expires_in: HOUR })
    vi.setSystemTime(Date.now() + (HOUR - 60) * 1000)
    tokenReplies.push({ access_token: 'A2', refresh_token: 'R2', expires_in: HOUR })

    await Promise.all([authedGet('source', '/a'), authedGet('source', '/b'), authedGet('source', '/c')])

    expect(tokenCalls).toHaveLength(2)
    expect(tokenCalls[1]).toEqual({ grant_type: 'refresh_token', refresh_token: 'R1', client_id: 'cid', client_secret: 'csecret' })
    expect(apiAuth.slice(-3)).toEqual(['Bearer A2', 'Bearer A2', 'Bearer A2'])
  })

  it('refreshes when the token expires in under 10 minutes, not before', async () => {
    await signIn({ access_token: 'A1', refresh_token: 'R1', expires_in: HOUR })
    vi.setSystemTime(Date.now() + (HOUR - 11 * 60) * 1000)
    expect(await accessTokenFor('source')).toBe('A1')
    expect(tokenCalls).toHaveLength(1)
    vi.setSystemTime(Date.now() + 2 * 60 * 1000) // 9 minutes left
    tokenReplies.push({ access_token: 'A2', refresh_token: 'R2', expires_in: HOUR })
    expect(await accessTokenFor('source')).toBe('A2')
    expect(tokenCalls).toHaveLength(2)
  })

  it('a short-lived token is refreshed at half its lifetime, not on every call', async () => {
    await signIn({ access_token: 'A1', refresh_token: 'R1', expires_in: 600 })
    vi.setSystemTime(Date.now() + 200 * 1000)
    expect(await accessTokenFor('source')).toBe('A1')
    expect(tokenCalls).toHaveLength(1)
    vi.setSystemTime(Date.now() + 200 * 1000)
    tokenReplies.push({ access_token: 'A2', refresh_token: 'R2', expires_in: 600 })
    expect(await accessTokenFor('source')).toBe('A2')
  })

  it('the background check refreshes the token 10 minutes before expiry with no call made', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-10-29T10:00:00Z'))
    await signIn({ access_token: 'A1', refresh_token: 'R1', expires_in: HOUR })
    tokenReplies.push({ access_token: 'A2', refresh_token: 'R2', expires_in: HOUR })
    await vi.advanceTimersByTimeAsync((HOUR - 10 * 60) * 1000 - 1)
    expect(tokenCalls).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(tokenCalls).toHaveLength(2)
    expect(await accessTokenFor('source')).toBe('A2')
    expect(tokenCalls).toHaveLength(2)
  })

  it('keeps the rotated refresh token for the next refresh', async () => {
    await signIn({ access_token: 'A1', refresh_token: 'R1', expires_in: HOUR })
    vi.setSystemTime(Date.now() + HOUR * 1000)
    tokenReplies.push({ access_token: 'A2', refresh_token: 'R2', expires_in: HOUR })
    await accessTokenFor('source')
    vi.setSystemTime(Date.now() + HOUR * 1000)
    tokenReplies.push({ access_token: 'A3', expires_in: HOUR })
    expect(await accessTokenFor('source')).toBe('A3')
    expect(tokenCalls[2].refresh_token).toBe('R2')
  })

  it('on a 401 refreshes and retries the call once', async () => {
    await signIn({ access_token: 'A1', refresh_token: 'R1', expires_in: HOUR })
    validTokens.delete('A1') // revoked server-side before its expiry
    tokenReplies.push({ access_token: 'A2', refresh_token: 'R2', expires_in: HOUR })

    await expect(authedGet('source', '/x')).resolves.toEqual({ ok: true })
    expect(apiAuth.slice(-2)).toEqual(['Bearer A1', 'Bearer A2'])
  })

  it('without a refresh token the session reads as expired after expiry, and calls fail without sending the token', async () => {
    await signIn({ access_token: 'A1', expires_in: HOUR })
    expect(sessionExpired('source')).toBe(false)
    vi.setSystemTime(Date.now() + HOUR * 1000)
    validTokens.delete('A1')
    const sent = apiAuth.length

    expect(sessionExpired('source')).toBe(true)
    await expect(authedGet('source', '/x')).rejects.toThrow(/session has expired — sign in again/)
    expect(tokenCalls).toHaveLength(1) // no refresh attempted
    expect(apiAuth).toHaveLength(sent)
  })

  it('a rejected refresh drops the refresh token, so the session reads as expired', async () => {
    await signIn({ access_token: 'A1', refresh_token: 'R1', expires_in: HOUR })
    vi.setSystemTime(Date.now() + HOUR * 1000)
    validTokens.delete('A1')
    tokenReplies.push({ status: 400 })

    await expect(authedGet('source', '/x')).rejects.toMatchObject({ status: 401 })
    expect(sessionExpired('source')).toBe(true)
  })

  it('sessions without expires_in keep working as before', async () => {
    await signIn({ access_token: 'A1' })
    vi.setSystemTime(Date.now() + 10 * HOUR * 1000)
    await authedGet('source', '/x')
    expect(apiAuth.at(-1)).toBe('Bearer A1')
    expect(sessionExpired('source')).toBe(false)
  })
})
