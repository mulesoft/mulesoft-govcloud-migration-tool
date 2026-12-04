/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { resolve4 } from 'node:dns/promises'

// Finds the public IPv4 addresses in an API response whose exact field names aren't known
// (CloudHub 1.0 application and load balancer details): every string that is an IPv4 address
// under a key mentioning "ip" or "address", at any depth. Private, loopback and link-local
// addresses are dropped, since only public addresses are allowlisted by other parties.

const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/
const KEY = /ip|address/i
const HOST = /^[a-z0-9.-]+\.anypointdns\.(net|com)$/i

export function isPublicIpv4(s: string): boolean {
  const m = s.match(IPV4)
  if (!m) return false
  const [a, b, c, d] = m.slice(1, 5).map(Number)
  if ([a, b, c, d].some((n) => n > 255)) return false
  if (a === 0 || a === 10 || a === 127 || a >= 224) return false
  if (a === 172 && b >= 16 && b <= 31) return false
  if (a === 192 && b === 168) return false
  if (a === 169 && b === 254) return false
  if (a === 100 && b >= 64 && b <= 127) return false
  return true
}

export function findPublicIps(v: unknown, keyed = false): string[] {
  const out = new Set<string>()
  const walk = (x: unknown, hit: boolean): void => {
    if (typeof x === 'string') {
      if (hit && isPublicIpv4(x.trim())) out.add(x.trim())
    } else if (Array.isArray(x)) x.forEach((y) => walk(y, hit))
    else if (x && typeof x === 'object') for (const [k, y] of Object.entries(x as Record<string, unknown>)) walk(y, hit || KEY.test(k))
  }
  walk(v, keyed)
  return [...out].sort()
}

// Load balancer hostnames (<name>.lb.anypointdns.net) found anywhere in a response.
export function findLbHosts(v: unknown): string[] {
  const out = new Set<string>()
  const walk = (x: unknown): void => {
    if (typeof x === 'string') {
      if (HOST.test(x.trim())) out.add(x.trim().toLowerCase())
    } else if (Array.isArray(x)) x.forEach(walk)
    else if (x && typeof x === 'object') Object.values(x as Record<string, unknown>).forEach(walk)
  }
  walk(v)
  return [...out]
}

export async function resolvePublicIps(host: string): Promise<string[]> {
  try {
    return (await resolve4(host)).filter(isPublicIpv4).sort()
  } catch {
    return []
  }
}
