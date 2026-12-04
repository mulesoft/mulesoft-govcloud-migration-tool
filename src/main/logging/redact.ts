/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { SENSITIVE_FIELDS } from '../apiManager/policyTemplates/sensitiveFields'

// Redaction of log text (RUN_LOGS_PLAN.md §2.4). Runs in main on every entry
// before it is sent live, stored or exported, so a secret never reaches the
// renderer, the database or an export file.

const BASE_KEYS = [
  'password',
  'passwd',
  'client_secret',
  'clientSecret',
  'secret',
  'authorization',
  'access_token',
  'accessToken',
  'refresh_token',
  'refreshToken',
  'id_token',
  'code_verifier',
  'token',
  'cookie',
  'set-cookie',
  'api_key',
  'apiKey',
  'x-api-key',
  'private_key',
  'privateKey'
]

// Plus the leaf names of every security:sensitive policy field (e.g. ldapServerUserPassword, textKey).
const KEYS = [...new Set([...BASE_KEYS, ...Object.values(SENSITIVE_FIELDS).flat().map((f) => f.split('.').pop() ?? f)])]
const KEY_ALT = KEYS.map((k) => k.replace(/[-]/g, '\\-')).join('|')

// "key": "value" / "key": 123 — also inside an escaped JSON string (\"key\":\"value\").
const JSON_PAIR = new RegExp(
  `(\\\\?"(?:${KEY_ALT})\\\\?"\\s*:\\s*)(\\\\"(?:[^"\\\\]|\\\\(?!"))*\\\\"|"(?:[^"\\\\]|\\\\.)*"|[^,}\\]\\s]+)`,
  'gi'
)
// key=value in query strings and form bodies.
const KV_PAIR = new RegExp(`(^|[?&;\\s,])((?:${KEY_ALT})=)([^&\\s"',;]+)`, 'gi')
// Credentials only: a Bearer token, or Basic base64 (has a digit, + / or =), so "Basic auth" in prose stays.
const AUTH_HEADER = /\b(Bearer)\s+[A-Za-z0-9\-._~+/]{8,}=*|\b(Basic)\s+(?=[A-Za-z0-9+/]*[0-9+/=])[A-Za-z0-9+/]{8,}=*/g
const URL_RE = /https?:\/\/[^\s"'<>]+/gi
// Query parameters that make a URL a signed (credential-bearing) link.
const SIGNED_PARAM = /[?&](X-Amz-[^=&]*|Signature|sig|se|sp|Expires|Policy|Key-Pair-Id|token|access_token)=/i

// Exact secret values seen in main (login client secrets/passwords, access tokens).
// In memory only; never logged, stored or sent.
const secrets = new Set<string>()

export function registerSecret(...values: (string | undefined | null)[]): void {
  for (const v of values) if (v && v.length >= 4) secrets.add(v)
}

export function redact(text: string): string {
  let out = text
  for (const s of secrets) if (out.includes(s)) out = out.split(s).join('***')
  out = out.replace(URL_RE, (url) => (SIGNED_PARAM.test(url) ? `${url.split('?')[0]}?***` : url))
  out = out.replace(AUTH_HEADER, (_m, bearer?: string, basic?: string) => `${bearer ?? basic} ***`)
  out = out.replace(JSON_PAIR, (_m, key: string, value: string) => {
    const q = value.startsWith('\\"') ? '\\"' : value.startsWith('"') ? '"' : ''
    return `${key}${q}***${q}`
  })
  out = out.replace(KV_PAIR, '$1$2***')
  return out
}

// A path for the path column: no query string, redacted.
export function cleanPath(path: string): string {
  return redact(path.split('?')[0])
}
