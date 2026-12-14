/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

// cac sync-platform (docs/B1_7_CAC_PLATFORM.md C2) against mocked org APIs. Run: npm test --prefix cac
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import { syncPlatform } from './sync-platform.js';
import { validate } from './validate.js';

const S_ROOT = '73399f19-4966-4ba9-bdca-256afa1158f6', S_MIG = '17984343-d530-4731-a52d-aeb450fab76f', S_OTHER = '11111111-1111-4111-8111-111111111111';
const T_ROOT = '22222222-2222-4222-8222-222222222222', T_MIG = '37b248f7-174b-48fd-985e-3da1c598fb67';
const id = (n) => `${n}0000000-0000-4000-8000-000000000000`;
const CAC = `# top comment
schemaVersion: 2
source:
  controlPlaneUri: https://source.example.com
  rootOrg: { name: Mulesoft-Q3, orgId: ${S_ROOT} }
  businessGroups:
    Migration-BG: { orgId: ${S_MIG} }
target:
  controlPlaneUri: https://target.example.com
  # Per BG: source: when it differs
  businessGroups:
    Migration-BG:
      orgId: ${T_MIG}
      environments:
        Sandbox:
          tier: dev
          defaultSpace: Cloudhub-US-East-2
          spaces:
            Cloudhub-US-East-2: {}
secrets:
  backend: vault
  address: http://vault:8200
  mount: govcloud
`;

// Two orgs; `drift` renames the source Production env and drops Other-BG.
const orgs = (drift = false) => ({
  'https://source.example.com': {
    token: 'src',
    '/accounts/api/me': { user: { organization: { id: S_ROOT, name: 'Mulesoft-Q3' } } },
    [`/accounts/api/organizations/${S_ROOT}/hierarchy`]: { id: S_ROOT, name: 'Mulesoft-Q3', subOrganizations: [
      { id: S_MIG, name: 'Migration-BG', subOrganizations: [] },
      ...(drift ? [] : [{ id: S_OTHER, name: 'Other-BG' }])] },
    [`/accounts/api/organizations/${S_ROOT}/environments`]: { data: [] },
    [`/accounts/api/organizations/${S_MIG}/environments`]: { data: [
      { id: id(1), name: 'Sandbox', type: 'sandbox' }, { id: id(2), name: 'Design', type: 'design' },
      { id: id(3), name: drift ? 'Prod' : 'Production', type: 'production' }] },
    [`/accounts/api/organizations/${S_OTHER}/environments`]: { data: [{ id: id(4), name: 'Dev', type: 'sandbox' }] },
  },
  'https://target.example.com': {
    token: 'tgt',
    // A client-credentials app made in Migration-BG: its root is the top parent.
    '/accounts/api/me': { client: { org_id: T_MIG } },
    [`/accounts/api/organizations/${T_MIG}`]: { id: T_MIG, parentOrganizationIds: [T_ROOT] },
    [`/accounts/api/organizations/${T_ROOT}/hierarchy`]: { id: T_ROOT, name: 'AUTOQ3004', subOrganizations: [{ id: T_MIG, name: 'Migration-BG' }] },
    // The root's list also holds a child's env: it stays with its own BG.
    [`/accounts/api/organizations/${T_ROOT}/environments`]: { data: [{ id: id(5), name: 'Sandbox', type: 'sandbox' },
      { id: id(6), name: 'Sandbox', type: 'sandbox', organizationId: T_MIG }] },
    // QA: no source env has its name.
    [`/accounts/api/organizations/${T_MIG}/environments`]: { data: [{ id: id(6), name: 'Sandbox', type: 'sandbox' }, { id: id(7), name: 'Production', type: 'production' },
      { id: id(10), name: 'QA', type: 'sandbox' }] },
    [`/runtimefabric/api/organizations/${T_ROOT}/targets`]: [{ id: 'cloudhub-us-east-2', name: 'Cloudhub-US-East-2', type: 'shared-space', region: 'us-east-2' }],
    [`/runtimefabric/api/organizations/${T_MIG}/targets`]: [
      { id: 'cloudhub-us-east-2', name: 'Cloudhub-US-East-2', type: 'shared-space', region: 'us-east-2' },
      { id: 'cloudhub-eu-west-1', name: 'Cloudhub-EU-West-1', type: 'shared-space', region: 'eu-west-1', isAvailableForDeployments: false },
      { id: id(8), name: 'ps-prod', type: 'private-space', region: 'us-east-1' },
      { id: id(9), name: 'rtf-1', type: 'runtime-fabric' }],
    [`/runtimefabric/api/organizations/${T_MIG}/privatespaces/${id(8)}`]: { environments: { type: 'production', businessGroups: ['all'] } },
  },
});

