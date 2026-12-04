/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { BrowserWindow, dialog } from 'electron'
import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { logInfo } from '../logging/logger'
import { buildReport, renderReportMarkdown, transformPom, type TransformOptions } from './configTransform'

// "Transform Maven pom.xml files": the user picks the poms and where the report goes, so the
// renderer never names a path. Each pom is written beside the original as
// <name>.cloudhub2.xml (the original is never changed); the report holds names and old/new
// values with credentials masked. No credential value is logged.

export interface TransformRunResult {
  saved: boolean
  poms: number
  changes: number
  reportPath?: string
}

const str = (v: unknown, max: number): string | undefined => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined)

export async function transformPomFiles(args: { spaceName?: unknown; publicUrl?: unknown }): Promise<TransformRunResult> {
  const opts: TransformOptions = { spaceName: str(args.spaceName, 100), publicUrl: str(args.publicUrl, 300) }
  const win = BrowserWindow.getFocusedWindow() ?? undefined
  const pick = { title: 'Choose the pom.xml files to transform', properties: ['openFile', 'multiSelections'] as Array<'openFile' | 'multiSelections'>, filters: [{ name: 'Maven POM', extensions: ['xml'] }] }
  const chosen = win ? await dialog.showOpenDialog(win, pick) : await dialog.showOpenDialog(pick)
  if (chosen.canceled || !chosen.filePaths.length) return { saved: false, poms: 0, changes: 0 }

  const parts = []
  for (const file of chosen.filePaths) {
    const app = path.basename(path.dirname(file))
    const result = transformPom(app, await readFile(file, 'utf8'), opts)
    parts.push(result)
    if (result.pom !== undefined && result.changes.some((c) => c.field === 'element')) {
      await writeFile(path.join(path.dirname(file), `${path.basename(file, '.xml')}.cloudhub2.xml`), result.pom)
    }
  }
  const report = buildReport(parts)

  const saveOpts = { defaultPath: 'transformation-report.md', filters: [{ name: 'Markdown', extensions: ['md'] }] }
  const out = win ? await dialog.showSaveDialog(win, saveOpts) : await dialog.showSaveDialog(saveOpts)
  if (out.canceled || !out.filePath) return { saved: false, poms: chosen.filePaths.length, changes: report.changes.length }
  const base = out.filePath.replace(/\.md$/i, '')
  await writeFile(`${base}.md`, renderReportMarkdown(report))
  await writeFile(`${base}.json`, JSON.stringify(report, null, 2))
  logInfo(`Transformation report: ${chosen.filePaths.length} pom(s), ${report.changes.length} change(s)`, 'source')
  return { saved: true, poms: chosen.filePaths.length, changes: report.changes.length, reportPath: `${base}.md` }
}
