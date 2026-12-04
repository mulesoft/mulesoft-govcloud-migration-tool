/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

// Stop for a running Execute (EXECUTE_STOP_PLAN.md): the user's request marks
// the run; its engine checks before each step, lets the step in progress
// finish, records the rest as not run and ends the run 'stopped'. In memory
// only: a quit ends every run anyway (the startup sweep marks them aborted).

const requested = new Map<number, string>()

export function requestStop(runId: number, actor: string): void {
  if (!requested.has(runId)) requested.set(runId, actor)
}

export const stopRequestedBy = (runId: number): string | undefined => requested.get(runId)

export function clearStop(runId: number): void {
  requested.delete(runId)
}

export const stoppedMessage = (actor: string): string => `Not run: Execute was stopped by ${actor}`
