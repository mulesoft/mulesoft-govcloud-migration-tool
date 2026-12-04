/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { BROWSER_LOGIN_HOSTS } from '../../../shared/loginHosts'
import type { WorkspaceModule } from '../../../shared/workspaceTypes'
import { ASSET_STATUS_LABELS, MODULE_CATEGORIES, NETWORK_UNSELECTABLE, PLAN_SECTION_LABELS } from '../workspace/workspaceView'
import { GuideValue, HelpPage, parseGuide } from './parseGuide'

// The in-app user guide (IN_APP_HELP_PLAN.md): the Markdown files in docs/guide,
// one chapter per page, bundled at build time. The ◨ button on a page opens its
// chapter; the panel's chapter picker lists them all.

export type { HelpPage, HelpSection } from './parseGuide'

// A page's id: its file name without the order prefix (01-connect.md → connect).
export type HelpPageId = string

// Each module tab's chapter; its sections #discover, #plan, #execute and #report are
// where the stage's ◨ lands. A tab not listed has no chapter yet (Runtime Manager: on hold).
export const MODULE_CHAPTERS: Partial<Record<WorkspaceModule, HelpPageId>> = {
  access_management: 'access-management',
  exchange: 'exchange',
  api_manager: 'api-manager',
  anypoint_mq: 'anypoint-mq',
  network_configurations: 'network-configurations'
}

// A chapter id (or module key) back to its module, for {{name:<module>}} placeholders.
function moduleOf(arg: string): WorkspaceModule | undefined {
  const entry = Object.entries(MODULE_CHAPTERS).find(([module, chapter]) => module === arg || chapter === arg)
  return entry?.[0] as WorkspaceModule | undefined
}

// The {{placeholders}} the files can use (docs/guide/README.md), filled from the code.
const VALUES: Record<string, GuideValue> = {
  browserLoginHosts: BROWSER_LOGIN_HOSTS.map((h) => `- \`https://${h}\``).join('\n'),
  // The asset table's statuses, as their chips show them.
  assetStatuses: Object.values(ASSET_STATUS_LABELS)
    .map((label) => `**${label}**`)
    .join(', '),
  // {{categories:exchange}}: a tab's Discover categories, in table order.
  categories: (arg) => {
    const module = moduleOf(arg)
    const categories = module && MODULE_CATEGORIES[module]
    if (!categories) return undefined
    const unselectable = new Set(NETWORK_UNSELECTABLE)
    return categories
      .map((c) => {
        const notes = [c.orgLevel && 'org-level', unselectable.has(c.key) && 'not selectable'].filter(Boolean)
        return `- **${c.plural}**${notes.length ? ` (${notes.join(', ')})` : ''}`
      })
      .join('\n')
  },
  // {{planSections:api-manager}}: a tab's Plan sections that aren't Discover categories.
  planSections: (arg) => {
    const module = moduleOf(arg)
    const labels = module && PLAN_SECTION_LABELS[module]
    return labels ? Object.values(labels).map((label) => `- **${label}**`).join('\n') : undefined
  }
}

const files = import.meta.glob('../../../../docs/guide/[0-9]*.md', { query: '?raw', import: 'default', eager: true }) as Record<
  string,
  string
>

const parsed = Object.keys(files)
  .sort()
  .map((path) => parseGuide(path.replace(/^.*\/\d+-/, '').replace(/\.md$/, ''), files[path], VALUES))

export const HELP_PAGES: HelpPage[] = parsed.map((p) => p.page)

// Checked by guide.test.ts; logged in dev so an editor sees them at once.
export const GUIDE_PROBLEMS: string[] = parsed.flatMap((p) => p.problems)
if (import.meta.env.DEV && GUIDE_PROBLEMS.length) console.warn('User guide problems:\n' + GUIDE_PROBLEMS.join('\n'))
