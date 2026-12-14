/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

// Prints the smee.io channel URL (no newline) from Vault govcloud/jenkins/inputs, logging in as AppRole jenkins
// (VAULT_ROLE_ID + /run/secrets/vault_jenkins_secret_id). Exits 1 with a message on stderr (never a value) if it can't.
const fs = require('node:fs');

const addr = (process.env.VAULT_ADDR || 'http://vault:8200').replace(/\/+$/, '');
const roleId = process.env.VAULT_ROLE_ID || 'jenkins';

async function call(method, path, token, body) {
  const res = await fetch(`${addr}/v1/${path}`, {
    method,
    headers: { ...(token ? { 'X-Vault-Token': token } : {}), 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw new Error(`Vault ${method} ${path}: HTTP ${res.status}`);
  return res.json();
}

(async () => {
  let secretId = '';
  try { secretId = fs.readFileSync('/run/secrets/vault_jenkins_secret_id', 'utf8').trim(); } catch { /* reported below */ }
  if (!secretId) throw new Error('/run/secrets/vault_jenkins_secret_id is empty: start with ./up.sh');
  const token = (await call('POST', 'auth/approle/login', null, { role_id: roleId, secret_id: secretId })).auth.client_token;
  let url = '';
  try { url = ((await call('GET', 'govcloud/data/jenkins/inputs', token)).data.data.smee_url || '').trim(); }
  finally { await call('POST', 'auth/token/revoke-self', token).catch(() => {}); }
  if (!url) throw new Error('smee_url is empty: fill govcloud/jenkins/inputs in Vault');
  process.stdout.write(url);
})().catch((e) => { process.stderr.write(`smee: ${e.message}\n`); process.exit(1); });
