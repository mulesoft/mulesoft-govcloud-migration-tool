/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { BrowserWindow, dialog } from 'electron'
import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { logInfo } from '../logging/logger'
import type { NetworkBlueprint } from '../../shared/networkBlueprint'
import { renderBlueprintMarkdown } from './blueprint'

// Saves a blueprint as Markdown (for people) and JSON (for tooling) beside each other.
// The renderer never names the path: the user picks it in the save dialog.
export async function saveBlueprint(blueprint: NetworkBlueprint): Promise<{ saved: boolean; path?: string }> {
  const win = BrowserWindow.getFocusedWindow() ?? undefined
  const options = { defaultPath: 'network-blueprint.md', filters: [{ name: 'Markdown', extensions: ['md'] }] }
  const result = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options)
  if (result.canceled || !result.filePath) return { saved: false }
  const base = result.filePath.replace(/\.md$/i, '')
  await writeFile(`${base}.md`, renderBlueprintMarkdown(blueprint))
  await writeFile(`${base}.json`, JSON.stringify(blueprint, null, 2))
  logInfo(`Network blueprint saved to ${path.basename(base)}.md and .json`, 'source')
  return { saved: true, path: `${base}.md` }
}
