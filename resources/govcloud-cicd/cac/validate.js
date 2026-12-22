/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

// Checks a migration-cac checkout against the B1 layout (docs/B1_MIGRATION_CAC.md).
// Errors fail; TODO values are warnings, or errors with strict (deploy-time check).
import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { parse } from 'yaml';
import { entries, sourceOf, targetEnv } from './platform.js';

const REPO = (url) => String(url).toLowerCase().replace(/\.git$/, '');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const VCORES = [0.1, 0.2, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4];
const BRANCH = /^[A-Za-z0-9._\/-]+$/;
const GIT_URL = /^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
// V1 versions and tiers (docs/V1_VERSIONING.md).
export const TIERS = ['dev', 'uat', 'prod'];
// Anypoint env types a target env can have (design envs hold no apps).
const ENV_TYPES = ['production', 'sandbox'];
export const STABLE = /^\d+\.\d+\.\d+$/;
const SNAPSHOT = /^\d+\.\d+\.\d+-SNAPSHOT-\d{14}$/;
const RUNTIME = /^\d+\.\d+\.\d+(:[0-9A-Za-z.-]+)?$/;
const ASSET = /^[A-Za-z0-9][A-Za-z0-9._-]{0,59}$/;
// CAC folder names: the Vault names are built from them (<bg>-<env>, B5_GLOBAL_JOBS §5).
const FOLDER = /^[a-z0-9-]+$/;
// A secure property name: also its key name in Vault.
export const SECURE_NAME = /^[A-Za-z0-9._-]+$/;
// A plain property with one of these names probably holds a secret: it belongs in secureProperties.
export const SECRETISH = /(password|passwd|secret|token|private|credential|apikey|api_key|(^|\.)key$)/i;

export const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

