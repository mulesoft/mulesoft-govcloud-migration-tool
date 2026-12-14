/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { useState, type JSX, type ReactNode } from 'react'
import Markdown, { Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { DOWNLOAD_PREFIX, GUIDE_DOWNLOADS } from './downloads'

// Renders one guide section's Markdown as React elements (no raw HTML), with
// the guide's own pieces: GitHub-style callouts (> [!NOTE]), tables that fit
// the panel, links within the guide, download links, and web links opened in the browser.

interface MdNode {
  type: string
  value?: string
  children?: MdNode[]
  data?: { hProperties?: Record<string, unknown> }
}

const ALERT = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*/
const ALERT_TITLES: Record<string, string> = { note: 'Note', tip: 'Tip', important: 'Important', warning: 'Warning', caution: 'Caution' }

// > [!IMPORTANT] … → a blockquote with class help-callout help-callout-important.
function markAlerts(node: MdNode): void {
  for (const child of node.children ?? []) {
    if (child.type === 'blockquote') {
      const para = child.children?.[0]
      const text = para?.type === 'paragraph' ? para.children?.[0] : undefined
      const match = text?.type === 'text' ? (text.value ?? '').match(ALERT) : null
      if (text && match) {
        text.value = (text.value ?? '').slice(match[0].length)
        const kind = match[1].toLowerCase()
        child.data = { ...child.data, hProperties: { ...child.data?.hProperties, className: `help-callout help-callout-${kind}` } }
      }
    }
    markAlerts(child)
  }
}

function remarkAlerts() {
  return (tree: MdNode) => markAlerts(tree)
}

// `#download/<name>`: saves the file through main's save dialog, then says where it went.
function DownloadLink({ name, children }: { name: string; children: ReactNode }): JSX.Element {
  const [status, setStatus] = useState<{ text: string; error?: boolean }>()
  async function save(): Promise<void> {
    const download = GUIDE_DOWNLOADS[name]
    if (!download) return setStatus({ text: `Nothing to download as ${name}`, error: true })
    setStatus({ text: 'Saving…' })
    try {
      const r = await download()
      setStatus(r.saved ? { text: `Saved to ${r.path}` } : undefined)
    } catch (err) {
      setStatus({ text: (err as Error).message, error: true })
    }
  }
  return (
    <>
      <a
        href={`#${DOWNLOAD_PREFIX}${name}`}
        title="Download as a zip"
        onClick={(e) => {
          e.preventDefault()
          void save()
        }}
      >
        {children} ⤓
      </a>
      {status && <span className={status.error ? 'status-error' : 'muted'}> ({status.text})</span>}
    </>
  )
}

export default function GuideMarkdown({
  markdown,
  onGuideLink
}: {
  markdown: string
  // A link to `#section` or `#chapter/section`.
  onGuideLink: (target: string) => void
}): JSX.Element {
  const components: Components = {
    // The panel shows each section's title as h3, so a ### inside a section is one level below.
    h3: ({ children }) => <h4>{children}</h4>,
    h4: ({ children }) => <h5>{children}</h5>,
    a: ({ href, children }) =>
      href?.startsWith(`#${DOWNLOAD_PREFIX}`) ? (
        <DownloadLink name={href.slice(DOWNLOAD_PREFIX.length + 1)}>{children}</DownloadLink>
      ) : href?.startsWith('#') ? (
        <a
          href={href}
          onClick={(e) => {
            e.preventDefault()
            onGuideLink(href.slice(1))
          }}
        >
          {children}
        </a>
      ) : (
        // Opened in the system browser (setWindowOpenHandler in main).
        <a href={href} target="_blank" rel="noreferrer">
          {children}
        </a>
      ),
    blockquote: ({ className, children }) => {
      const kind = (className ?? '').match(/help-callout-(\w+)/)?.[1]
      return (
        <blockquote className={className}>
          {kind && <div className="help-callout-title">{ALERT_TITLES[kind]}</div>}
          {children}
        </blockquote>
      )
    },
    table: ({ children }) => (
      <div className="help-table-wrap">
        <table className="help-table">{children}</table>
      </div>
    )
  }

  return (
    <div className="help-md">
      <Markdown remarkPlugins={[remarkGfm, remarkAlerts]} components={components}>
        {markdown}
      </Markdown>
    </div>
  )
}
