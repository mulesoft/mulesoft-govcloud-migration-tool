/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

// Every target/<bg>/<env>/<app>/app.yaml in a migration-cac checkout, parsed.
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';

export const targets = (root) => {
  const out = [], base = join(root, 'target');
  const dirs = (p) => (existsSync(p) ? readdirSync(p, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort() : []);
  for (const bg of dirs(base)) for (const env of dirs(join(base, bg))) for (const app of dirs(join(base, bg, env))) {
    const f = join(base, bg, env, app, 'app.yaml');
    if (existsSync(f)) out.push({ rel: `target/${bg}/${env}/${app}`, bg, app, env, doc: parse(readFileSync(f, 'utf8')) });
  }
  return out;
};
