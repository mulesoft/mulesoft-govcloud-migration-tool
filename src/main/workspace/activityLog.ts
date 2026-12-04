/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { logError, logInfo } from '../logging/logger'
import { withLogStep } from '../logging/runLog'
import type { PlanItem, RunItemStatus, StepDetails } from '../../shared/workspaceTypes'

// Action lines for the session log (RUN_LOGS_PLAN.md §2.7): what the user did and the
// state it left (selection, plan, run), and each Execute step's outcome naming the
// object. logger.ts redacts every line, so error text keeps its masking.

const MODULE_LABEL: Record<string, string> = {
  access_management: 'Access Management',
  exchange: 'Exchange',
  api_manager: 'API Manager',
  anypoint_mq: 'Anypoint MQ',
  runtime_manager: 'Runtime Manager',
  network_configurations: 'Network Configurations'
}

export const moduleName = (m: string): string => MODULE_LABEL[m] ?? m

// "create 3, skip 2" — counts in first-seen order.
export function countText<T>(xs: Iterable<T>, key: (x: T) => string): string {
  const counts = new Map<string, number>()
  for (const x of xs) counts.set(key(x), (counts.get(key(x)) ?? 0) + 1)
  return [...counts].map(([k, n]) => `${k} ${n}`).join(', ')
}

// "step #4 api_instances "Orders API" (api:bg/env/123)"
export function stepText(it: PlanItem): string {
  const what = it.name && it.name !== it.sourceObjectId ? `"${it.name}" (${it.sourceObjectId})` : it.sourceObjectId
  return `step #${it.seq} ${it.category} ${what}`
}

// One Execute step's outcome, filed under the step (plan step, category, object).
export function logStepOutcome(runId: number, it: PlanItem, status: RunItemStatus, message?: string, details?: StepDetails): Promise<void> {
  if (status === 'running') return Promise.resolve()
  return withLogStep({ seq: it.seq, category: it.category, objectId: it.sourceObjectId }, async () => {
    const line = `Execute run #${runId}: ${stepText(it)} ${status}${message ? `: ${message}` : ''}`
    if (status === 'failed') logError(line)
    else logInfo(line)
    // The step's details, one line per section, so the log names what the Report row only counts.
    if (details?.source || details?.target) logInfo(`  Source: ${details.source ?? '-'} → Target: ${details.target ?? '-'}`)
    for (const s of details?.sections ?? []) {
      logInfo(`  ${s.kind === 'manual' ? 'To do by hand — ' : ''}${s.title}: ${s.items.join('; ')}${s.note ? ` (${s.note})` : ''}`)
    }
  })
}

// The run's finish line: status and the steps' outcomes.
export function logRunFinished(runId: number, status: string, outcomes: Map<number, { status: RunItemStatus }>): void {
  const line = `Execute run #${runId} finished ${status}: ${countText(outcomes.values(), (o) => o.status) || 'no steps'}`
  if (status === 'failed') logError(line)
  else logInfo(line)
}