export function validate(root, { strict = false } = {}) {
  const errors = [], warnings = [];
  const err = (f, m) => errors.push(`${f}: ${m}`);
  const todo = (f, m) => (strict ? errors : warnings).push(`${f}: ${m}`);
  const load = (f) => {
    try { return parse(readFileSync(join(root, f), 'utf8')); } catch (e) { err(f, `not valid YAML (${e.message.split('\n')[0]})`); return null; }
  };
  // Walks a parsed file and reports every TODO value by its path.
  const todos = (f, v, path = '') => {
    if (v === 'TODO') todo(f, `${path || 'value'} is TODO`);
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) todos(f, x, path ? `${path}.${k}` : k);
  };

  const cac = existsSync(join(root, 'cac.yaml')) ? load('cac.yaml') : (err('cac.yaml', 'missing'), null);
  if (cac) {
    // v2 (docs/B1_7_CAC_PLATFORM.md §3): envs and spaces per target BG. ids and types are optional until sync-platform.
    if (cac.schemaVersion !== 2) err('cac.yaml', 'schemaVersion must be 2 (envs and spaces per business group)');
    if (cac.target?.environments !== undefined) err('cac.yaml', 'target.environments is v1: move each env under target.businessGroups.<bg>.environments');
    const id = (at, v) => { if (v !== undefined && v !== null && !UUID.test(v)) err('cac.yaml', `${at} is not an id`); };
    const map = (at, v) => { if (v !== undefined && (v === null || typeof v !== 'object' || Array.isArray(v))) err('cac.yaml', `${at} must be a map`); };
    for (const side of ['source', 'target']) {
      if (!/^https:\/\//.test(cac[side]?.controlPlaneUri ?? '')) err('cac.yaml', `${side}.controlPlaneUri must be an https URL`);
      id(`${side}.rootOrg.orgId`, cac[side]?.rootOrg?.orgId);
      map(`${side}.businessGroups`, cac[side]?.businessGroups);
    }
    const o = cac.source?.orgIds;
    if (o !== undefined && (!Array.isArray(o) || !o.every((x) => UUID.test(x)))) err('cac.yaml', 'source.orgIds (extra org ids outside the BG tree) must be a list of org ids');
    const srcBgs = cac.source?.businessGroups ?? {};
    for (const [bg, v] of entries(srcBgs)) {
      if (!UUID.test(v?.orgId ?? '')) err('cac.yaml', `source.businessGroups.${bg}.orgId is not an org id`);
      map(`source.businessGroups.${bg}.environments`, v?.environments);
      for (const [e, x] of entries(v?.environments)) id(`source.businessGroups.${bg}.environments.${e}.id`, x?.id);
    }
    for (const [bg, v] of entries(cac.target?.businessGroups)) {
      const at = `target.businessGroups.${bg}`, src = sourceOf(bg, v);
      if (!UUID.test(v?.orgId ?? '')) err('cac.yaml', `${at}.orgId is not an org id`);
      // An explicit mapping must exist; the default (the same name) may have no source BG (hand-onboarded apps only).
      if (v?.source !== undefined && !srcBgs[src]) err('cac.yaml', `${at}.source '${src}' is not in source.businessGroups`);
      map(`${at}.environments`, v?.environments);
      for (const [e, x] of entries(v?.environments)) {
        const ea = `${at}.environments.${e}`;
        id(`${ea}.id`, x?.id);
        if (x?.type !== undefined && !ENV_TYPES.includes(x.type)) err('cac.yaml', `${ea}.type must be one of ${ENV_TYPES.join(', ')}`);
        const srcEnvs = srcBgs[src]?.environments;
        if (x?.source !== undefined && srcEnvs && !srcEnvs[sourceOf(e, x)]) err('cac.yaml', `${ea}.source '${x.source}' is not in source.businessGroups.${src}.environments`);
        // TODO = a person picks the tier (E2); the env gets no deploy job until then.
        if (x?.tier !== 'TODO' && !TIERS.includes(x?.tier)) err('cac.yaml', `${ea}.tier must be one of ${TIERS.join(', ')}`);
        if (x?.type === 'production' && TIERS.includes(x?.tier) && x.tier !== 'prod') warnings.push(`cac.yaml: ${ea} is a production env with tier ${x.tier}`);
        const ap = x?.approvers;
        if (ap !== undefined && ap !== 'TODO' && (!Array.isArray(ap) || !ap.every((a) => typeof a === 'string' && a))) err('cac.yaml', `${ea}.approvers must be a list of Jenkins users or groups`);
        if (x?.tier === 'prod' && ap !== 'TODO' && !ap?.length) err('cac.yaml', `${ea}.approvers is required for a prod env (who confirms the deploy)`);
        const sp = x?.spaces;
        if (!sp || typeof sp !== 'object' || Array.isArray(sp)) err('cac.yaml', `${ea}.spaces must map the spaces this env can deploy to (names; cac sync-platform fills the ids)`);
        // A shared space's id is a slug (cloudhub-us-east-2), a private space's a UUID.
        else for (const [s, y] of entries(sp)) if (y?.id !== undefined && y?.id !== null && !/^[\w-]+$/.test(y.id)) err('cac.yaml', `${ea}.spaces.${s}.id is not a space id`);
        const ds = x?.defaultSpace;
        if (ds !== undefined && ds !== null && ds !== 'TODO' && !sp?.[ds]) err('cac.yaml', `${ea}.defaultSpace '${ds}' is not in its spaces`);
      }
    }
    // Where the secure property values live (B5_GLOBAL_JOBS §5).
    const sec = cac.secrets ?? {};
    if (sec.backend !== 'vault') err('cac.yaml', 'secrets.backend must be vault');
    if (!/^https?:\/\/[^\s/]+(:\d+)?\/?$/.test(sec.address ?? '')) err('cac.yaml', 'secrets.address must be the Vault URL, e.g. http://vault:8200');
    if (!FOLDER.test(sec.mount ?? '')) err('cac.yaml', 'secrets.mount must be the KV v2 mount name, e.g. govcloud');
    todos('cac.yaml', cac);
  }

  const appFiles = (tree) => {
    const out = [], base = join(root, tree);
    if (!existsSync(base)) return out;
    const walk = (d) => readdirSync(d).forEach((n) => {
      const p = join(d, n);
      if (statSync(p).isDirectory()) walk(p); else out.push(relative(root, p).split(sep).join('/'));
    });
    walk(base);
    return out;
  };

  // Paths must be <tree>/<bg>/<env>/<app>/app.yaml.
  const parts = (f) => {
    const p = f.split('/');
    if (p.length !== 5 || p[4] !== 'app.yaml') { err(f, 'expected <tree>/<bg>/<env>/<app>/app.yaml'); return null; }
    return { bg: p[1], env: p[2], app: p[3] };
  };

  for (const f of appFiles('source')) {
    const at = parts(f), d = at && load(f);
    if (!d) continue;
    if (d.app !== at.app) err(f, `app '${d.app}' must match its folder '${at.app}'`);
    if (slug(d.businessGroup) !== at.bg) err(f, `businessGroup '${d.businessGroup}' must slug to '${at.bg}'`);
    if (slug(d.environment) !== at.env) err(f, `environment '${d.environment}' must slug to '${at.env}'`);
    if (!Array.isArray(d.secureProperties) || !d.secureProperties.every((k) => typeof k === 'string')) err(f, 'secureProperties must be a list of names (never values)');
    for (const k of Object.keys(d.properties ?? {})) if (SECRETISH.test(k)) warnings.push(`${f}: property '${k}' looks secret; the sync flags it for review`);
    todos(f, d);
  }

  // The release job is per repo, so its git settings must be the same in every env file of the app (V1 §7) and in
  // every file of the repo, whatever its folder is called (F58).
  const gitByApp = {}, gitByRepo = {};
  // A repo deploys to a <bg>/<env> from one file (F58); one <bg>/<env> per Vault name <bg>-<env> (B5 §5).
  const filesByRepoEnv = {}, envsByName = {};
  for (const f of appFiles('target')) {
    const at = parts(f), d = at && load(f);
    if (!d) continue;
    if (d.schemaVersion !== 1) err(f, 'schemaVersion must be 1');
    if (d.app !== at.app) err(f, `app '${d.app}' must match its folder '${at.app}'`);
    for (const [k, v] of Object.entries(at)) if (!FOLDER.test(v)) err(f, `${k} folder '${v}' must be lower-case letters, digits or dashes`);
    (envsByName[`${at.bg}-${at.env}`] ??= new Set()).add(`${at.bg}/${at.env}`);
    // source: null = hand-onboarded (the app is not deployed in the source org).
    if (d.source !== null && !existsSync(join(root, String(d.source), 'app.yaml'))) err(f, `source '${d.source}' has no app.yaml (use null for a hand-onboarded app)`);
    // After cut-over the sync stops touching the app's source file (B5_GLOBAL_JOBS §8).
    if (d.sourceFrozen !== undefined && typeof d.sourceFrozen !== 'boolean') err(f, 'sourceFrozen must be true or false');

    const t = d.target ?? {};
    if (slug(t.businessGroup) !== at.bg) err(f, `target.businessGroup '${t.businessGroup}' must slug to '${at.bg}'`);
    if (slug(t.environment) !== at.env) err(f, `target.environment '${t.environment}' must slug to '${at.env}'`);
    if (!UUID.test(t.orgId ?? '')) err(f, 'target.orgId is not an org id');
    const mapped = cac?.target?.businessGroups?.[t.businessGroup]?.orgId;
    if (cac && mapped !== t.orgId) err(f, `target.orgId differs from cac.yaml target.businessGroups.${t.businessGroup}`);
    if (!t.space) err(f, 'target.space is required');
    const te = targetEnv(cac, t.businessGroup, t.environment);
    if (t.space && t.space !== 'TODO' && te?.spaces && typeof te.spaces === 'object' && !te.spaces[t.space]) {
      err(f, `target.space '${t.space}' is not in cac.yaml target.businessGroups.${t.businessGroup}.environments.${t.environment}.spaces`);
    }
    if (!/^[a-z0-9-]{3,42}$/.test(t.applicationName ?? '')) err(f, 'target.applicationName must be 3-42 lower-case letters, digits or dashes (CH2)');

    const g = d.git ?? {};
    if (g.url && !GIT_URL.test(g.url)) err(f, 'git.url must be https://github.com/<owner>/<repo>');
    if (!g.url) todo(f, 'git.url is empty: no Jenkins jobs or webhook until it is set');
    else (filesByRepoEnv[`${REPO(g.url)} ${at.bg}/${at.env}`] ??= []).push(f.replace(/\/app\.yaml$/, ''));
    if (!BRANCH.test(g.deployBranch ?? '')) err(f, 'git.deployBranch is required');
    if (g.migrationBranch !== undefined && g.migrationBranch !== null && !BRANCH.test(g.migrationBranch)) err(f, 'git.migrationBranch is not a branch name');
    // Work branches (V1 §5): <branchPrefix>* created from the deploy branch get their -SNAPSHOT version from branch-init.
    if (g.branchPrefix !== undefined && g.branchPrefix !== null && !BRANCH.test(g.branchPrefix)) err(f, 'git.branchPrefix is not a branch name prefix');
    const branches = [g.deployBranch ?? '', g.migrationBranch ?? null, g.branchPrefix ?? null];
    (gitByApp[`${at.bg}/${at.app}`] ??= []).push({ env: at.env, git: JSON.stringify([g.url ?? '', ...branches]) });
    if (g.url) (gitByRepo[REPO(g.url)] ??= []).push({ file: `${at.bg}/${at.env}/${at.app}`, git: JSON.stringify(branches) });

    // Tier from cac.yaml; uat/prod deploy only a pinned stable version on a pinned runtime (V1 §6).
    const tier = te?.tier;
    if (cac && !te) err(f, `cac.yaml has no target.businessGroups.${t.businessGroup}.environments.${t.environment} (it sets the tier and spaces)`);
    const a = d.artifact ?? {};
    if (typeof a !== 'object' || Array.isArray(a)) err(f, 'artifact must be a map {assetId, version, runtimeVersion}');
    const set = (v) => v !== undefined && v !== null && v !== 'TODO';
    if (set(a.assetId) && !ASSET.test(String(a.assetId))) err(f, 'artifact.assetId is not an Exchange asset id');
    if (set(a.version) && !STABLE.test(String(a.version)) && !SNAPSHOT.test(String(a.version))) err(f, `artifact.version '${a.version}' must be X.Y.Z or X.Y.Z-SNAPSHOT-<yyyyMMddHHmmss>`);
    if (set(a.runtimeVersion) && !RUNTIME.test(String(a.runtimeVersion))) err(f, `artifact.runtimeVersion '${a.runtimeVersion}' must look like 4.9.23:4-java17`);
    if (tier === 'uat' || tier === 'prod') {
      if (a.version === undefined || a.version === null) err(f, `artifact.version is required for a ${tier} env (the deploy job deploys it)`);
      else if (set(a.version) && !STABLE.test(String(a.version))) err(f, `artifact.version ${a.version} is a snapshot: ${tier} envs take stable X.Y.Z versions only`);
      if (a.runtimeVersion === undefined || a.runtimeVersion === null) err(f, `artifact.runtimeVersion is required for a ${tier} env, so it runs the runtime that was tested`);
    }

    const s = d.size ?? {};
    if (!Number.isInteger(s.replicas) || s.replicas < 1) err(f, 'size.replicas must be an integer >= 1');
    if (!VCORES.includes(s.vCores)) err(f, `size.vCores must be one of ${VCORES.join(', ')}`);

    const props = d.properties ?? {};
    for (const [k, v] of Object.entries(props)) {
      if (typeof v !== 'string') err(f, `properties.${k} must be a quoted string`);
      if (SECRETISH.test(k)) err(f, `properties.${k} looks secret: move it to secureProperties.keys`);
    }
    // Names only (B5 §6): keys -> govcloud/<bg>-<env>/<app>, shared -> govcloud/<bg>-<env>/_shared.
    const sp0 = d.secureProperties ?? {}, isMap = typeof sp0 === 'object' && !Array.isArray(sp0);
    if (!isMap) err(f, 'secureProperties must be a map {keys, shared}');
    const sp = isMap ? sp0 : {};
    if (sp.credentialId !== undefined) err(f, 'secureProperties.credentialId is removed: the values live in Vault (B5_GLOBAL_JOBS §5)');
    const names = (field) => {
      const v = sp[field] ?? [];
      if (Array.isArray(v) && v.every((k) => typeof k === 'string' && SECURE_NAME.test(k))) return v;
      err(f, Array.isArray(v) || typeof v !== 'object'
        ? `secureProperties.${field} must be a list of property names (letters, digits, '.', '_', '-'; never values)`
        : `secureProperties.${field} must be a list of property names; {credentialId, field} is removed: the values live in Vault`);
      return [];
    };
    const keys = names('keys'), shared = names('shared');
    for (const k of Object.keys(sp)) if (!['keys', 'shared', 'credentialId'].includes(k)) err(f, `secureProperties.${k} is not a field (keys, shared)`);
    const seen = [...Object.keys(props), ...keys, ...shared];
    for (const k of new Set(seen.filter((k, i) => seen.indexOf(k) !== i))) err(f, `'${k}' is set more than once (properties, keys, shared)`);
    todos(f, d);
  }
  for (const [app, envs] of Object.entries(gitByApp)) {
    if (new Set(envs.map((e) => e.git)).size > 1) {
      const [bg, name] = app.split('/');
      err(`target/${bg}/*/${name}`, `git.url, git.deployBranch, git.migrationBranch and git.branchPrefix differ between ${envs.map((e) => e.env).join(', ')}: they are per app, set the same values in every env file`);
    }
  }
  for (const [repo, files] of Object.entries(gitByRepo)) {
    const apps = new Set(files.map((x) => x.file.replace(/\/[^/]+\//, '/')));
    // Within one folder the check above already says it.
    if (apps.size > 1 && new Set(files.map((x) => x.git)).size > 1) {
      err(`git.url ${repo}`, `git.deployBranch, git.migrationBranch and git.branchPrefix differ between target/${files.map((x) => x.file).sort().join(', target/')}: one repo is built by one release job, set the same values in every file of the repo`);
    }
  }
  for (const [key, files] of Object.entries(filesByRepoEnv)) {
    const [repo, env] = key.split(' ');
    if (files.length > 1) err(`git.url ${repo}`, `deployed to ${env} by ${files.sort().join(', ')}: one file per env for a repo`);
  }
  for (const [name, pairs] of Object.entries(envsByName)) {
    const at = `target/${[...pairs].sort().join(', target/')}`;
    if (pairs.size > 1) err(at, `both become the Vault name '${name}': rename a folder`);
    // AppRole cac-apply is the admin's; org-logins reads the cac/ jobs' org logins, ci-publish and ci-build the
    // ci/ jobs' target logins (jenkins/vault-init.sh).
    if (name === 'cac-apply') err(at, `the Vault name '${name}' is taken (the admin AppRole): rename a folder`);
    if (name === 'org-logins') err(at, `the Vault name '${name}' is taken (the org logins of the cac/ jobs): rename a folder`);
    if (name === 'ci-publish' || name === 'ci-build') err(at, `the Vault name '${name}' is taken (a target login of the ci/ jobs): rename a folder`);
  }
  // Who reviews a change to an env (B5 §8): one CODEOWNERS line per target/<bg>/<env>/.
  const owners = ['CODEOWNERS', '.github/CODEOWNERS', 'docs/CODEOWNERS'].find((f) => existsSync(join(root, f)));
  const owned = new Set(owners ? readFileSync(join(root, owners), 'utf8').split(/\r?\n/)
    .map((l) => l.trim().split(/\s+/)[0]).filter((p) => p && !p.startsWith('#'))
    .map((p) => p.replace(/^\//, '').replace(/\/(\*\*?)?$/, '')) : []);
  for (const pair of [...new Set(Object.values(envsByName).flatMap((s) => [...s]))].sort()) {
    if (!owned.has(`target/${pair}`)) warnings.push(`target/${pair}/: no line in ${owners ?? 'CODEOWNERS'} (who reviews changes to this env)`);
  }
  return { errors, warnings };
}
