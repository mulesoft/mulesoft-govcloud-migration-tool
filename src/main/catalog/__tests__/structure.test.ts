/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { beforeEach, describe, expect, it, vi } from 'vitest'

// Root R with sub-BGs A and B; `denied` maps a BG id to the HTTP status its
// /environments call fails with.
const api = vi.hoisted(() => ({ denied: new Map<string, number>(), expired: false }))

vi.mock('../../logging/logger', () => ({ logInfo: vi.fn(), logError: vi.fn() }))
vi.mock('../../anypoint/authenticate', () => ({ sessionExpired: () => api.expired }))
vi.mock('../../db/repositories/catalog', () => ({
  getCatalogObjects: vi.fn(async () => []),
  getCatalogRefresh: vi.fn(async () => undefined),
  replaceCatalogUnit: vi.fn(async () => undefined),
  upsertCatalogObject: vi.fn(async () => undefined)
}))
vi.mock('../../anypoint/httpClient', () => ({
  requireSession: () => ({ orgId: 'R' }),
  httpStatusOf: (err: { status?: number }) => err.status,
  authedGet: async () => ({ id: 'R', name: 'Root', subOrganizations: [{ id: 'A', name: 'Alpha' }, { id: 'B', name: 'Beta' }] }),
  paginate: async (_label: string, path: string) => {
    const bg = path.split('/')[4]
    const status = api.denied.get(bg)
    if (status) throw Object.assign(new Error(`source: GET ${path} failed (HTTP ${status})`), { status })
    return [{ id: `${bg}-env`, name: `${bg} env`, organizationId: bg }]
  }
}))

import { clearCatalogSession, structure } from '../structure'

beforeEach(() => {
  api.denied.clear()
  api.expired = false
  clearCatalogSession('source')
})

describe('structure — business groups the user can’t read', () => {
  it.each([401, 403, 404])('lists a BG whose environments return HTTP %i with none', async (status) => {
    api.denied.set('A', status)
    const s = await structure('source', { refresh: true })
    expect(s.businessGroups.map((b) => b.id)).toEqual(['R', 'A', 'B'])
    expect(s.environments.map((e) => e.id).sort()).toEqual(['B-env', 'R-env'])
  })

  it('also skips the root BG', async () => {
    api.denied.set('R', 401)
    const s = await structure('source', { refresh: true })
    expect(s.environments.map((e) => e.id).sort()).toEqual(['A-env', 'B-env'])
  })

  it('fails when no BG is readable', async () => {
    for (const bg of ['R', 'A', 'B']) api.denied.set(bg, 401)
    await expect(structure('source', { refresh: true })).rejects.toThrow('HTTP 401')
  })

  it('fails when the session has expired', async () => {
    api.denied.set('A', 401)
    api.expired = true
    await expect(structure('source', { refresh: true })).rejects.toThrow('HTTP 401')
  })

  it('fails on other errors', async () => {
    api.denied.set('A', 500)
    await expect(structure('source', { refresh: true })).rejects.toThrow('HTTP 500')
  })
})
