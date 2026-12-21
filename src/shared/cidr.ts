/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

// IPv4 CIDR blocks for the Private Space step of Network Configurations' Set up (NETWORK_GUIDED_SETUP_PLAN.md §4).

// Ranges a CloudHub 2.0 Private Space can't use (MuleSoft docs: "Unusable CIDR blocks").
export const UNUSABLE_SPACE_CIDRS = [
  '0.0.0.0/8',
  '100.64.0.0/10',
  '127.0.0.0/8',
  '169.254.0.0/16',
  '172.17.0.0/16',
  '198.19.0.0/16',
  '224.0.0.0/4'
] as const

const FORM = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\/(\d{1,2})$/

export function parseCidr(v: string): { start: number; prefix: number } | undefined {
  const m = FORM.exec(v.trim())
  if (!m) return undefined
  const octets = m.slice(1, 5).map(Number)
  const prefix = Number(m[5])
  if (octets.some((o) => o > 255) || prefix > 32) return undefined
  return { start: octets.reduce((a, o) => a * 256 + o, 0), prefix }
}

const size = (prefix: number): number => 2 ** (32 - prefix)

export function cidrOverlaps(a: string, b: string): boolean {
  const x = parseCidr(a)
  const y = parseCidr(b)
  if (!x || !y) return false
  const xs = x.start - (x.start % size(x.prefix))
  const ys = y.start - (y.start % size(y.prefix))
  return xs < ys + size(y.prefix) && ys < xs + size(x.prefix)
}

// What's wrong with a Private Space CIDR block, in plain words; [] when it's fine.
export function spaceCidrProblems(v: string): string[] {
  const c = parseCidr(v)
  if (!c) return ['Enter a CIDR block such as 10.0.0.0/22.']
  const problems: string[] = []
  if (c.start % size(c.prefix) !== 0) problems.push(`${v.trim()} isn't the start of its range: use the network address of a /${c.prefix}.`)
  const clash = UNUSABLE_SPACE_CIDRS.filter((u) => cidrOverlaps(v, u))
  if (clash.length) problems.push(`It overlaps ${clash.join(', ')}, which a Private Space can't use.`)
  return problems
}
