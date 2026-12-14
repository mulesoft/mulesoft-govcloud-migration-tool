/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

// The loopback ports browser sign-in listens on (WINDOWS_COMPATIBILITY_PLAN.md §2).
// Anypoint matches the redirect URI exactly, port included, so every port used
// here must also be registered on that side's Connected App. Shared so the
// Connect screen, main and the saved settings all apply the same rules.

export const DEFAULT_LOOPBACK_PORTS: readonly number[] = [53682, 53683]
export const MIN_LOOPBACK_PORT = 1024
export const MAX_LOOPBACK_PORT = 65535
export const MAX_LOOPBACK_PORTS = 5

export type PortCheck = { ports: number[] } | { error: string }

// Free text ("53682, 53683  54100") or a list. Empty means the defaults.
export function checkLoopbackPorts(raw: string | readonly unknown[] | undefined | null): PortCheck {
  const parts = Array.isArray(raw)
    ? raw.map((p) => String(p).trim())
    : String(raw ?? '')
        .split(/[\s,;]+/)
        .map((p) => p.trim())
  const entries = parts.filter(Boolean)
  if (entries.length === 0) return { ports: [...DEFAULT_LOOPBACK_PORTS] }

  const ports: number[] = []
  for (const entry of entries) {
    const n = /^\d{1,6}$/.test(entry) ? Number(entry) : NaN
    if (!Number.isInteger(n) || n < MIN_LOOPBACK_PORT || n > MAX_LOOPBACK_PORT) {
      return { error: `"${entry.slice(0, 20)}" isn't a usable port (use ${MIN_LOOPBACK_PORT}–${MAX_LOOPBACK_PORT})` }
    }
    if (ports.includes(n)) return { error: `port ${n} is listed twice` }
    ports.push(n)
  }
  if (ports.length > MAX_LOOPBACK_PORTS) return { error: `use at most ${MAX_LOOPBACK_PORTS} ports` }
  return { ports }
}

export function redirectUriFor(port: number): string {
  return `http://127.0.0.1:${port}/callback`
}

// Why a port could not be used: another program has it, or the OS refuses it
// (on Windows, a range reserved for Hyper-V, WSL2 or Docker).
export type PortFailureReason = 'in-use' | 'denied'
export interface PortFailure {
  port: number
  reason: PortFailureReason
}

// The text shown to the user and written to the log when no port could be used.
// Pure, so it can be tested for each OS.
export function portFailureMessage(failures: readonly PortFailure[], platform: string): string {
  const win = platform === 'win32'
  const why = (f: PortFailure): string =>
    f.reason === 'in-use' ? 'in use by another program' : win ? 'reserved by Windows' : 'not allowed by the system'
  const list = failures.map((f) => `${f.port} (${why(f)})`).join(', ')
  const first = (failures.find((f) => f.reason === 'in-use') ?? failures[0])?.port ?? DEFAULT_LOOPBACK_PORTS[0]
  const checks = win
    ? `run "netsh interface ipv4 show excludedportrange protocol=tcp" to see reserved ranges, and "netstat -ano | findstr :${first}" to see which program uses a port`
    : `run "lsof -nP -iTCP:${first} -sTCP:LISTEN" to see which program uses a port`
  return (
    `couldn't listen on 127.0.0.1 port ${list}. Either free a port (${checks}), ` +
    `or add an available port in "Callback ports" and register http://127.0.0.1:<port>/callback in the Connected App's redirect URIs`
  )
}
