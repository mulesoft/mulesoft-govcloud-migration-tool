/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { describe, expect, it, vi } from 'vitest'
import { createServer, type Server } from 'node:http'
import { EventEmitter } from 'node:events'

vi.mock('electron', () => ({ shell: { openExternal: vi.fn() } }))
vi.mock('../../logging/logger', () => ({ logInfo: vi.fn(), logError: vi.fn() }))
vi.mock('../../logging/runLog', () => ({ loginStarted: vi.fn(), loginSucceeded: vi.fn() }))

import { listen } from '../browserLogin'
import { checkLoopbackPorts, portFailureMessage, redirectUriFor } from '../../../shared/loginPorts'

describe('checkLoopbackPorts', () => {
  it('uses the defaults when empty', () => {
    expect(checkLoopbackPorts('')).toEqual({ ports: [53682, 53683] })
    expect(checkLoopbackPorts(undefined)).toEqual({ ports: [53682, 53683] })
    expect(checkLoopbackPorts('  ,  ')).toEqual({ ports: [53682, 53683] })
  })

  it('splits on commas, spaces and semicolons, keeping the order', () => {
    expect(checkLoopbackPorts('54100, 53682;53683  60000')).toEqual({ ports: [54100, 53682, 53683, 60000] })
    expect(checkLoopbackPorts([54100, '54101'])).toEqual({ ports: [54100, 54101] })
  })

  it('rejects anything that is not a port from 1024 to 65535', () => {
    for (const bad of ['80', '1023', '65536', '70000', 'abc', '5368x', '-1', '1.5', '0x1000']) {
      expect(checkLoopbackPorts(bad), bad).toHaveProperty('error')
    }
    expect(checkLoopbackPorts('1024, 65535')).toEqual({ ports: [1024, 65535] })
  })

  it('names the entry that is wrong', () => {
    expect(checkLoopbackPorts('53682, 70000')).toEqual({ error: '"70000" isn\'t a usable port (use 1024–65535)' })
  })

  it('rejects duplicates and more than 5 ports', () => {
    expect(checkLoopbackPorts('53682, 53682')).toEqual({ error: 'port 53682 is listed twice' })
    expect(checkLoopbackPorts('50001 50002 50003 50004 50005')).toEqual({ ports: [50001, 50002, 50003, 50004, 50005] })
    expect(checkLoopbackPorts('50001 50002 50003 50004 50005 50006')).toEqual({ error: 'use at most 5 ports' })
  })

  it('builds the redirect URI', () => {
    expect(redirectUriFor(54100)).toBe('http://127.0.0.1:54100/callback')
  })
})

describe('portFailureMessage', () => {
  it('Windows: says reserved, and points at netsh and netstat', () => {
    const m = portFailureMessage(
      [
        { port: 53682, reason: 'denied' },
        { port: 53683, reason: 'in-use' }
      ],
      'win32'
    )
    expect(m).toContain('53682 (reserved by Windows)')
    expect(m).toContain('53683 (in use by another program)')
    expect(m).toContain('netsh interface ipv4 show excludedportrange protocol=tcp')
    // The port to look up is the one a program holds, not the reserved one.
    expect(m).toContain('findstr :53683')
    expect(m).not.toContain('lsof')
    expect(m).toContain('"Callback ports"')
    expect(m).toContain('redirect URIs')
  })

  it('Windows: when every port is reserved, looks up the first', () => {
    const m = portFailureMessage([{ port: 53682, reason: 'denied' }], 'win32')
    expect(m).toContain('findstr :53682')
  })

  it.each(['darwin', 'linux'])('%s: says not allowed, and points at lsof', (platform) => {
    const m = portFailureMessage(
      [
        { port: 53682, reason: 'in-use' },
        { port: 53683, reason: 'denied' }
      ],
      platform
    )
    expect(m).toContain('53682 (in use by another program)')
    expect(m).toContain('53683 (not allowed by the system)')
    expect(m).toContain('lsof -nP -iTCP:53682 -sTCP:LISTEN')
    expect(m).not.toContain('netsh')
    expect(m).not.toContain('Windows')
  })
})

// A server that fails to listen with the given code, as the OS would.
function failing(code: string): Server {
  const s = new EventEmitter() as unknown as Server & EventEmitter
  ;(s as unknown as { listen: () => void }).listen = () => {
    queueMicrotask(() => s.emit('error', Object.assign(new Error(`listen ${code}`), { code })))
  }
  return s
}

describe('listen', () => {
  it('moves on from a port in use (EADDRINUSE) to the next', async () => {
    const holder = createServer()
    await new Promise<void>((r) => holder.listen(0, '127.0.0.1', r))
    const busy = (holder.address() as { port: number }).port
    const probe = createServer()
    await new Promise<void>((r) => probe.listen(0, '127.0.0.1', r))
    const free = (probe.address() as { port: number }).port
    await new Promise<void>((r) => probe.close(() => r()))
    try {
      const got = await listen('source', [busy, free])
      expect(got.port).toBe(free)
      got.server.close()
    } finally {
      holder.close()
    }
  })

  it('moves on from a port the OS refuses (EACCES) to the next', async () => {
    const real = createServer()
    const servers = [failing('EACCES'), real]
    let i = 0
    const probe = createServer()
    await new Promise<void>((r) => probe.listen(0, '127.0.0.1', r))
    const free = (probe.address() as { port: number }).port
    await new Promise<void>((r) => probe.close(() => r()))
    const got = await listen('target', [53682, free], () => servers[i++])
    expect(got.port).toBe(free)
    got.server.close()
  })

  it('fails with the OS-specific message when no port works', async () => {
    const servers = [failing('EACCES'), failing('EADDRINUSE')]
    let i = 0
    const err = await listen('source', [53682, 53683], () => servers[i++]).catch((e: Error) => e)
    expect(err).toBeInstanceOf(Error)
    const m = (err as Error).message
    expect(m.startsWith('source: couldn\'t listen on 127.0.0.1 port 53682 (')).toBe(true)
    expect(m).toContain('53683 (in use by another program)')
    expect(m).toContain('"Callback ports"')
  })

  it('does not hide an error that is not about the port', async () => {
    const err = await listen('source', [53682, 53683], () => failing('EADDRNOTAVAIL')).catch((e: Error) => e)
    expect((err as Error).message).toContain('EADDRNOTAVAIL')
    expect((err as Error).message).not.toContain('Callback ports')
  })
})
