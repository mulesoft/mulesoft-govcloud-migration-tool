/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import type { ConsolidatedReport, ConsolidatedRow, ConsolidatedStep } from '../../../shared/workspaceTypes'
import { encodeDownload } from '../../../shared/csvEncoding'
import { getCsvEncoding } from './csvEncoding'
import { assetStatusText } from './workspaceView'

// Report exports: CSV cells and files, and the consolidated report's CSV (F55).

// Quoted when needed; a leading = + - @ is escaped so spreadsheets don't run it.
export function csvCell(v: unknown): string {
  let s = v === null || v === undefined ? '' : String(v)
  if (/^[=+\-@]/.test(s)) s = `'${s}`
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export function toCsv<T>(rows: T[], columns: (keyof T)[]): string {
  return [columns.join(','), ...rows.map((r) => columns.map((c) => csvCell(r[c])).join(','))].join('\n')
}

export function download(name: string, type: string, body: string): void {
  const url = URL.createObjectURL(new Blob([encodeDownload(type, body, getCsvEncoding())], { type }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  URL.revokeObjectURL(url)
}

const DONE = new Set(['created', 'updated', 'invited'])

// A list of steps as counts: done, failed, skipped, running, not run.
export function stepCounts(steps: ConsolidatedStep[]): { done: number; failed: number; skipped: number; running: number; notRun: number } {
  const c = { done: 0, failed: 0, skipped: 0, running: 0, notRun: 0 }
  for (const s of steps) {
    const st = s.run?.status
    if (!st) c.notRun++
    else if (DONE.has(st)) c.done++
    else if (st === 'failed') c.failed++
    else if (st === 'running') c.running++
    else c.skipped++
  }
  return c
}

const summaryText = (v: unknown): string => (v == null ? '' : Array.isArray(v) ? v.join('; ') : typeof v === 'object' ? JSON.stringify(v) : String(v))

const COLUMNS = [
  'rowType',
  'type',
  'category',
  'name',
  'sourceObjectId',
  'parentType',
  'parentName',
  'parentObjectId',
  'businessGroup',
  'environment',
  'status',
  'reconcileStatus',
  'differingFields',
  'acknowledgedAt',
  'ackReason',
  'targetObjectId',
  'targetObjectName',
  'lastSyncedAt',
  'selected',
  'planAction',
  'planReason',
  'inCurrentPlan',
  'lastRunId',
  'lastRunStatus',
  'lastRunMessage',
  'lastRunFinishedAt',
  'partsDone',
  'partsFailed',
  'partsSkipped',
  'partsNotRun',
  'openFollowUps',
  'followUpNotes',
  'detail'
] as const

type CsvRow = Partial<Record<(typeof COLUMNS)[number] | `summary.${string}`, unknown>>

const stepFields = (s: ConsolidatedStep | null): CsvRow => ({
  planAction: s?.action,
  planReason: s?.reason,
  inCurrentPlan: s ? (s.inCurrentPlan ? 'yes' : 'no') : undefined,
  lastRunId: s?.run?.runId,
  lastRunStatus: s?.run?.status ?? (s ? 'not run' : undefined),
  lastRunMessage: s?.run?.message,
  lastRunFinishedAt: s?.run?.finishedAt
})

// One row per Discover object (rowType object), each followed by its parts' plan steps (rowType part, with the
// object as parent), then the steps on no object (rowType step). The object's Discover fields come last, as summary.<field>.
export function consolidatedCsv(report: ConsolidatedReport, label: (category: string) => string): string {
  const summaryKeys = [...new Set(report.rows.flatMap((r) => Object.keys(r.summary ?? {})))].sort()
  const part = (s: ConsolidatedStep, parent: ConsolidatedRow | null): CsvRow => ({
    rowType: parent ? 'part' : 'step',
    type: label(s.category),
    category: s.category,
    name: s.name,
    sourceObjectId: s.sourceObjectId,
    parentType: parent && label(parent.category),
    parentName: parent?.name,
    parentObjectId: parent?.objectId,
    businessGroup: parent?.bgName,
    environment: parent?.envName,
    targetObjectId: s.run?.targetObjectId,
    ...stepFields(s)
  })
  const out: CsvRow[] = []
  for (const r of report.rows) {
    const c = stepCounts(r.parts)
    out.push({
      rowType: 'object',
      type: label(r.category),
      category: r.category,
      name: r.name,
      sourceObjectId: r.objectId,
      businessGroup: r.bgName,
      environment: r.envName,
      status: assetStatusText(r.status, r.reconcileStatus, r.diffCount, r.followUps),
      reconcileStatus: r.reconcileStatus,
      differingFields: r.differingFields.join('; '),
      acknowledgedAt: r.acknowledgedAt,
      ackReason: r.ackReason,
      targetObjectId: r.targetObjectId,
      targetObjectName: r.targetObjectName,
      lastSyncedAt: r.lastReconciledAt,
      selected: r.selected ? 'yes' : 'no',
      ...stepFields(r.step),
      partsDone: c.done,
      partsFailed: c.failed,
      partsSkipped: c.skipped + c.running,
      partsNotRun: c.notRun,
      openFollowUps: r.followUps,
      followUpNotes: r.followUpNotes.join(' | '),
      detail: r.detail,
      ...Object.fromEntries(summaryKeys.map((k) => [`summary.${k}`, summaryText(r.summary?.[k])]))
    })
    for (const s of r.parts) out.push(part(s, r))
  }
  for (const s of report.otherSteps) out.push(part(s, null))
  return toCsv(out, [...COLUMNS, ...summaryKeys.map((k) => `summary.${k}` as const)])
}
