/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

// cac seed-target: proposes target/<bg>/<env>/<app>/app.yaml from source/ for apps that have none yet.
// Never touches an existing target file (people own it once it exists). Offline: reads only the checkout.
//   A source BG/env goes to every target BG/env that maps it (cac.yaml v2 `source:`, default: the same name);
//   the target folders are named after the target BG/env; space = that env's defaultSpace.
//   Runtime channel and Java come from the source (an EDGE app stays EDGE); sizes are copied (CH1 worker -> vCores).
//   Plain properties are copied (CH2 replaces the whole set on deploy, F11); an API id property becomes TODO.
//   git is per app (V1 §7): copied from the app's other env files, else git.url is left empty for a person (D4).
//   uat/prod envs get artifact.version and artifact.runtimeVersion as TODO: they deploy only a pinned version.
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { parse, stringify } from 'yaml';
import { slug } from './validate.js';
import { targets } from './targets.js';
import { readCac, mappings } from './platform.js';

// Source properties that point at a source API instance: the target has its own id.
const API_ID = /^api\.(instance\.)?id$|(^|\.)apiId$/i;

export function seedTarget(root) {
  const cac = readCac(root);
  const bgs = cac.target?.businessGroups ?? {};
  const maps = mappings(cac);
  const gitOf = new Map(targets(root).map((t) => [`${t.bg}/${t.app}`, t.doc.git]));
  // A target can sit in a folder named apart from its source (clinical-read-api links clinical-read-api-impl, F29).
  const linked = new Map(targets(root).map((t) => [`${t.doc.source} ${t.bg}/${t.env}`, t.rel]));
  const report = { added: [], existing: [], skipped: [], todo: [] };

  const dirs = (p) => (existsSync(p) ? readdirSync(p, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name) : []);
  for (const srcBg of dirs(join(root, 'source'))) {
    for (const srcEnv of dirs(join(root, 'source', srcBg))) {
      for (const appDir of dirs(join(root, 'source', srcBg, srcEnv))) {
        const src = `source/${srcBg}/${srcEnv}/${appDir}`;
        const s = parse(readFileSync(join(root, src, 'app.yaml'), 'utf8'));
        const to = maps.filter((m) => m.sourceBg === s.businessGroup && m.sourceEnv === s.environment);
        if (!to.length) { report.skipped.push(`${src} (no target env in cac.yaml maps source ${s.businessGroup} / ${s.environment})`); continue; }
        for (const { bg: bgName, env: envName, value: env } of to) {
          const bgDir = slug(bgName), envDir = slug(envName);
          const rel = `target/${bgDir}/${envDir}/${appDir}`;
          if (existsSync(join(root, rel, 'app.yaml'))) { report.existing.push(rel); continue; }
          if (linked.has(`${src} ${bgDir}/${envDir}`)) { report.existing.push(linked.get(`${src} ${bgDir}/${envDir}`)); continue; }

          const properties = {}, todo = [];
          for (const [k, v] of Object.entries(s.properties ?? {})) {
            if (API_ID.test(k)) { properties[k] = 'TODO'; todo.push(`properties.${k}`); } else properties[k] = String(v);
          }
          const key = `${bgDir}/${appDir}`;
          const git = gitOf.get(key) ?? { url: '', deployBranch: 'govcloud-deploy', migrationBranch: 'govcloud-migration' };
          gitOf.set(key, git);
          const pinned = ['uat', 'prod'].includes(env.tier);
          const space = env.defaultSpace || 'TODO';
          const doc = {
            schemaVersion: 1,
            app: s.app,
            source: src,
            git: { ...git },
            target: {
              businessGroup: bgName,
              orgId: bgs[bgName].orgId,
              environment: envName,
              space,
              applicationName: s.app,
            },
            runtime: { releaseChannel: s.runtimeLine?.releaseChannel ?? 'LTS', javaVersion: String(s.runtimeLine?.javaVersion ?? '17') },
            size: s.platform === 'cloudhub1'
              ? { replicas: s.size?.workers ?? 1, vCores: s.size?.vCores ?? 0.1 }
              : { replicas: s.size?.replicas ?? 1, vCores: s.size?.vCores ?? 0.1 },
            ...(pinned ? { artifact: { version: 'TODO', runtimeVersion: 'TODO' } } : {}),
            properties,
            secureProperties: { keys: [...(s.secureProperties ?? [])], shared: [] },
          };
          if (space === 'TODO') todo.push('target.space');
          if (pinned) todo.push('artifact.version', 'artifact.runtimeVersion');
          mkdirSync(join(root, rel), { recursive: true });
          writeFileSync(join(root, rel, 'app.yaml'),
            `# Desired config for ${s.app} in ${bgName} / ${envName}. Proposed by \`cac seed-target\`; edit through this app's PR (branch cac/${bgDir}/${appDir}).\n`
            + stringify(doc, { lineWidth: 0 }));
          report.added.push(rel);
          if (todo.length) report.todo.push(`${rel}: ${todo.join(', ')}`);
        }
      }
    }
  }
  return report;
}
