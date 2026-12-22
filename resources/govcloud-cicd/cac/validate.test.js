/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

// V1 rules (docs/V1_VERSIONING.md §6-7) and the B5 CAC rules / commands (docs/B5_GLOBAL_JOBS.md §5-6) on a throwaway
// CAC tree. Run: npm test --prefix cac (needs bash + jq for next-release).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parse, stringify } from 'yaml';
import { validate } from './validate.js';
import { deployConfig, listJobs, lookup, vaultPlan } from './deploy-config.js';
import { seedTarget } from './seed-target.js';
import { sourceScope } from './platform.js';

const ORG = '37b248f7-174b-48fd-985e-3da1c598fb67';
const GIT = { url: 'https://github.com/o/clinical-read-api', deployBranch: 'govcloud-deploy', migrationBranch: 'govcloud-migration' };

const SPACE = 'Cloudhub-US-East-2';
// cac.yaml v2: the same envs (each with SPACE unless it sets spaces) under every target BG.
const withSpaces = (envs) => Object.fromEntries(Object.entries(envs).map(([n, e]) => [n, { spaces: { [SPACE]: {} }, ...e }]));
const cac = (envs, bgs = { 'Migration-BG': ORG }) => ({
  schemaVersion: 2,
  source: { controlPlaneUri: 'https://anypoint.mulesoft.com', orgIds: ['17984343-d530-4731-a52d-aeb450fab76f'] },
  target: {
    controlPlaneUri: 'https://anypoint.mulesoft.com',
    businessGroups: Object.fromEntries(Object.entries(bgs).map(([n, orgId]) => [n, { orgId, environments: withSpaces(envs) }])),
  },
  secrets: { backend: 'vault', address: 'http://vault:8200', mount: 'govcloud' },
});
const app = (env, extra = {}) => ({
  schemaVersion: 1, app: 'clinical-read-api', source: null, git: { ...GIT },
  target: { businessGroup: 'Migration-BG', orgId: ORG, environment: env, space: SPACE, applicationName: 'clinical-read-api-impl' },
  size: { replicas: 1, vCores: 0.1 }, properties: {}, secureProperties: { keys: [], shared: [] },
  ...extra,
});

const roots = [];
after(() => roots.forEach((r) => rmSync(r, { recursive: true, force: true })));

// Writes cac.yaml + one app.yaml per env (key = env name, or a target/<bg>/<env>/<app> path); returns validate()'s
// result, a deploy-config reader and the root.
function check(envs, apps, { owners, doc = cac(envs) } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'cac-test-'));
  roots.push(root);
  writeFileSync(join(root, 'cac.yaml'), stringify(doc));
  if (owners !== undefined) writeFileSync(join(root, 'CODEOWNERS'), owners);
  for (const [key, d] of Object.entries(apps)) {
    const dir = join(root, key.startsWith('target/') ? key : join('target', 'migration-bg', key.toLowerCase(), 'clinical-read-api'));
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'app.yaml'), stringify(d));
  }
  const { errors, warnings } = validate(root);
  return { root, errors, warnings, cfg: (env) => deployConfig(root, `target/migration-bg/${env}/clinical-read-api`) };
}
const has = (list, m) => assert.ok(list.some((x) => x.includes(m)), `${m}\n${list.join('\n')}`);
const ENVS = { Sandbox: { tier: 'dev' }, Production: { tier: 'prod', approvers: ['admin'] } };
const PINNED = { artifact: { version: '1.0.12', runtimeVersion: '4.9.23:4-java17' } };

test('dev (snapshot or no pin) and pinned stable prod pass', () => {
  const { errors, cfg } = check(ENVS, {
    Sandbox: app('Sandbox', { artifact: { version: '1.0.12-SNAPSHOT-20261102065413' } }),
    Production: app('Production', PINNED),
  });
  assert.deepEqual(errors, []);
  const p = cfg('production');
  assert.equal(p.environments[0].tier, 'prod');
  assert.equal(p.environments[0].runtimeVersion, '4.9.23:4-java17');
  assert.deepEqual(p.environments[0].approvers, ['admin']);
  assert.equal(p.artifact.version, '1.0.12');
});

