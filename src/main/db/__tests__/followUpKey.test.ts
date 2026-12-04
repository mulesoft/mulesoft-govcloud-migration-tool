/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { describe, expect, it } from 'vitest'
import { discoverKey } from '../repositories/followUpKey'

describe('discoverKey (F12: the Discover row a follow-up shows on)', () => {
  it('Access Management, Runtime Manager and Network: the step is the row', () => {
    expect(discoverKey('access_management', 'teams', 't1')).toEqual({ category: 'teams', objectId: 't1', link: 'self' })
    expect(discoverKey('runtime_manager', 'applications', 'bg/env/app')).toEqual({ category: 'applications', objectId: 'bg/env/app', link: 'self' })
  })

  it('Exchange: a version shows on its asset; external dependencies on none', () => {
    expect(discoverKey('exchange', 'rest-api', 'g/a/1.0.0')).toEqual({ category: 'rest-api', objectId: 'g/a', link: 'self' })
    expect(discoverKey('exchange', 'external', 'x/y/1.0.0').link).toBe('none')
  })

  it('API Manager: own rows, and parts on their instance', () => {
    expect(discoverKey('api_manager', 'instance', 'inst:bg/env/1')).toEqual({ category: 'instances', objectId: 'bg/env/1', link: 'self' })
    expect(discoverKey('api_manager', 'automated_policy', 'ap:bg/env/9')).toEqual({ category: 'automated_policies', objectId: 'bg/env/9', link: 'self' })
    expect(discoverKey('api_manager', 'client_app', 'app:42')).toEqual({ category: 'client_apps', objectId: '42', link: 'self' })
    expect(discoverKey('api_manager', 'policy', 'pol:bg/env/1/7')).toEqual({ category: 'instances', objectId: 'bg/env/1', link: 'parent' })
    expect(discoverKey('api_manager', 'tier', 'tier:bg/env/1/3')).toEqual({ category: 'instances', objectId: 'bg/env/1', link: 'parent' })
    expect(discoverKey('api_manager', 'group_tier', 'gtier:bg/env/5/3')).toEqual({ category: 'group_instances', objectId: 'bg/env/5', link: 'parent' })
    expect(discoverKey('api_manager', 'contract', 'ctr:bg/env/api/1/8')).toEqual({ category: 'instances', objectId: 'bg/env/1', link: 'parent' })
    expect(discoverKey('api_manager', 'contract', 'ctr:bg/env/group/5/8')).toEqual({ category: 'group_instances', objectId: 'bg/env/5', link: 'parent' })
    expect(discoverKey('api_manager', 'api_group', 'grp:bg/g1').link).toBe('none')
    expect(discoverKey('api_manager', 'follow_up', 'fu:abc').link).toBe('none')
  })

  it('Anypoint MQ: queues (dead-letter too), exchanges, and bindings on their exchange', () => {
    expect(discoverKey('anypoint_mq', 'mq_dead_letter_queues', 'queue:bg/env/r/q')).toEqual({ category: 'mq_queues', objectId: 'bg/env/r/q', link: 'self' })
    expect(discoverKey('anypoint_mq', 'mq_exchanges', 'exchange:bg/env/r/e')).toEqual({ category: 'mq_exchanges', objectId: 'bg/env/r/e', link: 'self' })
    expect(discoverKey('anypoint_mq', 'mq_bindings', 'binding:bg/env/r/e/q')).toEqual({ category: 'mq_exchanges', objectId: 'bg/env/r/e', link: 'parent' })
    expect(discoverKey('anypoint_mq', 'follow_up', 'client_app:bg/env').link).toBe('none')
  })
})
