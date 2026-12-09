/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { beforeEach, describe, expect, it, vi } from 'vitest'

const dns = vi.hoisted(() => ({ resolve4: vi.fn() }))
vi.mock('node:dns/promises', () => ({ resolve4: dns.resolve4 }))

import { findLbHosts, findPublicIps, isPublicIpv4, resolvePublicIps } from '../addresses'

describe('isPublicIpv4', () => {
  it.each(['8.8.8.8', '52.1.2.3', '172.15.0.1', '172.32.0.1', '192.169.0.1', '100.63.0.1', '100.128.0.1', '169.253.1.1', '223.255.255.255'])(
    'treats %s as public',
    (ip) => expect(isPublicIpv4(ip)).toBe(true)
  )

  it.each([
    ['this network', '0.1.2.3'],
    ['10/8', '10.0.0.1'],
    ['loopback', '127.0.0.1'],
    ['172.16/12 low', '172.16.0.1'],
    ['172.16/12 high', '172.31.255.255'],
    ['192.168/16', '192.168.1.1'],
    ['link-local', '169.254.169.254'],
    ['CGNAT low', '100.64.0.1'],
    ['CGNAT high', '100.127.255.255'],
    ['multicast', '224.0.0.1'],
    ['reserved', '255.255.255.255']
  ])('treats %s (%s) as not public', (_label, ip) => expect(isPublicIpv4(ip)).toBe(false))

  it.each(['', 'not-an-ip', '1.2.3', '1.2.3.4.5', '256.1.1.1', '1.2.3.999', '8.8.8.8/32', ' 8.8.8.8', '::1'])('rejects malformed %j', (s) =>
    expect(isPublicIpv4(s)).toBe(false)
  )
})

describe('findPublicIps', () => {
  it('finds addresses under keys that mention ip or address, at any depth', () => {
    const response = {
      name: 'app-1',
      staticIps: ['52.1.1.1', '10.0.0.5'],
      networking: { publicAddress: '34.2.2.2', nested: [{ ipAddresses: ['35.3.3.3'] }] }
    }
    expect(findPublicIps(response)).toEqual(['34.2.2.2', '35.3.3.3', '52.1.1.1'])
  })

  it('ignores public-looking addresses under unrelated keys', () => {
    expect(findPublicIps({ name: '8.8.8.8', port: '4.4.4.4' })).toEqual([])
  })

  it('drops private, loopback and link-local addresses', () => {
    expect(findPublicIps({ ips: ['10.1.1.1', '127.0.0.1', '192.168.0.9', '169.254.0.1', '8.8.4.4'] })).toEqual(['8.8.4.4'])
  })

  it('removes duplicates and trims whitespace', () => {
    expect(findPublicIps({ ips: ['8.8.8.8', ' 8.8.8.8 ', '8.8.8.8'] })).toEqual(['8.8.8.8'])
  })

  it('treats the whole value as keyed when asked to', () => {
    expect(findPublicIps(['8.8.8.8', { x: '1.1.1.1' }], true)).toEqual(['1.1.1.1', '8.8.8.8'])
    expect(findPublicIps(['8.8.8.8', { x: '1.1.1.1' }])).toEqual([])
  })

  it('copes with null, primitives and empty input', () => {
    expect(findPublicIps(null)).toEqual([])
    expect(findPublicIps(undefined)).toEqual([])
    expect(findPublicIps(42)).toEqual([])
    expect(findPublicIps({})).toEqual([])
  })
})

describe('findLbHosts', () => {
  it('finds load balancer hostnames anywhere and lower-cases them', () => {
    const response = {
      a: 'my-lb.lb.anypointdns.net',
      b: ['Other.LB.ANYPOINTDNS.COM ', 'example.com'],
      c: { d: { e: 'deep.lb.anypointdns.net' } }
    }
    expect(findLbHosts(response)).toEqual(['my-lb.lb.anypointdns.net', 'other.lb.anypointdns.com', 'deep.lb.anypointdns.net'])
  })

  it('ignores other hosts and hosts embedded in longer text', () => {
    expect(findLbHosts({ a: 'https://my-lb.lb.anypointdns.net/path', b: 'evil.anypointdns.org', c: 'anypointdns.net' })).toEqual([])
  })

  it('returns each host once', () => {
    expect(findLbHosts(['x.lb.anypointdns.net', { y: 'x.lb.anypointdns.net' }])).toEqual(['x.lb.anypointdns.net'])
  })
})

describe('resolvePublicIps', () => {
  // braces matter: a function returned from a hook is run as its teardown
  beforeEach(() => {
    dns.resolve4.mockReset()
  })

  it('returns the sorted public addresses only', async () => {
    dns.resolve4.mockResolvedValue(['52.9.9.9', '10.0.0.1', '34.1.1.1'])
    await expect(resolvePublicIps('x.lb.anypointdns.net')).resolves.toEqual(['34.1.1.1', '52.9.9.9'])
    expect(dns.resolve4).toHaveBeenCalledWith('x.lb.anypointdns.net')
  })

  it('returns an empty list when the lookup fails', async () => {
    dns.resolve4.mockImplementation(async () => {
      throw new Error('ENOTFOUND')
    })
    await expect(resolvePublicIps('missing.example')).resolves.toEqual([])
  })
})