test('deploy-config carries the Exchange fields for the migration assistant (G3)', () => {
  const doc = cac(ENVS), SRC = '17984343-d530-4731-a52d-aeb450fab76f';
  doc.source.exchangeHosts = ['old.example.com'];
  // orgIds = root + every source BG + the extra list. orgMap: a source BG no target BG maps is left out (the assistant
  // uses the app's org).
  const OTHER = '22222222-2222-4222-8222-222222222222', ROOT = '33333333-3333-4333-8333-333333333333';
  doc.source.rootOrg = { name: 'Root', orgId: ROOT };
  doc.source.businessGroups = { 'Migration-BG': { orgId: SRC }, Other: { orgId: OTHER } };
  doc.target.exchangeMavenUrl = 'https://maven.anypoint.mulesoft.com/api/v3/maven';
  const c = check(ENVS, { Sandbox: app('Sandbox') }, { doc }).cfg('sandbox');
  assert.deepEqual(c.source, { orgIds: [ROOT, SRC, OTHER], exchangeHosts: ['old.example.com'], orgMap: { [SRC]: ORG } });
  assert.equal(c.target.exchangeMavenUrl, 'https://maven.anypoint.mulesoft.com/api/v3/maven');
  const bare = check(ENVS, { Sandbox: app('Sandbox') }).cfg('sandbox');
  assert.deepEqual([bare.source.exchangeHosts, bare.source.orgMap, bare.target.exchangeMavenUrl], [[], {}, null]);
  // A target BG maps a source BG of another name with source:.
  const renamed = cac(ENVS, { 'New-BG': ORG });
  renamed.source.businessGroups = { 'Old-BG': { orgId: SRC } };
  renamed.target.businessGroups['New-BG'].source = 'Old-BG';
  const at = { ...app('Sandbox'), target: { ...app('Sandbox').target, businessGroup: 'New-BG' } };
  const r = check(ENVS, { 'target/new-bg/sandbox/clinical-read-api': at }, { doc: renamed });
  assert.deepEqual(r.errors, []);
  assert.deepEqual(deployConfig(r.root, 'target/new-bg/sandbox/clinical-read-api').source.orgMap, { [SRC]: ORG });
});

test('prod rejects a snapshot, a missing version and a missing runtime pin', () => {
  const snap = check(ENVS, { Production: app('Production', { artifact: { version: '1.0.12-SNAPSHOT-20261102065413', runtimeVersion: '4.9.23:4-java17' } }) }).errors;
  assert.ok(snap.some((e) => e.includes('is a snapshot')), snap.join('\n'));
  const none = check(ENVS, { Production: app('Production') }).errors;
  assert.ok(none.some((e) => e.includes('artifact.version is required')), none.join('\n'));
  assert.ok(none.some((e) => e.includes('artifact.runtimeVersion is required')), none.join('\n'));
});

test('uat follows the prod rules, without approvers', () => {
  const e = check({ UAT: { tier: 'uat' } }, { UAT: app('UAT', { artifact: { version: '1.0.12' } }) }).errors;
  assert.deepEqual(e.filter((x) => !x.includes('runtimeVersion is required')), []);
  assert.ok(e.some((x) => x.includes('runtimeVersion is required')));
});

test('cac.yaml: tier required, prod needs approvers, every target env must be listed', () => {
  const e = check({ Sandbox: {}, Production: { tier: 'prod' } }, { Sandbox: app('Sandbox'), Production: app('Production', PINNED) }).errors;
  assert.ok(e.some((x) => x.includes('Sandbox.tier must be one of')), e.join('\n'));
  assert.ok(e.some((x) => x.includes('Production.approvers is required')), e.join('\n'));
  const missing = check({ Sandbox: { tier: 'dev' } }, { Sandbox: app('Sandbox'), Production: app('Production', PINNED) }).errors;
  assert.ok(missing.some((x) => x.includes('no target.businessGroups.Migration-BG.environments.Production')), missing.join('\n'));
});

