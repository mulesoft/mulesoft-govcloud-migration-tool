/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { describe, expect, it } from 'vitest'
import { vpnConnectionBody } from '../privateSpaces'

describe('vpnConnectionBody', () => {
  it('matches the captured request: two tunnels with blank keys so the target generates them', () => {
    const b = vpnConnectionBody({ name: 'migtest-vpn-01', localAsn: '64512', remoteIpAddress: '203.0.113.10', staticRoutes: ['10.60.0.0/16'] })
    expect(b).toEqual({
      name: 'migtest-vpn-01',
      vpns: [
        {
          localAsn: '64512',
          remoteIpAddress: '203.0.113.10',
          staticRoutes: ['10.60.0.0/16'],
          vpnTunnels: [
            { psk: '', ptpCidr: '', startupAction: 'start' },
            { psk: '', ptpCidr: '', startupAction: 'start' }
          ]
        }
      ]
    })
  })
})
