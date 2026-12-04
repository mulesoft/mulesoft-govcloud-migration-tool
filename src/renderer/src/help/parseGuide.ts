/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

// Splits one guide file (docs/guide/NN-<page>.md, format in docs/guide/README.md)
// into its title and its ## sections, and fills in {{placeholders}} ({{name}} or {{name:arg}}). Anything
// wrong goes into `problems`: guide.test.ts fails on them, the app shows the text as is.

export interface HelpSection {
  id: string
  title: string
  markdown: string
}

export interface HelpPage {
  id: string
  title: string
  sections: HelpSection[]
}

const TITLE = /^#\s+(.+?)\s*$/
const SECTION = /^##\s+(.+?)\s*(?:\{#([a-z0-9-]+)\})?\s*$/
const FENCE = /^\s*(```|~~~)/
const PLACEHOLDER = /\{\{(\w+)(?::([\w-]+))?\}\}/g

// A fixed value, or one made from the placeholder's argument (undefined: an argument it doesn't know).
export type GuideValue = string | ((arg: string) => string | undefined)

function slug(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
}

export function parseGuide(id: string, source: string, values: Record<string, GuideValue>): { page: HelpPage; problems: string[] } {
  const problems: string[] = []
  const filled = source.replace(/\r\n/g, '\n').replace(PLACEHOLDER, (match, name: string, arg: string | undefined) => {
    const value = values[name]
    const text = typeof value === 'function' ? (arg === undefined ? undefined : value(arg)) : arg === undefined ? value : undefined
    if (text !== undefined) return text
    problems.push(`${id}: unknown placeholder ${match}`)
    return match
  })

  let title = ''
  const sections: HelpSection[] = []
  let lines: string[] | undefined
  let inFence = false
  for (const line of filled.split('\n')) {
    if (FENCE.test(line)) inFence = !inFence
    const section = inFence ? null : line.match(SECTION)
    const heading = inFence || section ? null : line.match(TITLE)
    if (section) {
      const sectionId = section[2] ?? slug(section[1])
      if (sections.some((s) => s.id === sectionId)) problems.push(`${id}: two sections have the id "${sectionId}"`)
      lines = []
      sections.push({ id: sectionId, title: section[1], markdown: '' })
    } else if (heading && !title && !lines) {
      title = heading[1]
    } else if (lines) {
      lines.push(line)
      sections[sections.length - 1].markdown = lines.join('\n').trim()
    } else if (line.trim()) {
      problems.push(`${id}: text before the first ## section is not shown: "${line.trim().slice(0, 60)}"`)
    }
  }
  if (!title) problems.push(`${id}: no "# Title" line`)
  if (!sections.length) problems.push(`${id}: no "## Section" headings`)
  return { page: { id, title: title || id, sections }, problems }
}
