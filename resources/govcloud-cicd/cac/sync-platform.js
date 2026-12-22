/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

// cac sync-platform: business groups, their environments and (target) the spaces each env can deploy to, from both
// orgs into cac.yaml (read-only GETs; docs/B1_7_CAC_PLATFORM.md §3-4).
// Rewrites only what sync owns: rootOrg, orgId, env id and type, spaces. A new BG or env gets the people-owned
// defaults once (E2): sandbox -> tier TODO, production -> tier prod + approvers TODO, defaultSpace TODO. A target BG
// or env is added only if its source BG has one of its name (F53); one already in cac.yaml is always synced.
// Never deletes: what an org no longer has is reported as gone. A name whose id now has another name is reported as
// renamed and left alone (people's fields are keyed by name). Comments and layout of cac.yaml are kept.
// Needs SOURCE_TOKEN and TARGET_TOKEN (one per side read), or the orgs saved by an earlier run. Names and ids only.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseDocument, isMap, visit } from 'yaml';
import { entries, mappings } from './platform.js';

export const TOKENS = { source: 'SOURCE_TOKEN', target: 'TARGET_TOKEN' };
// Each login's host (org-login.sh, F54); cac.yaml <side>.controlPlaneUri when not set.
export const HOSTS = { source: 'SOURCE_URI', target: 'TARGET_URI' };

