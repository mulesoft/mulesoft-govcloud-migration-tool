/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

// cac sync-source: writes source/<bg>/<env>/<app>/app.yaml from the source org (read-only GETs).
// The source is a GovCloud control plane: CloudHub 1.0 only (it has no CloudHub 2.0 / RTF service, F57).
// Same reads as govcloud-migration-tool src/main/anypoint/runtimeApps.ts getRuntimeAppProperties:
// CH1 protected properties = propertiesOptions[k].secure. Names only.
// A plain property whose name looks secret keeps its name (flaggedProperties) but not its value.
// Needs ANYPOINT_TOKEN for the source org. Prints names and counts, never property values.
// Reads only the source BGs/envs a target env maps (cac.yaml v2 `source:`); the others are listed as unmapped.
// A source whose target says sourceFrozen: true (cut over, B5_GLOBAL_JOBS §8) is skipped: no detail GET, no file write.
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { parse, stringify } from 'yaml';
import { slug, SECRETISH } from './validate.js';
import { targets } from './targets.js';
import { sourceScope } from './platform.js';

const HEADER = '# Snapshot of the source app. Written by `cac sync-source`; do not edit by hand.\n';

export async function syncSource(root, { bgs: onlyBgs = [], envs: onlyEnvs = [] } = {}) {
  const cac = parse(readFileSync(join(root, 'cac.yaml'), 'utf8'));
  // The login's host (org-login.sh, F54), else cac.yaml.
  const base = String(process.env.ANYPOINT_URI || cac.source?.controlPlaneUri || '').replace(/\/$/, '');
  if (!/^https:\/\//.test(base)) throw new Error('the source host is not set: ANYPOINT_URI (the login\'s host) or cac.yaml source.controlPlaneUri');
  const token = process.env.ANYPOINT_TOKEN;
  if (!token) throw new Error('ANYPOINT_TOKEN is not set');

  const get = async (path, headers = {}) => {
    const res = await fetch(base + path, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', ...headers } });
    if (!res.ok) throw new Error(`GET ${path}: HTTP ${res.status}`);
    return res.json();
  };
  const split = (props, secure) => {
    const properties = {}, flagged = [];
    for (const [k, v] of Object.entries(props ?? {})) {
      if (secure.includes(k) || !['string', 'number', 'boolean'].includes(typeof v)) continue;
      if (SECRETISH.test(k)) flagged.push(k); else properties[k] = String(v);
    }
    return { properties, flagged };
  };

  const report = { added: [], changed: [], unchanged: [], gone: [], flagged: [], frozen: [], unmapped: [] };
  const frozen = new Set(targets(root).filter((t) => t.doc.sourceFrozen === true && t.doc.source).map((t) => t.doc.source));
  // Only what a target env maps is read (E1, docs/B1_7_CAC_PLATFORM.md); the rest is reported as unmapped.
  const scope = sourceScope(cac);
  const bgs = Object.entries(cac.source?.businessGroups ?? {}).filter(([n]) => !onlyBgs.length || onlyBgs.includes(n))
    .filter(([n]) => scope.has(n) || (report.unmapped.push(n), false));
  if (!bgs.length) throw new Error('no source business group in scope: none is mapped by a target env in cac.yaml (target.businessGroups.<bg>.environments)');

  for (const [bgName, { orgId: bg }] of bgs) {
    const envList = (await get(`/accounts/api/organizations/${bg}/environments`)).data
      .filter((e) => e.type !== 'design' && (!onlyEnvs.length || onlyEnvs.includes(e.name)))
      .filter((e) => scope.get(bgName).has(e.name) || (report.unmapped.push(`${bgName}/${e.name}`), false));

    for (const env of envList) {
      const seen = new Set();
      const relOf = (app) => `source/${slug(bgName)}/${slug(env.name)}/${slug(app)}`;
      // true = frozen: counted as seen (not gone), reported, nothing fetched or written.
      const skip = (app) => {
        if (!frozen.has(relOf(app))) return false;
        seen.add(slug(app)); report.frozen.push(relOf(app));
        return true;
      };
      const write = (app, doc) => {
        seen.add(slug(app));
        const rel = relOf(app);
        const dir = join(root, rel);
        const file = join(dir, 'app.yaml');
        if (doc.flaggedProperties.length) report.flagged.push(`${rel}: ${doc.flaggedProperties.join(', ')}`);
        if (existsSync(file)) {
          const old = parse(readFileSync(file, 'utf8'));
          const strip = ({ syncedAt, ...rest }) => JSON.stringify(rest);
          if (strip(old) === strip(doc)) { report.unchanged.push(rel); return; }
          report.changed.push(rel);
        } else report.added.push(rel);
        mkdirSync(dir, { recursive: true });
        writeFileSync(file, HEADER + stringify(doc, { lineWidth: 0 }));
      };
      const common = (app) => ({ schemaVersion: 1, app, businessGroup: bgName, environment: env.name });

      // CloudHub 1.0
      const ch1 = await get('/cloudhub/api/applications', { 'X-ANYPNT-ORG-ID': bg, 'X-ANYPNT-ENV-ID': env.id });
      for (const { domain } of ch1) {
        if (skip(domain)) continue;
        // v2 detail: the v1 detail has workers as a bare number and muleVersion as a string (F25).
        const a = await get(`/cloudhub/api/v2/applications/${encodeURIComponent(domain)}`, { 'X-ANYPNT-ORG-ID': bg, 'X-ANYPNT-ENV-ID': env.id });
        const opts = a.propertiesOptions ?? {};
        const secure = Object.keys(opts).filter((k) => opts[k]?.secure === true).sort();
        const { properties, flagged } = split(a.properties, secure);
        const mv = typeof a.muleVersion === 'string' ? { version: a.muleVersion } : a.muleVersion ?? {};
        write(domain, {
          ...common(domain),
          ids: { org: bg, env: env.id, app: domain },
          platform: 'cloudhub1',
          status: a.status ?? null,
          runtime: mv.updateVersion ?? mv.version ?? null,
          runtimeLine: { version: mv.version ?? null, releaseChannel: mv.releaseChannel ?? null, javaVersion: mv.javaVersion ?? null },
          artifact: { fileName: a.fileName ?? null },
          size: { workers: a.workers?.amount ?? null, workerType: a.workers?.type?.name ?? null, vCores: a.workers?.type?.weight ?? null },
          location: { region: a.region ?? null },
          properties,
          secureProperties: secure,
          flaggedProperties: flagged.sort(),
          syncedAt: new Date().toISOString(),
        });
      }

      // Files for apps that are no longer deployed are kept and reported, never deleted.
      const envDir = join(root, 'source', slug(bgName), slug(env.name));
      if (existsSync(envDir)) for (const n of readdirSync(envDir)) if (!seen.has(n)) report.gone.push(`source/${slug(bgName)}/${slug(env.name)}/${n}`);
    }
  }
  return report;
}
