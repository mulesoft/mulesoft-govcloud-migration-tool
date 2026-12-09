/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

// The entitlements a business group create (POST /accounts/api/organizations) can carry, by request path. Names match
// the confirmed working Postman create body. globalDeployment is not here: GovCloud has none, and the create fails
// (400 "Can not enable global deployment since parent organization has it disabled") when the target parent has it off.
export interface BgCreateField {
  path: string
  label: string
  kind: 'boolean' | 'number'
  // vCores take decimals (0.1 steps); counts are whole numbers.
  decimals?: boolean
}

export const BG_CREATE_ENTITLEMENTS: readonly BgCreateField[] = [
  { path: 'createSubOrgs', label: 'Can create business groups', kind: 'boolean' },
  { path: 'createEnvironments', label: 'Can create environments', kind: 'boolean' },
  { path: 'vCoresProduction.assigned', label: 'Production vCores', kind: 'number', decimals: true },
  { path: 'vCoresSandbox.assigned', label: 'Sandbox vCores', kind: 'number', decimals: true },
  { path: 'vCoresDesign.assigned', label: 'Design vCores', kind: 'number', decimals: true },
  { path: 'staticIps.assigned', label: 'Static IPs', kind: 'number' },
  { path: 'vpcs.assigned', label: 'VPCs', kind: 'number' },
  { path: 'loadBalancer.assigned', label: 'Load balancers', kind: 'number' },
  { path: 'vpns.assigned', label: 'VPNs', kind: 'number' },
  { path: 'networkConnections.assigned', label: 'Network connections', kind: 'number' },
  { path: 'managedGatewaySmall.assigned', label: 'Managed Flex Gateways (small)', kind: 'number' },
  { path: 'managedGatewayLarge.assigned', label: 'Managed Flex Gateways (large)', kind: 'number' }
]

// Saved in migration_plan_options (module access_management, key bgCreateKey(id)): the values to send instead of the
// source's, by request path. Paths not here go as the source has them.
export type BgCreateOverrides = Record<string, number | boolean>

export const bgCreateKey = (sourceBgId: string): string => `business_groups:${sourceBgId}`

export interface BgCreateFieldView extends BgCreateField {
  source: number | boolean
  // The saved value, if the user changed it.
  saved?: number | boolean
  // What the target parent has left to give: its assigned minus what its business groups already have.
  parentFree?: number
}

// The business group create's request, for the Plan drawer.
export interface BgCreateView {
  name: string
  sourcePath: string
  parent: { name: string; inTarget: boolean; note?: string }
  owner: string
  fields: BgCreateFieldView[]
  // Set when the target parent couldn't be read (no free amounts shown).
  parentReadError?: string
}
