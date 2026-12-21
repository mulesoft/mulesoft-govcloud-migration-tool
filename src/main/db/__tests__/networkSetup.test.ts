/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { afterAll, beforeAll, expect, it } from 'vitest'
import { closeDb, openDb, query, type Row } from '../db'
import { migrate } from '../migrate'
import * as waves from '../repositories/waves'
import * as steps from '../repositories/networkSetup'

// network_setup_step (NETWORK_GUIDED_SETUP_PLAN.md §3): saved per wave, object and step; upsert; gone with the wave.

beforeAll(() => {
  openDb(':memory:', { onOpen: (db) => migrate(db) })
})
afterAll(() => closeDb())

it('saves, updates and reads a step, and drops it with its wave', async () => {
  const w = await waves.createWave({ sourceOrgId: 'root', targetOrgId: 'tgt', name: 'W1', owner: 'me' })
  const key = 'bg1/vpc-1'
  const result = { outcome: 'not_ready' as const, message: 'still being set up', rows: [{ field: 'Status', expected: 'Ready', actual: 'Unavailable', ok: false }] }
  await steps.saveStep({ waveId: w.id, objectKey: key, actor: 'me', state: { step: 'private-space', inputs: { name: 'a', cidr: '10.0.0.0/22' }, status: 'open', result, checkedAt: '2026-12-21T10:00:00.000Z' } })
  await steps.saveStep({ waveId: w.id, objectKey: key, actor: 'me', state: { step: 'private-space', inputs: { name: 'a', cidr: '10.0.0.0/22' }, status: 'moved_on', result, comment: 'waiting', checkedAt: '2026-12-21T10:00:00.000Z' } })
  const [s] = await steps.getSteps(w.id, key)
  expect(s).toMatchObject({ step: 'private-space', status: 'moved_on', comment: 'waiting', inputs: { cidr: '10.0.0.0/22' }, checkedAt: '2026-12-21T10:00:00.000Z' })
  expect(s.result?.rows[0].actual).toBe('Unavailable')
  expect(await steps.getSteps(w.id, 'bg1/other')).toEqual([])
  await steps.saveStep({ waveId: w.id, objectKey: 'bg1/vpc-2', actor: 'you', state: { step: 'private-space', inputs: {}, status: 'open' } })
  const all = await steps.getWaveSteps(w.id)
  expect([...all.keys()]).toEqual(['bg1/vpc-1', 'bg1/vpc-2'])
  expect(all.get('bg1/vpc-2')?.[0].updatedBy).toBe('you')
  await query('PRAGMA foreign_keys = ON')
  await query('DELETE FROM migration_wave WHERE id = ?', [w.id])
  const [rows] = await query<Row[]>('SELECT COUNT(*) AS n FROM network_setup_step')
  expect(Number(rows[0].n)).toBe(0)
})