const realFetch = globalThis.fetch;
const roots = [];
after(() => { globalThis.fetch = realFetch; roots.forEach((r) => rmSync(r, { recursive: true, force: true })); });
const mock = (o) => {
  globalThis.fetch = async (url, { headers }) => {
    const { origin, pathname } = new URL(url), org = o[origin];
    assert.equal(headers.Authorization, `Bearer ${org.token}`, `token for ${origin}`);
    if (org.deny?.includes(pathname)) return { ok: false, status: 401 };
    const body = org[pathname];
    return body === undefined ? { ok: false, status: 404 } : { ok: true, json: async () => body };
  };
};
const tree = (text) => { const r = mkdtempSync(join(tmpdir(), 'cac-plat-')); roots.push(r); writeFileSync(join(r, 'cac.yaml'), text); return r; };
process.env.SOURCE_TOKEN = 'src';
process.env.TARGET_TOKEN = 'tgt';

test('sync-platform: BGs, envs and spaces from both orgs; people fields kept; E2 defaults; idempotent; drift', async () => {
  mock(orgs());
  const r1 = tree(CAC);
  const { text, report } = await syncPlatform(r1);
  const y = parse(text);

  // Comments and the people-owned fields survive.
  assert.match(text, /^# top comment/);
  assert.match(text, /# Per BG: source: when it differs/);
  const sb = y.target.businessGroups['Migration-BG'].environments.Sandbox;
  assert.deepEqual(sb, { tier: 'dev', defaultSpace: 'Cloudhub-US-East-2', id: id(6), type: 'sandbox',
    spaces: { 'Cloudhub-US-East-2': { id: 'cloudhub-us-east-2', type: 'shared-space', region: 'us-east-2' } } });

  // A new production env: tier prod, approvers TODO; the private space takes production envs only; RTF and an
  // unavailable space are left out.
  const pr = y.target.businessGroups['Migration-BG'].environments.Production;
  assert.equal(pr.tier, 'prod');
  assert.equal(pr.approvers, 'TODO');
  assert.equal(pr.defaultSpace, 'TODO');
  assert.deepEqual(Object.keys(pr.spaces).sort(), ['Cloudhub-US-East-2', 'ps-prod']);
  assert.deepEqual(y.target.rootOrg, { name: 'AUTOQ3004', orgId: T_ROOT });
  // F53: the target root BG has no source BG of its name, so it is not added.
  assert.equal(y.target.businessGroups.AUTOQ3004, undefined);
  assert.ok(report.notes.includes('target: 1 business groups not added, no source business group has their name (add one by hand with source: to bring it in): AUTOQ3004'));
  // Nor an env its source BG has no env of its name for.
  assert.equal(y.target.businessGroups['Migration-BG'].environments.QA, undefined);
  assert.ok(report.notes.includes('target: 1 environments not added, their source business group has no environment of their name (add one by hand with source: to bring it in): Migration-BG/QA'));

  // Source: every BG and env (design skipped), ids and types only.
  assert.deepEqual(Object.keys(y.source.businessGroups).sort(), ['Migration-BG', 'Mulesoft-Q3', 'Other-BG']);
  assert.deepEqual(y.source.businessGroups['Migration-BG'].environments, {
    Sandbox: { id: id(1), type: 'sandbox' }, Production: { id: id(3), type: 'production' } });
  assert.match(text, /Sandbox: \{ id: 10000000-[^}]*type: sandbox \}/);

  // E1: Other-BG is listed but no target env maps it.
  assert.deepEqual(report.unmapped, ['Other-BG/Dev']);
  assert.deepEqual(report.nosource, []);
  assert.ok(report.added.includes('target Migration-BG/Production (production, tier prod, approvers TODO, 2 spaces)'));
  assert.deepEqual(report.changed, []);

  // The result passes validate (TODOs are warnings) and a second run changes nothing.
  const r2 = tree(text);
  assert.deepEqual(validate(r2).errors, []);
  const again = await syncPlatform(r2);
  assert.equal(again.text, text);
  assert.deepEqual([again.report.added, again.report.changed, again.report.gone, again.report.filled], [[], [], [], 0]);

  // A target BG people added with source: is synced although no source BG has its name.
  const mapped = await syncPlatform(tree(CAC.replace('  businessGroups:\n    Migration-BG:\n',
    `  businessGroups:\n    AUTOQ3004: { orgId: ${T_ROOT}, source: Migration-BG }\n    Migration-BG:\n`)));
  assert.deepEqual(Object.keys(parse(mapped.text).target.businessGroups.AUTOQ3004.environments), ['Sandbox']);
  assert.deepEqual(mapped.report.nosource, []);

  // A target env people added with source: is synced (ids, spaces) although no source env has its name.
  const qa = await syncPlatform(tree(CAC.replace('      environments:\n        Sandbox:\n          tier: dev',
    '      environments:\n        QA: { source: Sandbox, tier: dev }\n        Sandbox:\n          tier: dev')));
  assert.equal(parse(qa.text).target.businessGroups['Migration-BG'].environments.QA.id, id(10));
  assert.deepEqual(qa.report.nosource, []);

  // Drift: a renamed env is reported and left alone; a BG the org no longer has is kept and reported gone.
  mock(orgs(true));
  const d = await syncPlatform(r2);
  assert.deepEqual(d.report.renamed, [`source Migration-BG/Production -> Prod (env ${id(3)}): rename it in cac.yaml by hand`]);
  assert.deepEqual(d.report.gone, ['source Other-BG (not in the org; kept)']);
  assert.ok(parse(d.text).source.businessGroups['Other-BG']);
  assert.equal(parse(d.text).source.businessGroups['Migration-BG'].environments.Prod, undefined);
});

test('sync-platform: one side only; a missing token is an error', async () => {
  mock(orgs());
  const r = tree(CAC);
  const { report } = await syncPlatform(r, { sides: ['source'] });
  assert.equal(report.roots.length, 1);
  delete process.env.TARGET_TOKEN;
  await assert.rejects(syncPlatform(r), /TARGET_TOKEN is not set/);
  process.env.TARGET_TOKEN = 'tgt';
});

test('sync-platform: a BG the login gets 401 on is skipped, not gone; a wrong or envless login is an error', async () => {
  mock(orgs());
  const first = (await syncPlatform(tree(CAC))).text;
  const o = orgs();
  o['https://source.example.com'].deny = [`/accounts/api/organizations/${S_OTHER}/environments`];
  mock(o);
  const fresh = await syncPlatform(tree(CAC));
  assert.ok(fresh.report.notes.includes(`source org Other-BG ${S_OTHER}: HTTP 401, skipped (the login has no access)`));
  assert.equal(parse(fresh.text).source.businessGroups['Other-BG'], undefined);

  // On a cac.yaml that has it: Other-BG is kept and noted, not gone.
  const d = await syncPlatform(tree(first));
  assert.deepEqual(d.report.gone, []);
  assert.ok(parse(d.text).source.businessGroups['Other-BG'].environments.Dev);
  assert.ok(d.report.notes.includes('source Other-BG: not read (the login has no access); kept'));
  assert.equal(d.text, first);

  // A login for another org than cac.yaml's rootOrg; a login that can read no BG at all.
  o['https://source.example.com']['/accounts/api/me'] = { user: { organization: { id: S_OTHER, name: 'Other-BG' } } };
  await assert.rejects(syncPlatform(tree(CAC), { sides: ['source'] }), /the login is for org 11111111-.* but cac.yaml rootOrg is 73399f19/);
  const t = o['https://target.example.com'];
  t.deny = [`/accounts/api/organizations/${T_ROOT}/environments`, `/accounts/api/organizations/${T_MIG}/environments`];
  await assert.rejects(syncPlatform(tree(CAC), { sides: ['target'] }), /the login can read no business group \(AUTOQ3004: HTTP 401, Migration-BG: HTTP 401\)/);
  // A hierarchy the login can't read fails the run (the first live run: the app had no scope on the root).
  t.deny = [`/accounts/api/organizations/${T_ROOT}/hierarchy`];
  await assert.rejects(syncPlatform(tree(CAC), { sides: ['target'] }), /target \(TARGET_TOKEN\): GET .*hierarchy: HTTP 401/);
});

test('sync-platform: a saved read applies without tokens or API calls (cac/sync Branches + PRs)', async () => {
  mock(orgs());
  const first = await syncPlatform(tree(CAC));
  const saved = JSON.parse(JSON.stringify(first.orgs));
  const { SOURCE_TOKEN, TARGET_TOKEN } = process.env;
  delete process.env.SOURCE_TOKEN; delete process.env.TARGET_TOKEN;
  globalThis.fetch = () => { throw new Error('no API call expected'); };
  try {
    const again = await syncPlatform(tree(CAC), { orgs: saved });
    assert.equal(again.text, first.text);
  } finally {
    Object.assign(process.env, { SOURCE_TOKEN, TARGET_TOKEN });
  }
});
