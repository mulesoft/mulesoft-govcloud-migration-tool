#!/usr/bin/env node
/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

// cac: tools for the migration-cac repo (docs/B1_MIGRATION_CAC.md, docs/B5_GLOBAL_JOBS.md §6). Key names only, never values.
//   cac validate <cac-dir> [--strict]                    exit 0 = ok, 1 = errors. --strict also fails on TODO values.
//   cac sync-source <cac-dir> [--bg NAME] [--env NAME]   source org -> source/ (needs ANYPOINT_TOKEN; read-only)
//   cac sync-platform <cac-dir> [--side source|target] [--out FILE] [--dry-run] [--orgs-out JSON | --orgs JSON]
//                                                        both orgs -> cac.yaml: BGs, envs, target spaces (needs SOURCE_TOKEN,
//                                                        TARGET_TOKEN; read-only). Writes <cac-dir>/cac.yaml, or FILE, or nothing.
//                                                        --orgs-out saves what was read; --orgs applies a saved read (no token)
//   cac seed-target <cac-dir>                            source/ -> target/ for apps without a target (offline)
//   cac deploy-config <cac-dir> <target/bg/env/app>      JSON for the ci/ jobs + anypoint.sh deploy, with its Vault paths
//   cac jobs <cac-dir>                                   JSON: app+envs with a git.url, APP (one per repo) / CAC_FILE choices, repos, branch filters (cac/apply)
//   cac lookup <cac-dir> repo <owner/repo>               JSON {bg, app, repo, git, appIds, files: [{cacFile, env, tier}]}: the repo's app id and every
//                                                        file that deploys it, in folders of any name (F58); exit 1 if not in the CAC
//   cac lookup <cac-dir> app <bg>/<app>                  the same, for a manual run (any folder of the repo)
//   cac vault-plan <cac-dir>                             JSON: per <bg>-<env> its policies, AppRole and key paths, for secrets.sh apply
//   cac branches <cac-dir> <path>...                     "<branch> <path>" per changed source/ or target/ file, for the Sync stage (cac-sync.sh):
//                                                        cac/<bg>/<app>, where a source file goes to the target that links it
import { validate } from './validate.js';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { syncSource } from './sync-source.js';
import { syncPlatform } from './sync-platform.js';
import { seedTarget } from './seed-target.js';
import { targets } from './targets.js';
import { deployConfig, listJobs, lookup, vaultPlan } from './deploy-config.js';

const [cmd, dir, ...rest] = process.argv.slice(2);
const opt = (name) => rest.flatMap((a, i) => (a === name && rest[i + 1] ? [rest[i + 1]] : []));

