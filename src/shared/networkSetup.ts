/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

// Network Configurations' Set up stage (NETWORK_GUIDED_SETUP_PLAN.md §3): the steps of the picked network object, each
// with the target values typed in and the last Check. The tool writes nothing to the target; a Check only reads.

export type NetworkStepStatus = 'open' | 'done' | 'moved_on'

// match: all fields match and the object is ready. diff: a field differs. missing: not in the target.
// not_ready: it exists but isn't ready to compare (still provisioning, or its network isn't set).
export type NetworkCheckOutcome = 'match' | 'diff' | 'missing' | 'not_ready'

export interface NetworkDiffRow {
  field: string
  expected: string
  actual: string
  ok: boolean
}

export interface NetworkCheckResult {
  outcome: NetworkCheckOutcome
  message: string
  rows: NetworkDiffRow[]
}

export interface NetworkStepState {
  step: string
  inputs: Record<string, string>
  status: NetworkStepStatus
  result?: NetworkCheckResult
  comment?: string
  checkedAt?: string
  updatedAt?: string
  // Who last checked or commented (Report only).
  updatedBy?: string
}

// What the source has for a step, by name: a heading and its items.
export interface SetupFact {
  label: string
  items: string[]
}

export interface NetworkSetupView {
  // The object picked on Discover; absent when none is, or it's gone from the last sync.
  object?: {
    key: string
    category: string
    name: string
    bgId: string
    bgName: string
    summary: Record<string, unknown>
  }
  // The target business group with the same name (G3); absent when there's none yet.
  targetBg?: { id: string; name: string }
  steps: NetworkStepState[]
  // Per step, what the source has (steps that show more than the object's own fields).
  source?: Record<string, SetupFact[]>
}

// The steps of each top object, in order. Their texts are in the renderer (NetworkSetup.tsx). A placeholder step
// shows what the source has, greyed out, with no Check or comment, and doesn't hold up the next step.
export const NETWORK_SETUP_STEPS: Record<string, { key: string; title: string; inputs: string[]; placeholder?: boolean }[]> = {
  network_isolation: [
    { key: 'private-space', title: 'Private Space', inputs: ['name', 'cidr'] },
    { key: 'environments', title: 'Environments and business groups', inputs: [] },
    { key: 'tls', title: 'Domain and TLS', inputs: [] },
    { key: 'connections', title: 'Connections', inputs: [] },
    // A Private Space has no Internal DNS option (user, 2026-12-21): the VPC's DNS is shown for reference only.
    { key: 'dns', title: 'Internal DNS', inputs: [], placeholder: true },
    { key: 'firewall', title: 'Firewall rules', inputs: [] },
    { key: 'reserved', title: 'Reserved ranges', inputs: [] }
  ]
}

export const TARGET_SPACE_REGION = 'us-gov-east-1'

// Report (NETWORK_GUIDED_SETUP_PLAN.md §5): Set up's progress per object worked on in the wave.
export interface NetworkSetupReportStep {
  step: string
  title: string
  placeholder?: boolean
  status: NetworkStepStatus
  outcome?: NetworkCheckOutcome
  message?: string
  comment?: string
  checkedAt?: string
  updatedBy?: string
  updatedAt?: string
}

export interface NetworkSetupReportObject {
  key: string
  category: string
  // The key when the object isn't in the last sync any more (gone).
  name: string
  bgName: string
  targetBgName?: string
  gone?: boolean
  // The object picked on Discover now.
  picked: boolean
  steps: NetworkSetupReportStep[]
}

export interface NetworkSetupReport {
  objects: NetworkSetupReportObject[]
}

// Every step of the category, in order, with what's saved; a step never checked or commented is open.
export function setupReportSteps(category: string, saved: NetworkStepState[]): NetworkSetupReportStep[] {
  return (NETWORK_SETUP_STEPS[category] ?? []).map((def) => {
    const s = saved.find((x) => x.step === def.key)
    return {
      step: def.key,
      title: def.title,
      ...(def.placeholder && { placeholder: true }),
      status: def.placeholder ? 'open' : (s?.status ?? 'open'),
      ...(s?.result && !def.placeholder && { outcome: s.result.outcome, message: s.result.message }),
      ...(s?.comment && { comment: s.comment }),
      ...(s?.checkedAt && { checkedAt: s.checkedAt }),
      ...(s?.updatedBy && { updatedBy: s.updatedBy }),
      ...(s?.updatedAt && { updatedAt: s.updatedAt })
    }
  })
}
