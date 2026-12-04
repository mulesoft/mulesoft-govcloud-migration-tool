/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

// Certificate and private key the operator supplies for a Private Space TLS context. The source
// API never returns key material (its keyStore has only cn, san and expiry), so the files are
// read in the main process, held in memory for this session only, and sent once to the target.
// They are never written to disk, the database, a log, or the renderer (which sees file names).

export interface TlsMaterial {
  certPem: string
  keyPem: string
  certFileName: string
  keyFileName: string
}

const store = new Map<string, TlsMaterial>()
const keyOf = (waveId: number, objectId: string): string => `${waveId}\u0000${objectId}`

export const setTlsMaterial = (waveId: number, objectId: string, m: TlsMaterial): void => void store.set(keyOf(waveId, objectId), m)
export const getTlsMaterial = (waveId: number, objectId: string): TlsMaterial | undefined => store.get(keyOf(waveId, objectId))
export const clearTlsMaterial = (waveId: number, objectId: string): boolean => store.delete(keyOf(waveId, objectId))
export const tlsFileNames = (waveId: number): Record<string, { certFileName: string; keyFileName: string }> => {
  const out: Record<string, { certFileName: string; keyFileName: string }> = {}
  for (const [k, m] of store) {
    const [w, id] = k.split('\u0000')
    if (Number(w) === waveId) out[id] = { certFileName: m.certFileName, keyFileName: m.keyFileName }
  }
  return out
}

const CERT_BLOCK = /-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/
const KEY_BLOCK = /-----BEGIN (?:RSA |EC )?PRIVATE KEY-----[\s\S]+?-----END (?:RSA |EC )?PRIVATE KEY-----/

// Returns the problem with the pair, or undefined when both look usable. Only the PEM framing is checked
// here; the target validates the pair itself. An encrypted key can't be used (no passphrase is sent).
export function checkPem(certPem: string, keyPem: string): string | undefined {
  if (!CERT_BLOCK.test(certPem)) return 'The certificate file has no PEM certificate (-----BEGIN CERTIFICATE-----).'
  if (/BEGIN ENCRYPTED PRIVATE KEY|Proc-Type:\s*4,ENCRYPTED/.test(keyPem)) return 'The private key is encrypted; remove the passphrase first (the target takes an unencrypted PEM key).'
  if (!KEY_BLOCK.test(keyPem)) return 'The key file has no PEM private key (-----BEGIN PRIVATE KEY-----).'
  if (CERT_BLOCK.test(keyPem) && !KEY_BLOCK.test(certPem) && !CERT_BLOCK.test(certPem)) return 'The files look swapped.'
  return undefined
}

// A context name for the target from the source certificate name: letters, digits, '-' and '_'.
export function tlsContextName(sourceName: string): string {
  const s = sourceName.replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60)
  return s || 'tls-context'
}
