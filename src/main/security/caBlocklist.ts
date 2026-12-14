/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import tls from 'tls'
import { createHash, X509Certificate } from 'crypto'
import { session, type Certificate } from 'electron'

// emSign / AAA CA root removal. Electron 44.10.0 and later (Node 24.22.1+, with
// electron/electron#55126) drops these roots from Node's bundled store and rejects the
// compromised intermediates in Node TLS, so the Node chain check is gone. What's left:
// - the Node store filter, because the bundled-store fix doesn't touch NODE_EXTRA_CA_CERTS
//   (corporate CA bundles carry AAA Certificate Services; found on a dev machine);
// - the Chromium check, kept until Chromium's own trust in these roots is confirmed gone.

// SHA-256 certificate fingerprints of the removed roots.
const BLOCKED_ROOTS = new Set([
  '86a1ecba089c4a8d3bbe2734c612ba341d813e043cf9e8a862cd5c57a36bbe6b', // emSign ECC Root CA - G3
  '125609aa301da0a249b97a8239cb6a34216f44dcac9f3954b14292f2e8c8608f', // emSign Root CA - C1
  'bc4d809b15189d78db3e1d8cf4f9726a795da1643ca5f1358e1ddb0edc0d7eb3', // emSign ECC Root CA - C3
  'd7a7a0fb5d7e2731d771e9484ebcdef71d5f0c3e0a2948782bc83ee0ea699ef4' // AAA Certificate Services
])

// SHA-256 of the DER SubjectPublicKeyInfo of the 8 compromised eMudhra intermediates — the same
// list as nodejs/node#66871. Checked on every certificate in a Chromium chain, so a cross-signed
// copy is rejected too.
const BLOCKED_SPKIS = new Set([
  '49dd353dc2b919a3770645117d0e60c16115e7d1bc259eefe734b00ea434fe5f', // EM DV TLS CA - G3C
  '5c0660a2b164910d8ff589c18e14552e9e0ec237dcefe2cb736d41a4811f81a0', // EM EV TLS CA - G3C
  '63ecefee431d49523bc1136c4e72d0206a477086caf606cd5cf025686c109cf8', // EM OV TLS CA - G3C
  '92c063d67e8f14db71d288e11266ffdaf69cbf115f7bab14f3bc2f68d25e0e30', // EM OV CS CA - G3C
  'ebed6475c2c2d80fcb199f3fe8dd6e6b3ce60b77eb15d4e42c3dec0c6f5b5105', // EM DV TLS CA - G3B
  'ec4ffa1ad0ac88081314b7aaffef6a91f97cd57291bb5ba686c5415f5eb4f6b6', // EM OV CS CA - G3B
  '43bffa19d6ef651451f6841e019931e96f6f2eaeff28ab4b6f1ce4576de2717b', // EM OV TLS CA - G3B
  'e0254c7fcdc265e2f0f8a428dabb75ab4ae039b4872d62f5ee57f0877d5a8a41' // EM EV TLS CA - G3B
])

const MAX_CHAIN = 10

export function isBlockedCertificate(cert: X509Certificate): boolean {
  const fingerprint = cert.fingerprint256.replaceAll(':', '').toLowerCase()
  const spki = createHash('sha256').update(cert.publicKey.export({ type: 'spki', format: 'der' })).digest('hex')
  return BLOCKED_ROOTS.has(fingerprint) || BLOCKED_SPKIS.has(spki)
}

// Node side (fetch / https in the main process). Must run before the first TLS connection.
export function applyNodeCaBlocklist(): void {
  // 'default' includes NODE_EXTRA_CA_CERTS, so blocked roots added through it are dropped too.
  tls.setDefaultCACertificates(tls.getCACertificates('default').filter((pem) => !isBlockedCertificate(new X509Certificate(pem))))
}

// Chromium side (renderer and Electron net). Call after app 'ready'.
export function applyChromiumCaBlocklist(): void {
  // -2 rejects, -3 keeps Chromium's own verification result. A certificate that can't be
  // parsed is rejected rather than allowed.
  session.defaultSession.setCertificateVerifyProc((request, callback) => {
    try {
      for (const leaf of [request.validatedCertificate, request.certificate]) {
        let c: Certificate | undefined = leaf
        for (let depth = 0; c && depth < MAX_CHAIN; depth++) {
          if (isBlockedCertificate(new X509Certificate(c.data))) return callback(-2)
          c = c.issuerCert
        }
      }
    } catch {
      return callback(-2)
    }
    callback(-3)
  })
}
