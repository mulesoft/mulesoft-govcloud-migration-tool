/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { closeDb, execute, openDb, query, type RunResult } from '../db'
import { migrate } from '../migrate'
import { renameLegacyFollowUpReasons } from '../legacyFollowUpReasons'
import { followUpHashReason } from '../../../shared/apimTypes'

beforeEach(() => {
  openDb(':memory:', { onOpen: (db) => migrate(db) })
})
afterEach(() => closeDb())

const NOW = new Date('2026-12-21T10:00:00.000Z')

async function wave(): Promise<number> {
  const [res] = await execute<RunResult>(
    'INSERT INTO migration_wave (source_org_id, target_org_id, name, owner, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
    ['src', 'tgt', 'w', 'me', NOW, NOW]
  )
  return Number(res.insertId)
}

async function followUp(waveId: number, module: string, key: string, reason: string): Promise<void> {
  await execute(
    'INSERT INTO migration_follow_up (wave_id, module, category, source_object_id, reason, what_to_do, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    [waveId, module, 'follow_up', key, reason, 'do it', 'me', NOW]
  )
}

async function reasons(): Promise<string[]> {
  const [rows] = await query<Record<string, unknown>[]>('SELECT source_object_id, reason FROM migration_follow_up ORDER BY id')
  return rows.map((r) => `${String(r.source_object_id)} ${String(r.reason)}`)
}

describe('renameLegacyFollowUpReasons', () => {
  it('renames API Manager codes on follow-ups and saved follow-up steps, once', async () => {
    const w = await wave()
    await followUp(w, 'api_manager', 'fu:a', 'D1')
    await followUp(w, 'api_manager', 'fu:b', 'D4')
    await followUp(w, 'api_manager', 'fu:c', 'blocked')
    await followUp(w, 'access_management', 'x', 'D1')
    const [plan] = await execute<RunResult>(
      'INSERT INTO migration_plan (wave_id, module, signature, created_by, created_at) VALUES (?, ?, ?, ?, ?)',
      [w, 'api_manager', 'sig', 'me', NOW]
    )
    await execute(
      'INSERT INTO migration_plan_item (plan_id, seq, category, source_object_id, action, params_json) VALUES (?, ?, ?, ?, ?, ?)',
      [plan.insertId, 1, 'follow_up', 'fu:b', 'manual', JSON.stringify({ object: 'API x', reason: 'D4', todo: 't' })]
    )

    expect(renameLegacyFollowUpReasons()).toBe(3)
    expect(await reasons()).toEqual(['fu:a new_client_credentials', 'fu:b proxy_to_deploy', 'fu:c blocked', 'x D1'])
    const [items] = await query<Record<string, unknown>[]>('SELECT params_json FROM migration_plan_item')
    expect(JSON.parse(String(items[0].params_json))).toEqual({ object: 'API x', reason: 'proxy_to_deploy', todo: 't' })

    expect(renameLegacyFollowUpReasons()).toBe(0)
  })

  it('keeps the follow-up id the old code gave it', () => {
    expect(followUpHashReason('proxy_to_deploy')).toBe('D4')
    expect(followUpHashReason('omni_to_deploy')).toBe('omni_to_deploy')
    expect(followUpHashReason('other')).toBe('other')
  })
})
