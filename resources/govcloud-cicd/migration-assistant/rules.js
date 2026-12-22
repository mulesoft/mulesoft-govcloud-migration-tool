/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

// The bot's rewrite of an app repo for the target org (G3): exactly the 4 golden-test changes (FINDINGS F15, F17, F20).
// Anchored text patches, so the PR diff shows only these lines, and a second run changes nothing.
//   pom.groupId           the project groupId -> the app's target BG org id (Exchange needs groupId = org id)
//   pom.dependencyGroupId a dependency whose groupId is a source org id -> its target org id (e.g. the RAML asset)
//   pom.exchangeRepo      a repository url on a source Exchange host -> target.exchangeMavenUrl
//   src.apiResourceRef    APIkit resource::<source org id>: in src/main/mule/**.xml -> its target org id
// "Its target org id": source.orgMap (source BG -> the target BG of the same name, from cac.yaml); a source org id in
// no BG -> the app's target BG.
// Then a check: a source org id or Exchange host still in pom.xml, mule-artifact.json or src/main is a blocker (the
// same check as ci/snapshot's Fetch stage), for a person to fix on the branch.
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const HOST = /^[a-z0-9.-]+$/i;
const GROUP_ID = /<groupId>\s*([^<\s]*)\s*<\/groupId>/;
// The first of these ends the pom's header, where the project's own coordinates are.
const SECTIONS = /<(properties|dependencies|dependencyManagement|build|repositories|pluginRepositories|profiles|distributionManagement|modules|reporting)\b/;
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const blocks = (tags) => new RegExp(`<(${tags})>[\\s\\S]*?<\\/\\1>`, 'g');

// The deploy-config JSON fields (cac deploy-config) the rules read. Errors name the field.
export function checkConfig(c) {
  const errors = [], ids = c?.source?.orgIds, hosts = c?.source?.exchangeHosts;
  if (!Array.isArray(ids) || !ids.length || !ids.every((o) => UUID.test(o))) errors.push('source.orgIds must be a non-empty list of org ids');
  if (!Array.isArray(hosts) || !hosts.every((h) => HOST.test(h))) errors.push('source.exchangeHosts must be a list of host names');
  const map = c?.source?.orgMap ?? {}, pairs = typeof map === 'object' && !Array.isArray(map) ? Object.entries(map) : null;
  if (!pairs || !pairs.every(([s, t]) => UUID.test(s) && UUID.test(String(t)))) errors.push('source.orgMap must map source org ids to target org ids');
  const sources = new Set([...(Array.isArray(ids) ? ids : []), ...(pairs ?? []).map(([s]) => s)]);
  if (!UUID.test(c?.target?.orgId ?? '')) errors.push('target.orgId must be an org id');
  else if (sources.has(c.target.orgId)) errors.push('target.orgId is also a source org id');
  if (pairs?.some(([, t]) => sources.has(t))) errors.push('source.orgMap maps to a source org id');
  if (!/^https:\/\/\S+$/.test(c?.target?.exchangeMavenUrl ?? '')) errors.push('target.exchangeMavenUrl must be an https URL');
  return errors;
}

// Every file under dir, as paths relative to base.
const walk = (base, dir) => !existsSync(join(base, dir)) ? [] : readdirSync(join(base, dir), { withFileTypes: true })
  .flatMap((e) => e.isDirectory() ? walk(base, join(dir, e.name)) : [join(dir, e.name)]);

function projectGroupId(pom, c, change, blocker) {
  const end = pom.search(SECTIONS), head = end < 0 ? pom : pom.slice(0, end);
  const parent = head.match(/<parent>[\s\S]*?<\/parent>/);
  for (const m of head.matchAll(new RegExp(GROUP_ID, 'g'))) {
    if (parent && m.index >= parent.index && m.index < parent.index + parent[0].length) continue;
    if (m[1] === c.target.orgId) return pom;
    change('pom.groupId', 'pom.xml', 'project groupId', m[1], c.target.orgId);
    return pom.slice(0, m.index) + `<groupId>${c.target.orgId}</groupId>` + pom.slice(m.index + m[0].length);
  }
  blocker('pom.groupId', 'pom.xml', parent ? 'the groupId is inherited from <parent>: add the target org id as this pom\'s <groupId>' : 'no project <groupId>');
  return pom;
}

