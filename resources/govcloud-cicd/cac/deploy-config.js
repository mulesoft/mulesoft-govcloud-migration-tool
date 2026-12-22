/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

// cac deploy-config / jobs / lookup / vault-plan (B5_GLOBAL_JOBS §6). No secret values anywhere: key names only.
//   deployConfig: one target app+env -> the JSON the ci/ jobs and `anypoint.sh deploy` read.
//   listJobs:     every target app+env with a git.url -> what cac/apply writes into the ci/ jobs and webhooks.
//   lookup:       a repo (webhook) or <bg>/<app> (manual run) -> the repo's app id and all its target files (F58).
//   vaultPlan:    every <bg>-<env> -> its Vault AppRole and key paths, for `secrets.sh apply`.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { slug, TIERS } from './validate.js';
import { targets } from './targets.js';
import { readCac, orgMap, sourceOrgIds, targetEnv } from './platform.js';

const REL = /^target\/[a-z0-9-]+\/[a-z0-9-]+\/[a-z0-9-]+$/;
const REPO = /^https:\/\/github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+?)(?:\.git)?$/;

// The Vault name of a CAC env folder (B5 §5): AppRole <name>, path <mount>/<name>/….
export const vaultName = (bg, env) => `${bg}-${env}`;

// Every TODO value by its path (the deploy refuses them).
const todos = (v, path = '', out = []) => {
  if (v === 'TODO') out.push(path || 'value');
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) todos(x, path ? `${path}.${k}` : k, out);
  return out;
};
const uniq = (xs, key = JSON.stringify) => [...new Map(xs.map((x) => [key(x), x])).values()];

// The repo is the unit of a build (F58): one codebase can sit in folders of different names, one per env (CloudHub 1.0
// names are unique, so the source has order-api and order-qa-api). Every target with a git.url by its repo (lower case):
// {repo, appId, appIds, targets}. appId, the first <bg>/<app> in sort order, names the repo's runs and lock.
export function repoIndex(root) {
  const byRepo = new Map();
  for (const t of targets(root)) {
    const repo = (t.doc.git?.url ?? '').match(REPO)?.[1];
    if (!repo) continue;
    const key = repo.toLowerCase();
    if (!byRepo.has(key)) byRepo.set(key, { repo, ids: new Set(), targets: [] });
    const r = byRepo.get(key);
    r.ids.add(`${t.bg}/${t.app}`);
    r.targets.push(t);
  }
  for (const r of byRepo.values()) { r.appIds = [...r.ids].sort(); r.appId = r.appIds[0]; delete r.ids; }
  return byRepo;
}

export function deployConfig(root, rel) {
  rel = rel.replace(/\/(app\.yaml)?$/, '');
  if (!REL.test(rel)) throw new Error(`'${rel}' is not target/<bg>/<env>/<app>`);
  const cac = readCac(root);
  const d = parse(readFileSync(join(root, rel, 'app.yaml'), 'utf8'));
  const [, bg, env, app] = rel.split('/');
  const repo = (d.git?.url ?? '').match(REPO)?.[1];
  if (!repo) throw new Error(`${rel}: git.url is not set to https://github.com/<owner>/<repo>`);
  const t = d.target ?? {}, sp = d.secureProperties ?? {}, a = d.artifact ?? {};
  const e = targetEnv(cac, t.businessGroup, t.environment) ?? {}, name = vaultName(bg, env);
  return {
    cacFile: rel,
    app: { name: d.app, repo },
    git: { deployBranch: d.git.deployBranch, migrationBranch: d.git.migrationBranch ?? null, branchPrefix: d.git.branchPrefix ?? 'govcloud-' },
    // The Exchange fields feed the migration assistant's rewrite (G3).
    source: { orgIds: sourceOrgIds(cac), exchangeHosts: cac.source?.exchangeHosts ?? [], orgMap: orgMap(cac) },
    target: { orgId: t.orgId, controlPlaneUri: cac.target?.controlPlaneUri, exchangeMavenUrl: cac.target?.exchangeMavenUrl ?? null },
    runtime: d.runtime ?? {},
    // V1: what the deploy job deploys (null = not pinned; dev only). assetId null = the pom artifactId.
    artifact: { assetId: a.assetId ?? null, version: a.version != null ? String(a.version) : null, runtimeVersion: a.runtimeVersion ?? null },
    // Where the secure property values are: keys in vault.path, sharedSecure in vault.shared; read with login vault-<role>.
    secrets: cac.secrets ?? null,
    vault: { path: `${name}/${app}`, shared: `${name}/_shared`, role: name },
    // One entry, in the shape anypoint.sh deploy already reads (.environments[] | select(.id == env)).
    // tier and runtimeVersion feed its tier guard and runtime pin. smokePath null = no smoke test (no default path).
    // approvers: TODO = none, so a prod deploy refuses.
    environments: [{
      id: env, name: t.environment, tier: e.tier ?? null, approvers: Array.isArray(e.approvers) ? e.approvers : [],
      target: t.space, applicationName: t.applicationName ?? d.app, runtimeVersion: a.runtimeVersion ?? null,
      replicas: d.size?.replicas, vCores: d.size?.vCores, properties: d.properties ?? {},
      secureKeys: sp.keys ?? [], sharedSecure: sp.shared ?? [], smokePath: d.smokePath ?? null,
    }],
    todo: todos(d),
  };
}