if (cmd === 'validate' && dir) {
  const { errors, warnings } = validate(dir, { strict: rest.includes('--strict') });
  warnings.forEach((w) => console.log(`warning ${w}`));
  errors.forEach((e) => console.log(`error   ${e}`));
  console.log(`${errors.length} error(s), ${warnings.length} warning(s)`);
  process.exit(errors.length ? 1 : 0);
}
if (cmd === 'sync-source' && dir) {
  try {
    const r = await syncSource(dir, { bgs: opt('--bg'), envs: opt('--env') });
    for (const k of ['added', 'changed', 'gone']) r[k].forEach((p) => console.log(`${k.padEnd(9)} ${p}`));
    r.flagged.forEach((p) => console.log(`flagged   ${p} (name looks secret: value not written; make it a secure property)`));
    r.frozen.forEach((p) => console.log(`frozen    ${p} (its target says sourceFrozen: true; not synced)`));
    r.unmapped.forEach((p) => console.log(`unmapped  ${p} (no target env in cac.yaml maps it; not synced)`));
    console.log(`${r.added.length} added, ${r.changed.length} changed, ${r.unchanged.length} unchanged, ${r.gone.length} gone, ${r.frozen.length} frozen, ${r.unmapped.length} unmapped`);
    process.exit(0);
  } catch (e) {
    console.error(`cac sync-source: ${e.message}`);
    process.exit(1);
  }
}
if (cmd === 'sync-platform' && dir) {
  try {
    const sides = opt('--side'), from = opt('--orgs')[0], save = opt('--orgs-out')[0];
    const { text, report: r, orgs } = await syncPlatform(dir, {
      ...(sides.length ? { sides } : {}), ...(from ? { orgs: JSON.parse(readFileSync(from, 'utf8')) } : {}) });
    if (save) writeFileSync(save, JSON.stringify(orgs, null, 2));
    r.roots.forEach((p) => console.log(`org       ${p}`));
    for (const k of ['added', 'changed', 'renamed', 'gone']) r[k].forEach((p) => console.log(`${k.padEnd(9)} ${p}`));
    r.notes.forEach((p) => console.log(`note      ${p}`));
    r.unmapped.forEach((p) => console.log(`unmapped  source ${p} (no target env maps it: its apps are not synced)`));
    r.nosource.forEach((p) => console.log(`nosource  target ${p}: not in cac.yaml source; set source: or check the name`));
    const same = text === readFileSync(join(dir, 'cac.yaml'), 'utf8');
    console.log(`${r.added.length} added, ${r.changed.length} changed, ${r.renamed.length} renamed, ${r.gone.length} gone, ${r.filled} ids filled; cac.yaml ${same ? 'unchanged' : 'changed'}`);
    const out = rest.includes('--dry-run') ? null : opt('--out')[0] ?? (same ? null : join(dir, 'cac.yaml'));
    if (out) { writeFileSync(out, text); console.log(`wrote ${out}`); }
    process.exit(0);
  } catch (e) {
    console.error(`cac sync-platform: ${e.message}`);
    process.exit(1);
  }
}
if (cmd === 'seed-target' && dir) {
  const r = seedTarget(dir);
  r.added.forEach((p) => console.log(`added     ${p}`));
  r.skipped.forEach((p) => console.log(`skipped   ${p}`));
  r.todo.forEach((p) => console.log(`todo      ${p}`));
  console.log(`${r.added.length} added, ${r.existing.length} already had a target, ${r.skipped.length} skipped`);
  process.exit(0);
}
// JSON commands: [arguments after <cac-dir>, run].
const json = {
  'deploy-config': [1, () => deployConfig(dir, rest[0])],
  jobs: [0, () => listJobs(dir)],
  lookup: [2, () => lookup(dir, rest[0], rest[1])],
  'vault-plan': [0, () => vaultPlan(dir)],
};
if (json[cmd] && dir && rest.length >= json[cmd][0]) {
  try {
    const r = json[cmd][1]();
    if (cmd === 'jobs') r.skipped.forEach((s) => console.error(`skipped ${s}`));
    console.log(JSON.stringify(r, null, 2));
    process.exit(0);
  } catch (e) {
    console.error(`cac ${cmd}: ${e.message}`);
    process.exit(1);
  }
}
if (cmd === 'branches' && dir) {
  // The source key and the target folder can differ (clinical-read-api-impl vs clinical-read-api, F29): the target's
  // source: field links them, so both files land on the target's branch. The same for BG names (cac.yaml v2 `source:`).
  const bySource = new Map(targets(dir).map((t) => [t.doc.source, t]));
  let bad = 0;
  for (const p of rest) {
    const m = p.match(/^(source|target)\/([^/]+)\/[^/]+\/([^/]+)\/app\.yaml$/);
    if (!m) { console.error(`cac branches: not a source/ or target/ app file: ${p}`); bad++; continue; }
    const t = m[1] === 'source' ? bySource.get(p.replace(/\/app\.yaml$/, '')) : null;
    console.log(`cac/${t?.bg ?? m[2]}/${t?.app ?? m[3]} ${p}`);
  }
  process.exit(bad ? 1 : 0);
}
console.error('usage: cac validate|sync-source|sync-platform|seed-target|deploy-config|jobs|lookup|vault-plan|branches … (see the header of cli.js)');
process.exit(2);