// migrate(repo dir, deploy-config) -> { files: Map(path -> new text), changes, blockers }. Writes nothing.
export function migrate(repo, c) {
  const files = new Map(), changes = [], blockers = [];
  const change = (rule, file, what, before, after) => changes.push({ rule, file, what, before, after });
  const blocker = (rule, file, message) => blockers.push({ rule, file, message });
  const read = (p) => files.get(p) ?? readFileSync(join(repo, p), 'utf8');
  if (!existsSync(join(repo, 'pom.xml'))) throw new Error(`${repo}: no pom.xml`);
  const map = c.source.orgMap ?? {}, to = (id) => map[id] ?? c.target.orgId;
  const sourceIds = new Set([...c.source.orgIds, ...Object.keys(map)]), hosts = new Set(c.source.exchangeHosts);

  const before = read('pom.xml');
  let pom = projectGroupId(before, c, change, blocker);
  pom = pom.replace(blocks('dependency'), (dep) => dep.replace(GROUP_ID, (g, id) => {
    if (!sourceIds.has(id)) return g;
    change('pom.dependencyGroupId', 'pom.xml', `dependency ${dep.match(/<artifactId>\s*([^<\s]*)/)?.[1] ?? '?'}`, id, to(id));
    return `<groupId>${to(id)}</groupId>`;
  }));
  pom = pom.replace(blocks('repository|pluginRepository'), (r) => r.replace(/<url>\s*([^<\s]*)\s*<\/url>/, (u, url) => {
    if (!hosts.has(url.match(/^https?:\/\/([^/:]+)/i)?.[1] ?? '') || url === c.target.exchangeMavenUrl) return u;
    change('pom.exchangeRepo', 'pom.xml', `repository ${r.match(/<id>\s*([^<\s]*)/)?.[1] ?? '?'}`, url, c.target.exchangeMavenUrl);
    return `<url>${c.target.exchangeMavenUrl}</url>`;
  }));
  if (pom !== before) files.set('pom.xml', pom);

  const ref = new RegExp(`resource::(${[...sourceIds].map(esc).join('|')}):`, 'g');
  for (const f of walk(repo, join('src', 'main', 'mule')).filter((p) => p.endsWith('.xml'))) {
    const text = read(f), out = text.replace(ref, (m, id) => {
      change('src.apiResourceRef', f, 'APIkit resource', id, to(id));
      return `resource::${to(id)}:`;
    });
    if (out !== text) files.set(f, out);
  }

  // Anything the 4 rules don't cover, one line each.
  const left = new RegExp([...sourceIds, ...hosts].map(esc).join('|'));
  for (const f of ['pom.xml', 'mule-artifact.json', ...walk(repo, join('src', 'main'))].filter((p) => existsSync(join(repo, p)))) {
    const text = read(f);
    if (text.includes('\0')) continue;   // binary (keystores, jars)
    text.split('\n').forEach((line, i) => {
      const m = line.match(left);
      if (m) blocker('source-ref', `${f}:${i + 1}`, `still names the source (${m[0]}): change it by hand on the branch`);
    });
  }
  return { files, changes, blockers };
}

// The report: the draft PR body and the job log.
export function report(c, r) {
  const app = c.app?.name ?? 'app';
  const lines = [`## GovCloud migration: ${app}`, '',
    `Automated changes for the target org \`${c.target.orgId}\`: ${r.changes.length} change(s), ${r.blockers.length} blocker(s).`, ''];
  if (r.changes.length) {
    lines.push('| Rule | File | What | Before → after |', '|---|---|---|---|',
      ...r.changes.map((x) => `| ${x.rule} | ${x.file} | ${x.what} | \`${x.before}\` → \`${x.after}\` |`), '');
  } else lines.push('Nothing to change: the repo already points at the target org.', '');
  if (r.blockers.length) {
    lines.push('**Blockers** (fix them by hand on this branch; the snapshot build checks the same):', '',
      ...r.blockers.map((b) => `- \`${b.file}\` (${b.rule}): ${b.message}`), '');
  }
  lines.push('Nothing else is changed. Add any org-specific changes as commits on this branch.');
  return lines.join('\n') + '\n';
}
