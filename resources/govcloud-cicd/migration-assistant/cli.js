#!/usr/bin/env node
/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

// migration-assistant: the bot's rewrite of a Mule app repo for the target org (G3; the rules are in rules.js).
// <config> = the output of `cac deploy-config <cac-dir> target/<bg>/<env>/<app>` (any env of the app: the fields read are app-wide).
//   migration-assistant validate --config <config>                                exit 0 = ok, 1 = errors
//   migration-assistant migrate --repo <dir> --config <config> [--check] [--out <dir>]
//       edits the repo in place (--check: writes nothing); --out gets report.md (the PR body) and report.json.
//       exit 0 = ok, 1 = error, 2 = blockers: the changes are still written, a person fixes the rest on the branch.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { checkConfig, migrate, report } from './rules.js';

const [cmd, ...rest] = process.argv.slice(2);
const opt = (name) => { const i = rest.indexOf(name); return i >= 0 && rest[i + 1] && !rest[i + 1].startsWith('--') ? rest[i + 1] : null; };
const need = (name) => opt(name) ?? (() => { throw new Error(`${name} is required`); })();
const readConfig = (file) => JSON.parse(readFileSync(file, 'utf8'));

if (cmd === 'validate') {
  try {
    const errors = checkConfig(readConfig(need('--config')));
    errors.forEach((e) => console.log(`error   ${e}`));
    console.log(`${errors.length} error(s)`);
    process.exit(errors.length ? 1 : 0);
  } catch (e) {
    console.error(`migration-assistant validate: ${e.message}`);
    process.exit(1);
  }
}
if (cmd === 'migrate') {
  try {
    const repo = need('--repo'), file = need('--config'), out = opt('--out'), check = rest.includes('--check');
    const c = readConfig(file), errors = checkConfig(c);
    if (errors.length) throw new Error(`${file}: ${errors.join('; ')} (run validate)`);
    const r = migrate(repo, c);
    if (!check) for (const [f, text] of r.files) writeFileSync(join(repo, f), text);
    r.changes.forEach((x) => console.log(`changed   ${x.file}: ${x.what} ${x.before} -> ${x.after}`));
    r.blockers.forEach((b) => console.log(`blocker   ${b.file}: ${b.message}`));
    console.log(`${r.changes.length} change(s) in ${r.files.size} file(s), ${r.blockers.length} blocker(s)${check ? ' (--check: nothing written)' : ''}`);
    if (out) {
      mkdirSync(out, { recursive: true });
      writeFileSync(join(out, 'report.md'), report(c, r));
      writeFileSync(join(out, 'report.json'), JSON.stringify({ app: c.app?.name ?? null, targetOrgId: c.target.orgId, changes: r.changes, blockers: r.blockers }, null, 2) + '\n');
    }
    process.exit(r.blockers.length ? 2 : 0);
  } catch (e) {
    console.error(`migration-assistant migrate: ${e.message}`);
    process.exit(1);
  }
}
// 1, not 2: 2 means blockers.
console.error('usage: migration-assistant validate|migrate … (see the header of cli.js)');
process.exit(1);
