/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { GUIDE_PROBLEMS, HELP_PAGES, MODULE_CHAPTERS } from '../guide'
import { parseGuide } from '../parseGuide'
import { DOWNLOAD_PREFIX, GUIDE_DOWNLOADS } from '../downloads'
import { stagesFor } from '../../workspace/workspaceView'
import type { WorkspaceModule } from '../../../../shared/workspaceTypes'

// The guide files in docs/guide (docs/guide/README.md) and the buttons and links
// that point into them: an edit that breaks one fails here, not in front of a user.

const RENDERER_SRC = fileURLToPath(new URL('../../', import.meta.url))

function hasSection(page: string, section?: string): boolean {
  const chapter = HELP_PAGES.find((p) => p.id === page)
  return Boolean(chapter && (!section || chapter.sections.some((s) => s.id === section)))
}

describe('docs/guide', () => {
  it('loads every chapter, with no problems', () => {
    expect(HELP_PAGES.map((p) => p.id)).toEqual(
      expect.arrayContaining(['connect', 'overview', 'discover', 'plan', 'execute', 'report'])
    )
    expect(GUIDE_PROBLEMS).toEqual([])
  })

  it('every link within the guide points at a section that exists, or at a file it hands out', () => {
    const broken: string[] = []
    for (const page of HELP_PAGES) {
      for (const s of page.sections) {
        for (const [, target] of s.markdown.matchAll(/\]\(#([^)\s]+)\)/g)) {
          if (target.startsWith(DOWNLOAD_PREFIX)) {
            if (!(target.slice(DOWNLOAD_PREFIX.length) in GUIDE_DOWNLOADS)) broken.push(`${page.id}#${s.id} → #${target}`)
            continue
          }
          const [chapter, section] = target.includes('/') ? target.split('/', 2) : [page.id, target]
          if (!hasSection(chapter, section)) broken.push(`${page.id}#${s.id} → #${target}`)
        }
      }
    }
    expect(broken).toEqual([])
  })

  it("every tab with a chapter has a section per stage, where the stage's ◨ lands", () => {
    const missing: string[] = []
    for (const [module, chapter] of Object.entries(MODULE_CHAPTERS)) {
      for (const { key: stage } of stagesFor(module as WorkspaceModule)) {
        if (!hasSection(chapter, stage)) missing.push(`${module} → ${chapter}#${stage}`)
      }
    }
    expect(missing).toEqual([])
  })

  it('every ◨ and ⓘ button, and every useHelpPage, points at a chapter and section that exist', () => {
    const broken: string[] = []
    const files = readdirSync(RENDERER_SRC, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.tsx'))
    for (const file of files) {
      const source = readFileSync(join(RENDERER_SRC, file), 'utf8')
      for (const [tag, page, section] of source.matchAll(/<HelpButton\s+page="([^"]+)"(?:\s+(?:section|at)="([^"]+)")?/g)) {
        if (!hasSection(page, section)) broken.push(`${file}: ${tag}`)
      }
      for (const [call, page] of source.matchAll(/useHelpPage\('([^']+)'\)/g)) {
        if (!hasSection(page)) broken.push(`${file}: ${call}`)
      }
      // Set up's step bodies name their ⓘ section as help: '…' (NetworkSetup.tsx).
      if (file.endsWith('NetworkSetup.tsx')) {
        for (const [tag, section] of source.matchAll(/help: '([^']+)'/g)) {
          if (!hasSection('network-configurations', section)) broken.push(`${file}: ${tag}`)
        }
      }
    }
    expect(broken).toEqual([])
  })
})

describe('parseGuide', () => {
  it('splits a file into its title and sections, and fills placeholders', () => {
    const { page, problems } = parseGuide('demo', '# Demo\n\n## First {#one}\n\nHello {{name}}.\n\n## Second\n\nBye.\n', {
      name: 'there'
    })
    expect(problems).toEqual([])
    expect(page).toEqual({
      id: 'demo',
      title: 'Demo',
      sections: [
        { id: 'one', title: 'First', markdown: 'Hello there.' },
        { id: 'second', title: 'Second', markdown: 'Bye.' }
      ]
    })
  })

  it('fills {{name:arg}} placeholders from a function, and reports an argument it does not know', () => {
    const values = { pick: (arg: string) => (arg === 'a-b' ? 'AB' : undefined), fixed: 'F' }
    const { page, problems } = parseGuide('demo', '# Demo\n\n## A {#a}\n\n{{pick:a-b}} {{pick:zz}} {{pick}} {{fixed:x}}\n', values)
    expect(page.sections[0].markdown).toBe('AB {{pick:zz}} {{pick}} {{fixed:x}}')
    expect(problems).toEqual([
      'demo: unknown placeholder {{pick:zz}}',
      'demo: unknown placeholder {{pick}}',
      'demo: unknown placeholder {{fixed:x}}'
    ])
  })

  it('ignores headings inside code blocks', () => {
    const { page } = parseGuide('demo', '# Demo\n\n## A {#a}\n\n```\n## not a section\n```\n', {})
    expect(page.sections.map((s) => s.id)).toEqual(['a'])
  })

  it('reports what would go wrong in the app', () => {
    const { problems } = parseGuide('demo', 'stray text\n\n## A {#a}\n\n{{missing}}\n\n## B {#a}\n', {})
    expect(problems).toEqual([
      'demo: unknown placeholder {{missing}}',
      'demo: text before the first ## section is not shown: "stray text"',
      'demo: two sections have the id "a"',
      'demo: no "# Title" line'
    ])
  })
})
