/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

// cac.yaml v2 readers (docs/B1_7_CAC_PLATFORM.md §3), shared by validate, deploy-config, seed-target and sync-source.
// Envs and spaces are per target BG; a target BG or env names what feeds it with `source:` (default: the same name).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';

export const readCac = (root) => parse(readFileSync(join(root, 'cac.yaml'), 'utf8'));
export const entries = (m) => Object.entries(m && typeof m === 'object' && !Array.isArray(m) ? m : {});

// The source BG or env a target one maps (E3).
export const sourceOf = (name, v) => (typeof v?.source === 'string' && v.source ? v.source : name);

// target.businessGroups.<bg>.environments.<env>: its tier, approvers and spaces.
export const targetEnv = (cac, bg, env) => cac?.target?.businessGroups?.[bg]?.environments?.[env];

// The org ids the migration assistant rewrites: the source root, every source BG and the extra list.
export const sourceOrgIds = (cac) => [...new Set([
  cac?.source?.rootOrg?.orgId,
  ...entries(cac?.source?.businessGroups).map(([, b]) => b?.orgId),
  ...(Array.isArray(cac?.source?.orgIds) ? cac.source.orgIds : []),
].filter(Boolean))];

// Source BG org id -> the org id of the target BG that maps it, so a dependency on another BG's Exchange asset goes to
// that BG's target org, not the app's.
export const orgMap = (cac) => Object.fromEntries(entries(cac?.target?.businessGroups)
  .map(([name, t]) => [cac?.source?.businessGroups?.[sourceOf(name, t)]?.orgId, t?.orgId]).filter(([s, t]) => s && t));

// Every target BG/env with the source BG/env that feeds it.
export const mappings = (cac) => entries(cac?.target?.businessGroups).flatMap(([bg, b]) =>
  entries(b?.environments).map(([env, e]) => ({ bg, env, sourceBg: sourceOf(bg, b), sourceEnv: sourceOf(env, e), value: e ?? {} })));

// Source BG name -> the source env names some target env maps (E1): the only ones sync-source reads.
export const sourceScope = (cac) => {
  const scope = new Map();
  for (const m of mappings(cac)) {
    if (!scope.has(m.sourceBg)) scope.set(m.sourceBg, new Set());
    scope.get(m.sourceBg).add(m.sourceEnv);
  }
  return scope;
};
