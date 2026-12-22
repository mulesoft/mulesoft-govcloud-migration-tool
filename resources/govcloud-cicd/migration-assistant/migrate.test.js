/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

// The 4 golden-test changes (G3) on a copy of test/fixtures/clinical-read-api. Run: npm test --prefix migration-assistant
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, cpSync, readFileSync, writeFileSync, existsSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, relative } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { checkConfig, migrate, report } from './rules.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURE = join(HERE, 'test', 'fixtures', 'clinical-read-api');
const SRC_ORG = 'ca234ae7-9e91-4676-978f-3d122aeb76ae', ORG = '37b248f7-174b-48fd-985e-3da1c598fb67';
const SRC_BG = '17984343-d530-4731-a52d-aeb450fab76f';
const HOST = 'exchange.example.com';
// The fields of `cac deploy-config` the rules read, with the values of migration-cac today (SRC_ORG is in no BG).
const CONFIG = {
  app: { name: 'clinical-read-api' },
  source: { orgIds: [SRC_BG, SRC_ORG], exchangeHosts: [HOST], orgMap: { [SRC_BG]: ORG } },
  target: { orgId: ORG, exchangeMavenUrl: 'https://maven.anypoint.mulesoft.com/api/v3/maven' },
};

const dirs = [];
after(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
const tmp = () => { const d = mkdtempSync(join(tmpdir(), 'ma-test-')); dirs.push(d); return d; };
const copy = () => { const d = tmp(); cpSync(join(FIXTURE, 'before'), d, { recursive: true }); return d; };
const write = (repo, r) => r.files.forEach((text, f) => writeFileSync(join(repo, f), text));
const files = (d) => readdirSync(d, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => relative(d, join(e.parentPath, e.name))).sort();
const cli = (...args) => spawnSync(process.execPath, [join(HERE, 'cli.js'), ...args], { encoding: 'utf8' });
const POM = (head) => `<project>\n${head}\n    <artifactId>a</artifactId>\n    <version>1.0.0</version>\n    <properties/>\n</project>\n`;
const pomRepo = (pom) => { const d = tmp(); writeFileSync(join(d, 'pom.xml'), pom); return d; };

test('the config check names the bad field', () => {
  assert.deepEqual(checkConfig(CONFIG), []);
  const e = checkConfig({ source: { orgIds: [] }, target: { orgId: 'x' } });
  for (const f of ['source.orgIds', 'source.exchangeHosts', 'target.orgId', 'target.exchangeMavenUrl']) assert.ok(e.some((x) => x.startsWith(f)), `${f}\n${e.join('\n')}`);
  assert.ok(checkConfig({ ...CONFIG, target: { ...CONFIG.target, orgId: SRC_ORG } }).some((x) => x.includes('also a source org id')));
  const map = (orgMap) => checkConfig({ ...CONFIG, source: { ...CONFIG.source, orgMap } });
  assert.ok(map(['x']).some((x) => x.startsWith('source.orgMap must')));
  assert.ok(map({ [SRC_BG]: 'x' }).some((x) => x.startsWith('source.orgMap must')));
  assert.ok(map({ [SRC_BG]: SRC_ORG }).some((x) => x.includes('maps to a source org id')));
});

test('two business groups: each source BG org id goes to its own target BG; one in no BG to the app\'s', () => {
  const B_SRC = '22222222-2222-4222-8222-222222222222', B = '33333333-3333-4333-8333-333333333333';
  const c = { ...CONFIG, source: { ...CONFIG.source, orgMap: { [SRC_BG]: ORG, [B_SRC]: B } } };
  const dep = (g, a) => `<dependency><groupId>${g}</groupId><artifactId>${a}</artifactId></dependency>`;
  const repo = pomRepo(POM('    <groupId>g</groupId>').replace('<properties/>', `<dependencies>${dep(SRC_BG, 'a')}${dep(B_SRC, 'b')}${dep(SRC_ORG, 'c')}</dependencies>`));
  mkdirSync(join(repo, 'src', 'main', 'mule'), { recursive: true });
  writeFileSync(join(repo, 'src', 'main', 'mule', 'api.xml'), `<apikit:config api="resource::${B_SRC}:b:1.0.0:raml:zip:b.raml"/>\n`);
  const r = migrate(repo, c);
  assert.deepEqual(r.changes.map((x) => [x.what, x.after]), [
    ['project groupId', ORG], ['dependency a', ORG], ['dependency b', B], ['dependency c', ORG], ['APIkit resource', B]]);
  assert.deepEqual(r.blockers, []);
});

test('clinical-read-api: before -> exactly expected, the 4 changes, no blockers', () => {
  const repo = copy(), r = migrate(repo, CONFIG);
  assert.deepEqual(r.changes.map((x) => x.rule), ['pom.groupId', 'pom.dependencyGroupId', 'pom.exchangeRepo', 'src.apiResourceRef']);
  assert.deepEqual(r.blockers, []);
  write(repo, r);
  const expected = join(FIXTURE, 'expected');
  assert.deepEqual(files(repo), files(expected));
  for (const f of files(expected)) assert.equal(readFileSync(join(repo, f), 'utf8'), readFileSync(join(expected, f), 'utf8'), f);
});

test('a second run changes nothing', () => {
  const repo = copy();
  write(repo, migrate(repo, CONFIG));
  const r = migrate(repo, CONFIG);
  assert.equal(r.files.size, 0);
  assert.deepEqual(r.changes, []);
  assert.deepEqual(r.blockers, []);
});

test('pom.groupId: the parent groupId is never touched; inherited only is a blocker', () => {
  const parent = '    <parent>\n        <groupId>com.acme</groupId>\n        <artifactId>p</artifactId>\n        <version>1</version>\n    </parent>';
  const own = migrate(pomRepo(POM(`${parent}\n    <groupId>com.mycompany</groupId>`)), CONFIG);
  assert.match(own.files.get('pom.xml'), /<groupId>com\.acme<\/groupId>[\s\S]*<groupId>37b248f7-174b-48fd-985e-3da1c598fb67<\/groupId>/);
  assert.deepEqual(own.blockers, []);
  const inherited = migrate(pomRepo(POM(parent)), CONFIG);
  assert.equal(inherited.files.size, 0);
  assert.ok(inherited.blockers.some((b) => b.rule === 'pom.groupId' && b.message.includes('inherited from <parent>')));
});

test('only source org ids and source Exchange hosts are changed', () => {
  const pom = POM('    <groupId>g</groupId>').replace('<properties/>', `<repositories><repository><id>other</id><url>https://repository.mulesoft.org/releases/</url></repository></repositories>
    <dependencies><dependency><groupId>org.mule.connectors</groupId><artifactId>http</artifactId></dependency></dependencies>`);
  const r = migrate(pomRepo(pom), CONFIG);
  assert.deepEqual(r.changes.map((x) => x.rule), ['pom.groupId']);
});

test('a source reference no rule covers is a blocker with file:line', () => {
  const repo = copy();
  writeFileSync(join(repo, 'src', 'main', 'resources', 'extra.properties'), `a=1\nexchange.url=https://${HOST}/x\n`);
  const r = migrate(repo, CONFIG);
  assert.deepEqual(r.blockers.map((b) => b.file), [join('src', 'main', 'resources', 'extra.properties') + ':2']);
  assert.match(report(CONFIG, r), /\*\*Blockers\*\*[\s\S]*extra\.properties:2/);
});

test('cli: validate, --check writes nothing, the report, exit 1 on a bad config, 2 on blockers', () => {
  const cfg = join(tmp(), 'deploy-config.json');
  writeFileSync(cfg, JSON.stringify(CONFIG));
  assert.equal(cli('validate', '--config', cfg).status, 0);

  const repo = copy(), out = join(tmp(), 'out'), pom = readFileSync(join(repo, 'pom.xml'), 'utf8');
  const check = cli('migrate', '--repo', repo, '--config', cfg, '--check', '--out', out);
  assert.equal(check.status, 0, check.stderr);
  assert.equal(readFileSync(join(repo, 'pom.xml'), 'utf8'), pom);
  assert.match(readFileSync(join(out, 'report.md'), 'utf8'), /4 change\(s\), 0 blocker\(s\)/);
  assert.equal(JSON.parse(readFileSync(join(out, 'report.json'), 'utf8')).changes.length, 4);

  const bad = join(tmp(), 'bad.json');
  writeFileSync(bad, JSON.stringify({ ...CONFIG, target: {} }));
  for (const args of [['validate', '--config', bad], ['migrate', '--repo', repo, '--config', bad], ['migrate', '--config', cfg], ['nope']]) assert.equal(cli(...args).status, 1, args.join(' '));
  assert.ok(!existsSync(join(repo, 'report.md')));

  writeFileSync(join(repo, 'mule-artifact.json'), readFileSync(join(repo, 'mule-artifact.json'), 'utf8') + `\n${SRC_ORG}\n`);
  const blocked = cli('migrate', '--repo', repo, '--config', cfg);
  assert.equal(blocked.status, 2, blocked.stdout);
  assert.notEqual(readFileSync(join(repo, 'pom.xml'), 'utf8'), pom);
});
