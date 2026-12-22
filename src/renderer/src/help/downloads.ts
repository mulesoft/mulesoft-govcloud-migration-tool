/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

// Files the guide hands out: a link `[text](#download/<name>)` saves <name> through main's save dialog.
export const GUIDE_DOWNLOADS: Record<string, () => Promise<{ saved: boolean; path?: string }>> = {
  'govcloud-cicd': () => window.api.saveCicdBundle()
}

export const DOWNLOAD_PREFIX = 'download/'