test('cac.yaml v2: envs per BG, spaces, TODO tier and approvers, v1 refused', () => {
  const B = '44444444-4444-4444-8444-444444444444';
  const doc = cac(ENVS, { 'Migration-BG': ORG, 'Other-BG': B });
  // The same env name, another tier in another BG.
  doc.target.businessGroups['Other-BG'].environments.Production = { tier: 'uat', spaces: { 'ps-east': { id: B } }, defaultSpace: 'ps-east' };
  const other = { ...app('Production', PINNED), target: { ...app('Production').target, businessGroup: 'Other-BG', orgId: B, space: 'ps-east' }, git: { ...GIT, url: 'https://github.com/o/other' } };
  const r = check(ENVS, { Production: app('Production', PINNED), 'target/other-bg/production/clinical-read-api': other }, { doc });
  assert.deepEqual(r.errors, []);
  assert.equal(r.cfg('production').environments[0].tier, 'prod');
  assert.equal(deployConfig(r.root, 'target/other-bg/production/clinical-read-api').environments[0].tier, 'uat');
  assert.deepEqual(vaultPlan(r.root).envs.map((e) => [e.name, e.tier]), [['migration-bg-production', 'prod'], ['other-bg-production', 'uat']]);

  // A space the env doesn't list, a defaultSpace outside its spaces, no spaces map.
  has(check(ENVS, { Sandbox: app('Sandbox', { target: { ...app('Sandbox').target, space: 'ps-west' } }) }).errors,
    "target.space 'ps-west' is not in cac.yaml target.businessGroups.Migration-BG.environments.Sandbox.spaces");
  has(check({ Sandbox: { tier: 'dev', defaultSpace: 'ps-west' } }, {}).errors, "Sandbox.defaultSpace 'ps-west' is not in its spaces");
  has(check({ Sandbox: { tier: 'dev', spaces: null } }, {}).errors, 'Sandbox.spaces must map the spaces');

  // TODO tier (E2): a warning, and no deploy job; TODO approvers: a warning, and the prod deploy gets none.
  const t = check({ Sandbox: { tier: 'TODO' }, Production: { tier: 'prod', approvers: 'TODO', type: 'production' } }, { Sandbox: app('Sandbox'), Production: app('Production', PINNED) });
  assert.deepEqual(t.errors, []);
  has(t.warnings, 'environments.Sandbox.tier is TODO');
  has(t.warnings, 'environments.Production.approvers is TODO');
  assert.deepEqual(listJobs(t.root).skipped, ['target/migration-bg/sandbox/clinical-read-api (no tier, or TODO, in cac.yaml: no deploy job lists it)']);
  assert.deepEqual(t.cfg('production').environments[0].approvers, []);
  has(check({ Production: { tier: 'dev', type: 'production' } }, {}).warnings, 'Production is a production env with tier dev');

  // Mappings that point nowhere; ids that aren't ids.
  const bad = cac(ENVS);
  bad.source.businessGroups = { 'Migration-BG': { orgId: ORG, environments: { Sandbox: { id: 'x' } } } };
  bad.target.businessGroups['Migration-BG'].environments.Sandbox.source = 'Dev';
  bad.target.businessGroups['Migration-BG'].source = 'Migration-BG';
  const b2 = cac(ENVS);
  b2.target.businessGroups['Migration-BG'].source = 'Nope';
  const be = [...check(ENVS, {}, { doc: bad }).errors, ...check(ENVS, {}, { doc: b2 }).errors];
  has(be, "environments.Sandbox.source 'Dev' is not in source.businessGroups.Migration-BG.environments");
  has(be, 'source.businessGroups.Migration-BG.environments.Sandbox.id is not an id');
  has(be, "target.businessGroups.Migration-BG.source 'Nope' is not in source.businessGroups");

  // A v1 file.
  const v1 = { ...cac(ENVS), schemaVersion: 1 };
  v1.target = { ...v1.target, environments: ENVS };
  const e1 = check(ENVS, {}, { doc: v1 }).errors;
  has(e1, 'schemaVersion must be 2');
  has(e1, 'target.environments is v1');
});

