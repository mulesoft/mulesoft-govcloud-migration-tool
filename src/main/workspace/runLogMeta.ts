/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { getSession } from '../anypoint/authenticate'
import * as runs from '../db/repositories/runs'
import type { LogRunKind, LogRunMeta, LogRunStatus } from '../logging/runLog'

// Header fields of a workspace log run (RUN_LOGS_PLAN.md §2.1): who, which orgs, which wave.
export function logRunMeta(kind: LogRunKind, module: unknown, waveId: unknown, scopeLabel?: string): LogRunMeta {
  const source = getSession('source')
  const target = getSession('target')
  const wave = Number(waveId)
  return {
    kind,
    module: typeof module === 'string' && module ? module : 'unknown',
    waveId: Number.isSafeInteger(wave) && wave > 0 ? wave : null,
    scopeLabel,
    sourceOrgId: source?.orgId,
    targetOrgId: target?.orgId,
    startedBy: source?.username || target?.username || 'unknown'
  }
}

export function executeLogMeta(
  module: string,
  runId: number,
  run: { planId: number; waveId: number; actor: string }
): LogRunMeta {
  return { ...logRunMeta('execute', module, run.waveId), runId, planId: run.planId, startedBy: run.actor }
}

// An Execute log run ends with its run's status.
export async function executeLogStatus(runId: number): Promise<LogRunStatus> {
  const status = await runs.getRunStatus(runId)
  return status && status !== 'running' ? status : 'failed'
}