export function listJobs(root) {
  const apps = [], skipped = [], index = repoIndex(root);
  for (const t of targets(root)) {
    if (!t.doc.git?.url) { skipped.push(`${t.rel} (no git.url)`); continue; }
    const c = deployConfig(root, t.rel);
    apps.push({ cacFile: t.rel, bg: t.bg, bgName: t.doc.target?.businessGroup ?? t.bg, app: t.app, appId: index.get(c.app.repo.toLowerCase()).appId, env: slug(t.env), tier: c.environments[0].tier, repo: c.app.repo, orgId: c.target.orgId, ...c.git });
  }
  const tiers = Object.fromEntries(TIERS.map((tier) => [tier, apps.filter((a) => a.tier === tier).map((a) => a.cacFile)]));
  for (const a of apps) if (!TIERS.includes(a.tier)) skipped.push(`${a.cacFile} (no tier, or TODO, in cac.yaml: no deploy job lists it)`);
  return {
    apps,
    // The APP choices of the build jobs (one per repo), and the repos that get a webhook.
    appIds: [...index.values()].map((r) => r.appId).sort(),
    repos: [...index.values()].sort((a, b) => a.appId.localeCompare(b.appId)).map((r) => ({ repo: r.repo, appId: r.appId, appIds: r.appIds })),
    // The CAC_FILE choices of ci/<tier>/deploy.
    tiers,
    // The webhook branch filters (B5 §7).
    branchPairs: uniq(apps.map((a) => ({ deployBranch: a.deployBranch, branchPrefix: a.branchPrefix }))),
    skipped,
  };
}

// by 'repo' (owner/repo, as GitHub sends it; case-insensitive) or 'app' (<bg>/<app>, any folder of the repo).
// Either way: the repo and every target file that deploys it, whatever its folder is called (F58).
export function lookup(root, by, value) {
  if (!['repo', 'app'].includes(by) || !value) throw new Error('lookup takes repo <owner/repo> or app <bg>/<app>');
  let want = String(value).toLowerCase();
  if (by === 'app') {
    const own = targets(root).filter((t) => `${t.bg}/${t.app}` === value);
    if (!own.length) throw new Error(`app '${value}' is not in the CAC`);
    want = deployConfig(root, own[0].rel).app.repo.toLowerCase();   // throws when its git.url is not set
  }
  const r = repoIndex(root).get(want);
  if (!r) throw new Error(`${by} '${value}' is not in the CAC`);
  const [bg, app] = r.appId.split('/');
  const c = r.targets.map((t) => deployConfig(root, t.rel));
  return {
    bg, app, repo: c[0].app.repo, git: c[0].git, appIds: r.appIds,
    files: c.map((x) => ({ cacFile: x.cacFile, env: x.environments[0].id, tier: x.environments[0].tier })),
  };
}

export function vaultPlan(root) {
  const cac = readCac(root), mount = cac.secrets?.mount;
  if (!mount) throw new Error('cac.yaml has no secrets.mount');
  const envs = new Map();
  for (const t of targets(root)) {
    const sp = t.doc.secureProperties ?? {}, keys = sp.keys ?? [], shared = sp.shared ?? [];
    if (!Array.isArray(keys) || !Array.isArray(shared)) throw new Error(`${t.rel}: secureProperties is not {keys: [...], shared: [...]} (cac validate)`);
    const n = vaultName(t.bg, t.env);
    if (!envs.has(n)) envs.set(n, { name: n, bg: t.bg, env: t.env, tier: null, apps: [], shared: new Set() });
    const e = envs.get(n);
    e.tier ??= targetEnv(cac, t.doc.target?.businessGroup, t.doc.target?.environment)?.tier ?? null;
    e.apps.push({ path: `${n}/${t.app}`, keys: [...keys] });
    shared.forEach((k) => e.shared.add(k));
  }
  return {
    // secrets.sh apply refuses another backend; the jobs use address as VAULT_ADDR.
    backend: cac.secrets.backend, address: cac.secrets.address, mount,
    envs: [...envs.values()].sort((a, b) => a.name.localeCompare(b.name)).map((e) => ({
      name: e.name, bg: e.bg, env: e.env, tier: e.tier,
      // env-read (written by jenkins/vault-init.sh) reads <mount>/data/<role name>/* only; cac-apply can't set another.
      role: { name: e.name, token_policies: ['env-read'], token_ttl: '15m', token_max_ttl: '30m', secret_id_ttl: '0', secret_id_num_uses: 0 },
      // Paths with no keys get no placeholder secret.
      paths: [...e.apps, { path: `${e.name}/_shared`, keys: [...e.shared].sort() }].filter((p) => p.keys.length),
    })),
  };
}