test('seed-target, sync scope and branches follow source: mappings', () => {
  const root = mkdtempSync(join(tmpdir(), 'cac-test-'));
  roots.push(root);
  const SRC = '17984343-d530-4731-a52d-aeb450fab76f';
  const doc = cac({ Dev: { tier: 'dev', source: 'Sandbox', defaultSpace: SPACE } }, { 'New-BG': ORG });
  doc.source.businessGroups = { 'Old-BG': { orgId: SRC }, Unused: { orgId: '55555555-5555-4555-8555-555555555555' } };
  doc.target.businessGroups['New-BG'].source = 'Old-BG';
  writeFileSync(join(root, 'cac.yaml'), stringify(doc));
  const src = (env, a) => {
    const d = join(root, 'source', 'old-bg', env.toLowerCase(), a);
    mkdirSync(d, { recursive: true });
    writeFileSync(join(d, 'app.yaml'), stringify({ schemaVersion: 1, app: a, businessGroup: 'Old-BG', environment: env, platform: 'cloudhub1',
      runtimeLine: { releaseChannel: 'LTS', javaVersion: '17' }, size: { workers: 1, vCores: 0.1 }, properties: { 'api.instance.id': '63' }, secureProperties: ['encryption.key'], flaggedProperties: [] }));
  };
  src('Sandbox', 'orders-impl');
  src('Other', 'orders-impl');

  assert.deepEqual([...sourceScope(doc)].map(([bg, envs]) => [bg, [...envs]]), [['Old-BG', ['Sandbox']]]);
  const r = seedTarget(root);
  assert.deepEqual(r.added, ['target/new-bg/dev/orders-impl']);
  assert.deepEqual(r.skipped, ['source/old-bg/other/orders-impl (no target env in cac.yaml maps source Old-BG / Other)']);
  assert.deepEqual(r.todo, ['target/new-bg/dev/orders-impl: properties.api.instance.id']);
  const t = parse(readFileSync(join(root, 'target/new-bg/dev/orders-impl/app.yaml'), 'utf8'));
  assert.deepEqual(t.target, { businessGroup: 'New-BG', orgId: ORG, environment: 'Dev', space: SPACE, applicationName: 'orders-impl' });
  assert.equal(t.source, 'source/old-bg/sandbox/orders-impl');
  assert.deepEqual(seedTarget(root).existing, ['target/new-bg/dev/orders-impl']);
  assert.deepEqual(validate(root).errors, []);

  const cli = join(dirname(fileURLToPath(import.meta.url)), 'cli.js');
  const out = execFileSync(process.execPath, [cli, 'branches', root, 'source/old-bg/sandbox/orders-impl/app.yaml', 'target/new-bg/dev/orders-impl/app.yaml']).toString();
  assert.equal(out, 'cac/new-bg/orders-impl source/old-bg/sandbox/orders-impl/app.yaml\ncac/new-bg/orders-impl target/new-bg/dev/orders-impl/app.yaml\n');
});

test('git settings must match in every env file of the app', () => {
  const e = check(ENVS, { Sandbox: app('Sandbox'), Production: app('Production', { ...PINNED, git: { ...GIT, deployBranch: 'govcloud-deploy-production' } }) }).errors;
  assert.ok(e.some((x) => x.includes('differ between')), e.join('\n'));
  const p = check(ENVS, { Sandbox: app('Sandbox'), Production: app('Production', { ...PINNED, git: { ...GIT, branchPrefix: 'feature/' } }) });
  assert.ok(p.errors.some((x) => x.includes('differ between')), p.errors.join('\n'));
  assert.equal(p.cfg('sandbox').git.branchPrefix, 'govcloud-');
  assert.equal(p.cfg('production').git.branchPrefix, 'feature/');
});

test('sourceFrozen must be a boolean', () => {
  assert.deepEqual(check(ENVS, { Sandbox: app('Sandbox', { sourceFrozen: true }) }).errors, []);
  const e = check(ENVS, { Sandbox: app('Sandbox', { sourceFrozen: 'yes' }) }).errors;
  assert.ok(e.some((x) => x.includes('sourceFrozen must be true or false')), e.join('\n'));
});

test('bad artifact values', () => {
  const e = check(ENVS, { Sandbox: app('Sandbox', { artifact: { assetId: 'bad id', version: '1.0', runtimeVersion: 'latest' } }) }).errors;
  for (const m of ['artifact.assetId', "artifact.version '1.0'", "artifact.runtimeVersion 'latest'"]) assert.ok(e.some((x) => x.includes(m)), `${m}\n${e.join('\n')}`);
});

