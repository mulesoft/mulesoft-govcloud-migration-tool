/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { app, BrowserWindow, dialog } from 'electron'
import AdmZip from 'adm-zip'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { logInfo } from '../logging/logger'

// The govcloud-cicd repo the CI/CD Setup guide hands out (its govcloud-cicd link): resources/govcloud-cicd/, copied
// in by scripts/sync-govcloud-cicd.sh and packed beside the app as an extra resource when the app is packaged.
// Zipped on demand into one govcloud-cicd/ folder; the user picks where in the save dialog.

function bundleDir(): string {
  return app.isPackaged ? path.join(process.resourcesPath, 'govcloud-cicd') : path.join(app.getAppPath(), 'resources', 'govcloud-cicd')
}

async function listFiles(dir: string, rel = ''): Promise<string[]> {
  const out: string[] = []
  for (const e of await readdir(path.join(dir, rel), { withFileTypes: true })) {
    const p = rel ? `${rel}/${e.name}` : e.name
    if (e.isDirectory()) out.push(...(await listFiles(dir, p)))
    else if (e.isFile()) out.push(p)
  }
  return out
}

export async function saveCicdBundle(): Promise<{ saved: boolean; path?: string }> {
  const dir = bundleDir()
  const files = await listFiles(dir).catch(() => [])
  if (!files.length) throw new Error(`The govcloud-cicd files aren't in this build (${dir}).`)

  const win = BrowserWindow.getFocusedWindow() ?? undefined
  const options = { defaultPath: path.join(app.getPath('downloads'), 'govcloud-cicd.zip'), filters: [{ name: 'Zip', extensions: ['zip'] }] }
  const result = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options)
  if (result.canceled || !result.filePath) return { saved: false }

  // Modes set here, not read from disk: on Windows the files have no executable bit, and the scripts must run once
  // unzipped in WSL or on a Mac.
  const zip = new AdmZip()
  for (const f of files.sort()) {
    zip.addFile(`govcloud-cicd/${f}`, await readFile(path.join(dir, f)), '', f.endsWith('.sh') ? 0o755 : 0o644)
  }
  await writeFile(result.filePath, zip.toBuffer())
  logInfo(`govcloud-cicd saved to ${path.basename(result.filePath)} (${files.length} files)`)
  return { saved: true, path: result.filePath }
}