const client = (base, token) => async (path) => {
  const res = await fetch(base + path, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' } });
  if (!res.ok) throw Object.assign(new Error(`GET ${path}: HTTP ${res.status}`), { status: res.status });
  return res.json();
};

// 401/403/404 on a BG: the login can't see it. It is skipped, not an error (and not `gone`).
const denied = (e) => [401, 403, 404].includes(e.status);

// The login's root org: a user's org (JWT bearer, on behalf of the user), or the top parent of a connected app's org (client credentials).
async function rootOf(get) {
  const me = await get('/accounts/api/me');
  if (me.user?.organization?.id) return me.user.organization.id;
  if (!me.client?.org_id) throw new Error('GET /accounts/api/me: no organization');
  const org = await get(`/accounts/api/organizations/${me.client.org_id}`);
  return (org.parentOrganizationIds ?? [])[0] ?? org.id ?? me.client.org_id;
}

// The org tree with its envs and, with spaces, the CH2 spaces each env can deploy to. Read as the migration tool
// does (catalog/structure.ts): the root, /hierarchy, then each BG's envs. BGs the login can't read are in `skipped`.
export async function readOrg(get, rootId, { spaces = false } = {}) {
  const own = await rootOf(get);
  if (rootId && rootId !== own) throw new Error(`the login is for org ${own}, but cac.yaml rootOrg is ${rootId}: use a login of that org`);
  const tree = await get(`/accounts/api/organizations/${own}/hierarchy`);
  const bgs = [];
  const walk = (o) => { bgs.push({ name: o.name, orgId: o.id }); (o.subOrganizations ?? []).forEach(walk); };
  walk(tree);
  const ps = new Map(), read = [], skipped = [];
  for (const bg of bgs) {
    try {
      // No limit/offset: the source login got 403 on every BG with them (F51); cac/sync reads it plain too. A
      // parent's list can include its children's envs: keep the BG's own.
      bg.envs = ((await get(`/accounts/api/organizations/${bg.orgId}/environments`)).data ?? [])
        .filter((e) => e.type !== 'design' && (e.organizationId ?? bg.orgId) === bg.orgId).map(({ name, id, type }) => ({ name, id, type }));
      if (spaces) {
        const ts = (await get(`/runtimefabric/api/organizations/${bg.orgId}/targets`))
          .filter((t) => /^(shared|private)-space$/.test(t.type) && t.isAvailableForDeployments !== false);
        for (const t of ts) if (t.type === 'private-space' && !ps.has(t.id)) {
          ps.set(t.id, (await get(`/runtimefabric/api/organizations/${bg.orgId}/privatespaces/${t.id}`)).environments ?? {});
        }
        // The rule anypoint.sh deploy checks: a private space takes some env types and BGs; a shared space every env.
        const takes = (t, e) => {
          if (t.type === 'shared-space') return true;
          const p = ps.get(t.id), pt = String(p.type ?? 'all').toLowerCase(), b = p.businessGroups ?? ['all'];
          return (pt === 'all' || pt === String(e.type).toLowerCase()) && (b.includes('all') || b.includes(bg.orgId));
        };
        for (const e of bg.envs) {
          e.spaces = ts.filter((t) => takes(t, e)).map((t) => {
            const region = t.region ?? t.nodes?.[0]?.location;
            return { name: t.name, value: { id: t.id, type: t.type, ...(region ? { region } : {}) } };
          });
        }
      }
      read.push(bg);
    } catch (e) {
      if (!denied(e)) throw e;
      skipped.push({ name: bg.name, orgId: bg.orgId, status: e.status });
    }
  }
  // Not one BG readable: more likely the login than permissions.
  if (!read.length) throw new Error(`the login can read no business group (${skipped.map((s) => `${s.name}: HTTP ${s.status}`).join(', ')})`);
  return { root: { name: tree.name, orgId: tree.id }, bgs: read, skipped };
}

// Writes one side's org into the document; appends to report. With `match` (target: cac.yaml's source BGs), a BG or
// env not in cac.yaml yet is added only if its source (the BG's source:, default the same name) has that name; the
// others are listed in one note each (F53).
export function applyOrg(doc, side, org, report, { match } = {}) {
  const cur = doc.toJS()?.[side] ?? {};
  const label = (...p) => `${side} ${p.join('/')}`;
  // A flow map ({ orgId: … }) can't hold block children: switch it to block before adding under it.
  const block = (path) => { const n = doc.getIn(path, true); if (isMap(n)) n.flow = false; };
  const put = (path, value, flow = false) => doc.setIn(path, doc.createNode(value, { flow }));
  // A missing key goes in at `index` (ids first), not at the end of the map.
  const insert = (path, key, value, index, flow = false) =>
    doc.getIn(path, true).items.splice(index, 0, doc.createPair(key, value, { flow }));
  const field = (path, value, what, index) => {
    const old = doc.getIn(path);
    if (old === value) return;
    if (old === undefined || old === null) report.filled++;
    else report.changed.push(`${what}: ${old} -> ${value}`);
    if (old === undefined && index !== undefined && isMap(doc.getIn(path.slice(0, -1), true))) insert(path.slice(0, -1), path.at(-1), value, index);
    else doc.setIn(path, value);
  };

  if (!isMap(doc.getIn([side, 'rootOrg'], true))) insert([side], 'rootOrg', {}, 1, true);
  field([side, 'rootOrg', 'name'], org.root.name, label('rootOrg', 'name'));
  field([side, 'rootOrg', 'orgId'], org.root.orgId, label('rootOrg', 'orgId'));
  // Not read is not gone: a BG the login can't access is kept and noted.
  const unread = (n, v) => (org.skipped ?? []).some((s) => s.orgId === v?.orgId || (s.name && s.name === n));
  if (!isMap(doc.getIn([side, 'businessGroups'], true))) put([side, 'businessGroups'], {});
  block([side, 'businessGroups']);

  const curBgs = entries(cur.businessGroups), names = new Set(), nomatch = [], nomatchEnvs = [];
  for (const bg of org.bgs) {
    if (names.has(bg.name)) { report.notes.push(`${label(bg.name)}: another business group has this name; ${bg.orgId} is not added`); continue; }
    names.add(bg.name);
    const moved = curBgs.find(([n, v]) => v?.orgId === bg.orgId && n !== bg.name);
    if (moved) { report.renamed.push(`${label(moved[0])} -> ${bg.name} (org ${bg.orgId}): rename it in cac.yaml by hand`); continue; }
    const bp = [side, 'businessGroups', bg.name], had = cur.businessGroups?.[bg.name];
    if (!had && match && !match[bg.name]) { nomatch.push(bg.name); continue; }
    const srcEnvs = match?.[had?.source ?? bg.name]?.environments ?? {};
    if (!had) { put(bp, { orgId: bg.orgId }); report.added.push(label(bg.name)); }
    else field([...bp, 'orgId'], bg.orgId, label(bg.name, 'orgId'), 0);
    block(bp);
    if (!isMap(doc.getIn([...bp, 'environments'], true))) put([...bp, 'environments'], {});
    block([...bp, 'environments']);

    const curEnvs = entries(had?.environments);
    for (const e of bg.envs) {
      const movedE = curEnvs.find(([n, v]) => v?.id === e.id && n !== e.name);
      if (movedE) { report.renamed.push(`${label(bg.name, movedE[0])} -> ${e.name} (env ${e.id}): rename it in cac.yaml by hand`); continue; }
      const ep = [...bp, 'environments', e.name], hadE = had?.environments?.[e.name];
      if (!hadE && match && !srcEnvs[e.name]) { nomatchEnvs.push(`${bg.name}/${e.name}`); continue; }
      if (!hadE) {
        // E2: people pick the tier; a production env is prod and waits for its approvers.
        const fresh = side === 'source' ? { id: e.id, type: e.type }
          : { id: e.id, type: e.type, ...(e.type === 'production' ? { tier: 'prod', approvers: 'TODO' } : { tier: 'TODO' }), defaultSpace: 'TODO', spaces: {} };
        put(ep, fresh, side === 'source');
        report.added.push(label(bg.name, e.name) + (side === 'target' ? ` (${e.type}, tier ${fresh.tier}${fresh.approvers ? ', approvers TODO' : ''}, ${e.spaces.length} spaces)` : ''));
      } else {
        field([...ep, 'id'], e.id, label(bg.name, e.name, 'id'), 0);
        field([...ep, 'type'], e.type, label(bg.name, e.name, 'type'), 1);
      }
      if (side !== 'target') continue;
      const sp = [...ep, 'spaces'];
      if (!isMap(doc.getIn(sp, true))) put(sp, {});
      block(sp);
      for (const { name, value } of e.spaces) {
        const old = hadE?.spaces?.[name];
        if (JSON.stringify(old) === JSON.stringify(value)) continue;
        if (hadE && old === undefined) report.added.push(label(bg.name, e.name, name));
        else if (old && Object.keys(old).length) report.changed.push(`${label(bg.name, e.name, name)}: ${JSON.stringify(old)} -> ${JSON.stringify(value)}`);
        else if (hadE) report.filled++;
        put([...sp, name], value, true);
      }
      for (const [s] of entries(hadE?.spaces)) if (!e.spaces.some((x) => x.name === s)) report.gone.push(`${label(bg.name, e.name, s)} (the env can't deploy to it; kept)`);
    }
    for (const [n, v] of curEnvs) if (!bg.envs.some((e) => e.name === n || e.id === v?.id)) report.gone.push(`${label(bg.name, n)} (not in the org; kept)`);
  }
  for (const [n, v] of curBgs) {
    if (org.bgs.some((b) => b.name === n || b.orgId === v?.orgId)) continue;
    if (unread(n, v)) report.notes.push(`${label(n)}: not read (the login has no access); kept`);
    else report.gone.push(`${label(n)} (not in the org; kept)`);
  }
  if (nomatch.length) report.notes.push(`${side}: ${nomatch.length} business groups not added, no source business group has their name (add one by hand with source: to bring it in): ${nomatch.join(', ')}`);
  if (nomatchEnvs.length) report.notes.push(`${side}: ${nomatchEnvs.length} environments not added, their source business group has no environment of their name (add one by hand with source: to bring it in): ${nomatchEnvs.join(', ')}`);
}

// Source envs no target env maps (not app-synced, E1), and target envs whose mapped source is not in cac.yaml.
export function mappingReport(cac) {
  const maps = mappings(cac), used = new Set(maps.map((m) => `${m.sourceBg}/${m.sourceEnv}`));
  const unmapped = [];
  for (const [bg, b] of entries(cac?.source?.businessGroups)) for (const [e] of entries(b?.environments)) if (!used.has(`${bg}/${e}`)) unmapped.push(`${bg}/${e}`);
  const nosource = maps.filter((m) => !cac?.source?.businessGroups?.[m.sourceBg]?.environments?.[m.sourceEnv])
    .map((m) => `${m.bg}/${m.env} (maps source ${m.sourceBg}/${m.sourceEnv})`);
  return { unmapped, nosource };
}

// orgs: what readOrg returned per side, from an earlier run (cac/sync reads the orgs once, in its Platform stage, and
// applies them to the cac/_platform branch later without a token). Returned as `orgs` either way.
export async function syncPlatform(root, { sides, orgs: saved } = {}) {
  const doc = parseDocument(readFileSync(join(root, 'cac.yaml'), 'utf8'));
  if (doc.errors.length) throw new Error(`cac.yaml: ${doc.errors[0].message}`);
  if (doc.get('schemaVersion') !== 2) throw new Error('cac.yaml is not schemaVersion 2');
  const report = { roots: [], added: [], changed: [], renamed: [], gone: [], notes: [], filled: 0 };
  const orgs = {};
  for (const side of sides ?? (saved ? Object.keys(saved) : ['source', 'target'])) {
    let org = saved?.[side];
    if (!org) {
      const base = String(process.env[HOSTS[side]] || doc.getIn([side, 'controlPlaneUri']) || '').replace(/\/$/, '');
      if (!/^https:\/\//.test(base)) throw new Error(`the ${side} host is not set: ${HOSTS[side]} (the login's host) or cac.yaml ${side}.controlPlaneUri`);
      const token = process.env[TOKENS[side]];
      if (!token) throw new Error(`${TOKENS[side]} is not set (a read-only login to the ${side} org)`);
      org = await readOrg(client(base, token), doc.getIn([side, 'rootOrg', 'orgId']), { spaces: side === 'target' })
        .catch((e) => { throw Object.assign(new Error(`${side} (${TOKENS[side]}): ${e.message}`), { status: e.status }); });
    }
    orgs[side] = org;
    report.roots.push(`${side} ${org.root.name} (${org.root.orgId}): ${org.bgs.length} business groups, ${org.bgs.reduce((n, b) => n + b.envs.length, 0)} envs`);
    for (const s of org.skipped ?? []) report.notes.push(`${side} org ${s.name ? `${s.name} ` : ''}${s.orgId}: HTTP ${s.status}, skipped (the login has no access)`);
    // Target BGs and envs come in only with a source one of the same name (people map other names with source:).
    applyOrg(doc, side, org, report, side === 'target' ? { match: doc.toJS()?.source?.businessGroups ?? {} } : {});
  }
  // An empty map stays inline (`environments: {}`).
  visit(doc, { Map: (_, n) => { if (!n.items.length) n.flow = true; } });
  Object.assign(report, mappingReport(doc.toJS()));
  return { text: doc.toString({ lineWidth: 0 }), report, orgs };
}