test('secureProperties: names only, keys and shared lists, no overlap', () => {
  const ok = check(ENVS, { Sandbox: app('Sandbox', { secureProperties: { keys: ['encryption.key'], shared: ['anypoint.platform.client_id'] } }) });
  assert.deepEqual(ok.errors, []);
  const s = ok.cfg('sandbox');
  assert.deepEqual(s.environments[0].secureKeys, ['encryption.key']);
  assert.deepEqual(s.environments[0].sharedSecure, ['anypoint.platform.client_id']);
  assert.deepEqual(s.vault, { path: 'migration-bg-sandbox/clinical-read-api', shared: 'migration-bg-sandbox/_shared', role: 'migration-bg-sandbox' });
  assert.deepEqual(s.secrets, { backend: 'vault', address: 'http://vault:8200', mount: 'govcloud' });

  const old = check(ENVS, { Sandbox: app('Sandbox', { secureProperties: { credentialId: 'secure-properties', keys: ['encryption.key'], shared: { 'a.b': { credentialId: 'x', field: 'username' } } } }) }).errors;
  has(old, 'secureProperties.credentialId is removed');
  has(old, 'secureProperties.shared must be a list of property names; {credentialId, field} is removed');
  const bad = check(ENVS, { Sandbox: app('Sandbox', { properties: { 'http.port': '8081' }, secureProperties: { keys: ['a b'], shared: ['x', 'http.port'], extra: 1 } }) }).errors;
  has(bad, 'secureProperties.keys must be a list of property names');
  has(bad, "'http.port' is set more than once");
  has(bad, 'secureProperties.extra is not a field');
  has(check(ENVS, { Sandbox: app('Sandbox', { secureProperties: { keys: ['k'], shared: ['k'] } }) }).errors, "'k' is set more than once");
  has(check(ENVS, { Sandbox: app('Sandbox', { secureProperties: ['k'] }) }).errors, 'secureProperties must be a map');
});

test('cac.yaml secrets block', () => {
  const doc = cac(ENVS);
  has(check(ENVS, { Sandbox: app('Sandbox') }, { doc: { ...doc, secrets: undefined } }).errors, 'secrets.backend must be vault');
  const e = check(ENVS, { Sandbox: app('Sandbox') }, { doc: { ...doc, secrets: { backend: 'aws', address: 'vault:8200', mount: 'Gov/Cloud' } } }).errors;
  for (const m of ['secrets.backend', 'secrets.address', 'secrets.mount']) has(e, m);
});

test('a repo: folders of any name, one file per env, one git block; unique, free Vault names; lower-case folders', () => {
  const other = { ...app('Sandbox'), app: 'other-api' };
  has(check(ENVS, { Sandbox: app('Sandbox'), 'target/migration-bg/sandbox/other-api': other }).errors,
    'deployed to migration-bg/sandbox by target/migration-bg/sandbox/clinical-read-api, target/migration-bg/sandbox/other-api: one file per env for a repo');
  const own = { ...other, git: { ...GIT, url: 'https://github.com/o/other-api' } };
  assert.deepEqual(check(ENVS, { Sandbox: app('Sandbox'), 'target/migration-bg/sandbox/other-api': own }).errors, []);
  // F58: the same codebase under another name in another env (CloudHub 1.0 names are unique).
  const prodTwin = { ...app('Production', PINNED), app: 'clinical-read-prod-api' };
  assert.deepEqual(check(ENVS, { Sandbox: app('Sandbox'), 'target/migration-bg/production/clinical-read-prod-api': prodTwin }).errors, []);
  const drift = { ...prodTwin, git: { ...GIT, deployBranch: 'main' } };
  has(check(ENVS, { Sandbox: app('Sandbox'), 'target/migration-bg/production/clinical-read-prod-api': drift }).errors, 'one repo is built by one release job');

  // BG a-b + env c and BG a + env b-c both become a-b-c.
  const at = (bg, env) => ({ ...app('Sandbox'), target: { ...app('Sandbox').target, businessGroup: bg, environment: env } });
  const envs = { c: { tier: 'dev' }, 'b-c': { tier: 'dev' } };
  const doc = cac(envs, { 'a-b': ORG, a: ORG });
  const twin = check(envs, {
    'target/a-b/c/clinical-read-api': at('a-b', 'c'),
    'target/a/b-c/other-api': { ...at('a', 'b-c'), app: 'other-api', git: { ...GIT, url: 'https://github.com/o/other-api' } },
  }, { doc }).errors;
  has(twin, "both become the Vault name 'a-b-c'");
  const admin = { apply: { tier: 'dev' } };
  const adminDoc = cac(admin, { cac: ORG });
  has(check(admin, { 'target/cac/apply/clinical-read-api': at('cac', 'apply') }, { doc: adminDoc }).errors, "the Vault name 'cac-apply' is taken");
  const logins = { logins: { tier: 'dev' } };
  has(check(logins, { 'target/org/logins/clinical-read-api': at('org', 'logins') }, { doc: cac(logins, { org: ORG }) }).errors, "the Vault name 'org-logins' is taken");
  const build = { build: { tier: 'dev' } };
  has(check(build, { 'target/ci/build/clinical-read-api': at('ci', 'build') }, { doc: cac(build, { ci: ORG }) }).errors, "the Vault name 'ci-build' is taken");
  has(check(ENVS, { 'target/migration-bg/Sandbox/clinical-read-api': app('Sandbox') }).errors, "env folder 'Sandbox' must be lower-case");
});

