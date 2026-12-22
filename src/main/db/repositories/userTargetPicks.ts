/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { execute, query, type Row } from '../db'
import { parseJson } from './jsonParam'
import type { UserPick } from '../userMatch'
import type { UserMatchInfo } from '../../../shared/workspaceTypes'

// user_target_pick (schema v8, USER_ONBOARDING_PLAN.md P4): the target user chosen by hand for a source user.

export async function getUserPicks(sourceOrgId: string, targetOrgId: string): Promise<Map<string, UserPick & { targetUsername: string | null }>> {
  const [rows] = await query<Row[]>(
    `SELECT source_user_id, target_user_id, target_username, picked_by, picked_at
       FROM user_target_pick WHERE source_org_id = ? AND target_org_id = ?`,
    [sourceOrgId, targetOrgId]
  )
  return new Map(
    rows.map((r) => [
      String(r.source_user_id),
      {
        targetUserId: (r.target_user_id as string | null) ?? null,
        targetUsername: (r.target_username as string | null) ?? null,
        by: String(r.picked_by),
        at: String(r.picked_at)
      }
    ])
  )
}

// target null = "None of these".
export async function saveUserPick(args: {
  sourceOrgId: string
  targetOrgId: string
  sourceUserId: string
  target: { id: string; username: string } | null
  actor: string
}): Promise<void> {
  await execute(
    `INSERT INTO user_target_pick (source_org_id, target_org_id, source_user_id, target_user_id, target_username, picked_by, picked_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (source_org_id, target_org_id, source_user_id) DO UPDATE SET
       target_user_id = excluded.target_user_id, target_username = excluded.target_username,
       picked_by = excluded.picked_by, picked_at = excluded.picked_at`,
    [args.sourceOrgId, args.targetOrgId, args.sourceUserId, args.target?.id ?? null, args.target?.username ?? null, args.actor, new Date()]
  )
}

export async function clearUserPick(sourceOrgId: string, targetOrgId: string, sourceUserId: string): Promise<void> {
  await execute('DELETE FROM user_target_pick WHERE source_org_id = ? AND target_org_id = ? AND source_user_id = ?', [
    sourceOrgId,
    targetOrgId,
    sourceUserId
  ])
}

// Target user id -> the source user (username) it is chosen for by hand.
export async function pickedTargets(sourceOrgId: string, targetOrgId: string): Promise<Map<string, { sourceUserId: string; username: string }>> {
  const [rows] = await query<Row[]>(
    `SELECT p.target_user_id, p.source_user_id, u.username FROM user_target_pick p LEFT JOIN users u ON u.id = p.source_user_id
      WHERE p.source_org_id = ? AND p.target_org_id = ? AND p.target_user_id IS NOT NULL`,
    [sourceOrgId, targetOrgId]
  )
  return new Map(
    rows.map((r) => [String(r.target_user_id), { sourceUserId: String(r.source_user_id), username: String(r.username ?? r.source_user_id) }])
  )
}

// A source user's mapping as the last Users sync left it; null = not synced yet.
export async function getUserMatch(
  sourceOrgId: string,
  targetOrgId: string,
  sourceUserId: string
): Promise<{ reconcileStatus: string; detail: string | null; match: UserMatchInfo | null } | null> {
  const [rows] = await query<Row[]>(
    `SELECT reconcile_status, detail, match_json FROM object_migration_mapping
      WHERE source_org_id = ? AND target_org_id = ? AND category = 'users' AND source_object_id = ?`,
    [sourceOrgId, targetOrgId, sourceUserId]
  )
  const r = rows[0]
  if (!r) return null
  return { reconcileStatus: String(r.reconcile_status), detail: (r.detail as string | null) ?? null, match: parseJson<UserMatchInfo>(r.match_json) }
}