test('CODEOWNERS: a warning per target/<bg>/<env>/ without a line', () => {
  const apps = { Sandbox: app('Sandbox'), Production: app('Production', PINNED) };
  has(check(ENVS, apps).warnings, 'target/migration-bg/production/: no line in CODEOWNERS');
  const w = check(ENVS, apps, { owners: '# envs\n/target/migration-bg/sandbox/ @dev-team\ntarget/migration-bg/production/** @prod-team\n' }).warnings;
  assert.deepEqual(w.filter((x) => x.includes('CODEOWNERS')), []);
  const part = check(ENVS, apps, { owners: '/target/migration-bg/sandbox/* @dev-team\n' }).warnings.filter((x) => x.includes('CODEOWNERS'));
  assert.deepEqual(part, ['target/migration-bg/production/: no line in CODEOWNERS (who reviews changes to this env)']);
});

test('lookup by repo or app; jobs lists; vault-plan', () => {
  const sp = { secureProperties: { keys: ['encryption.key'], shared: ['anypoint.platform.client_id'] } };
  const other = { ...app('Sandbox'), app: 'other-api', git: { ...GIT, url: 'https://github.com/o/Other-API.git', branchPrefix: 'feature/' }, secureProperties: { keys: [], shared: ['anypoint.platform.client_secret', 'anypoint.platform.client_id'] } };
  const { root, errors } = check(ENVS, {
    Sandbox: app('Sandbox', sp), Production: app('Production', { ...PINNED, ...sp }),
    // F58: the same repo in a folder of another name (its QA env in the source was clinical-read-qa-api).
    'target/migration-bg/qa/clinical-read-qa-api': { ...app('QA'), app: 'clinical-read-qa-api' },
    'target/migration-bg/sandbox/other-api': other,
    'target/migration-bg/uat/nogit-api': { ...app('UAT'), app: 'nogit-api', git: { deployBranch: 'govcloud-deploy' } },
  }, { doc: cac({ ...ENVS, QA: { tier: 'dev' }, UAT: { tier: 'uat' } }) });
  assert.deepEqual(errors.filter((e) => !e.includes('nogit-api')), []);

  const files = [
    { cacFile: 'target/migration-bg/production/clinical-read-api', env: 'production', tier: 'prod' },
    { cacFile: 'target/migration-bg/qa/clinical-read-qa-api', env: 'qa', tier: 'dev' },
    { cacFile: 'target/migration-bg/sandbox/clinical-read-api', env: 'sandbox', tier: 'dev' },
  ];
  const l = lookup(root, 'repo', 'O/CLINICAL-READ-API');
  assert.deepEqual({ ...l, git: undefined }, { bg: 'migration-bg', app: 'clinical-read-api', repo: 'o/clinical-read-api', git: undefined,
    appIds: ['migration-bg/clinical-read-api', 'migration-bg/clinical-read-qa-api'], files });
  assert.equal(l.git.deployBranch, 'govcloud-deploy');
  // A hand run by any folder of the repo resolves to the same app id and files.
  assert.deepEqual(lookup(root, 'app', 'migration-bg/clinical-read-qa-api'), l);
  assert.equal(lookup(root, 'app', 'migration-bg/other-api').repo, 'o/Other-API');
  assert.throws(() => lookup(root, 'repo', 'o/unknown'), /not in the CAC/);
  assert.throws(() => lookup(root, 'app', 'migration-bg/unknown-api'), /not in the CAC/);
  assert.throws(() => lookup(root, 'app', 'migration-bg/nogit-api'), /git\.url is not set/);
  assert.throws(() => lookup(root, 'name', 'x'), /lookup takes/);

  const j = listJobs(root);
  assert.deepEqual(j.appIds, ['migration-bg/clinical-read-api', 'migration-bg/other-api']);
  assert.deepEqual(j.repos, [
    { repo: 'o/clinical-read-api', appId: 'migration-bg/clinical-read-api', appIds: ['migration-bg/clinical-read-api', 'migration-bg/clinical-read-qa-api'] },
    { repo: 'o/Other-API', appId: 'migration-bg/other-api', appIds: ['migration-bg/other-api'] },
  ]);
  assert.deepEqual(j.apps.filter((a) => a.repo === 'o/clinical-read-api').map((a) => a.appId), Array(3).fill('migration-bg/clinical-read-api'));
  assert.deepEqual(j.tiers, { dev: ['target/migration-bg/qa/clinical-read-qa-api', 'target/migration-bg/sandbox/clinical-read-api', 'target/migration-bg/sandbox/other-api'], uat: [], prod: ['target/migration-bg/production/clinical-read-api'] });
  assert.deepEqual(j.branchPairs, [{ deployBranch: 'govcloud-deploy', branchPrefix: 'govcloud-' }, { deployBranch: 'govcloud-deploy', branchPrefix: 'feature/' }]);
  assert.deepEqual(j.skipped, ['target/migration-bg/uat/nogit-api (no git.url)']);

  const v = vaultPlan(root);
  assert.deepEqual([v.backend, v.address, v.mount], ['vault', 'http://vault:8200', 'govcloud']);
  assert.deepEqual(v.envs.map((e) => [e.name, e.tier]), [['migration-bg-production', 'prod'], ['migration-bg-qa', 'dev'], ['migration-bg-sandbox', 'dev'], ['migration-bg-uat', 'uat']]);
  const s = v.envs[2];
  assert.deepEqual(s.paths, [
    { path: 'migration-bg-sandbox/clinical-read-api', keys: ['encryption.key'] },
    { path: 'migration-bg-sandbox/_shared', keys: ['anypoint.platform.client_id', 'anypoint.platform.client_secret'] },
  ]);
  assert.deepEqual(s.role, { name: 'migration-bg-sandbox', token_policies: ['env-read'], token_ttl: '15m', token_max_ttl: '30m', secret_id_ttl: '0', secret_id_num_uses: 0 });
  assert.equal(s.policies, undefined);
  // An env with no keys still gets its AppRole, but no placeholder secret.
  assert.deepEqual(v.envs[3].paths, []);
  assert.equal(v.envs[3].role.name, 'migration-bg-uat');
});

test('anypoint.sh next-release / snapshot-version', () => {
  const sh = join(dirname(fileURLToPath(import.meta.url)), '..', 'pipelines', 'lib', 'anypoint.sh');
  const next = (pom, versions) => execFileSync('bash', [sh, 'next-release', pom], { input: JSON.stringify(versions.map((version) => ({ version }))) }).toString().trim();
  const v = ['1.0.1', '1.0.9', '1.0.10', '1.0.11', '1.0.13-SNAPSHOT-20261102065413'];
  assert.equal(next('1.0.0-SNAPSHOT', v), '1.0.12');
  assert.equal(next('1.1.0-SNAPSHOT', v), '1.1.0');
  assert.equal(next('1.0.0-SNAPSHOT', []), '1.0.0');
  const latest = (versions) => execFileSync('bash', [sh, 'latest-stable'], { input: JSON.stringify(versions.map((version) => ({ version }))) }).toString().trim();
  assert.equal(latest(v), '1.0.11');
  assert.equal(latest(['1.0.13-SNAPSHOT-20261102065413']), '');
  assert.match(execFileSync('bash', [sh, 'snapshot-version', '1.0.12-SNAPSHOT']).toString(), /^1\.0\.12-SNAPSHOT-\d{14}\n$/);
  assert.throws(() => execFileSync('bash', [sh, 'snapshot-version', '1.0.12'], { stdio: 'pipe' }));
});
