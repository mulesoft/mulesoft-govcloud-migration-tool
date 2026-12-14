/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { useEffect, useLayoutEffect, useRef, useState, type JSX } from 'react'
import GuideMarkdown from './GuideMarkdown'
import { HELP_PAGES } from './guide'
import { useHelp } from './HelpContext'

// The guide, docked to the right of the screen (IN_APP_HELP_PLAN.md §2). Not a
// modal: the page stays usable, so the user can read a step and do it, then the
// next, without reopening the guide. Drag its left edge to resize it.

const WIDTH_KEY = 'help-panel-width'
const MIN_WIDTH = 320
const DEFAULT_WIDTH = 460

function clampWidth(w: number): number {
  return Math.max(MIN_WIDTH, Math.min(w, window.innerWidth - 420))
}

export default function HelpPanel(): JSX.Element | null {
  const { target, open, close, scrollMemory } = useHelp()
  const [width, setWidth] = useState(() => clampWidth(Number(localStorage.getItem(WIDTH_KEY)) || DEFAULT_WIDTH))
  const [activeSection, setActiveSection] = useState<string>()
  const bodyRef = useRef<HTMLDivElement>(null)
  const page = target && (HELP_PAGES.find((p) => p.id === target.page) ?? HELP_PAGES[0])

  function scrollTo(id: string): void {
    bodyRef.current?.querySelector(`#help-${CSS.escape(id)}`)?.scrollIntoView({ block: 'start' })
  }

  // `#section` is in this chapter; `#chapter/section` opens another one.
  function followLink(link: string): void {
    const [chapter, section] = link.includes('/') ? link.split('/', 2) : [undefined, link]
    if (chapter && chapter !== page?.id) open(chapter, section)
    else scrollTo(section)
  }

  // On open, or a new chapter or section: go to the section asked for, else back to where this chapter was left.
  useLayoutEffect(() => {
    const el = bodyRef.current
    if (!el || !target) return
    if (target.section) scrollTo(target.section)
    else el.scrollTop = scrollMemory.get(target.page) ?? 0
    onScroll()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target?.page, target?.section, target?.seq])

  // Dialogs leave the panel uncovered (.modal-backdrop), so the guide stays usable beside them too.
  const shown = Boolean(page)
  useEffect(() => {
    if (!shown) return
    document.documentElement.style.setProperty('--help-width', `${width}px`)
    return () => {
      document.documentElement.style.removeProperty('--help-width')
    }
  }, [shown, width])

  function onScroll(): void {
    const el = bodyRef.current
    if (!el || !page) return
    scrollMemory.set(page.id, el.scrollTop)
    // The section whose heading was last scrolled past is the one being read.
    let current = page.sections[0]?.id
    for (const s of page.sections) {
      const node = el.querySelector<HTMLElement>(`#help-${s.id}`)
      if (node && node.offsetTop <= el.scrollTop + 12) current = s.id
    }
    setActiveSection(current)
  }

  function startResize(e: React.MouseEvent): void {
    e.preventDefault()
    let latest = width
    function move(ev: MouseEvent): void {
      latest = clampWidth(window.innerWidth - ev.clientX)
      setWidth(latest)
    }
    function up(): void {
      window.removeEventListener('mousemove', move)
      window.removeEventListener('mouseup', up)
      document.body.classList.remove('help-resizing')
      localStorage.setItem(WIDTH_KEY, String(latest))
    }
    document.body.classList.add('help-resizing')
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', up)
  }

  if (!page) return null

  return (
    <aside className="help-panel" style={{ width }} aria-label="User guide">
      <div className="help-resize" onMouseDown={startResize} title="Drag to resize" />
      <div className="help-head">
        <h2>User guide</h2>
        <button type="button" className="help-close" aria-label="Close the guide" onClick={close}>
          ✕
        </button>
      </div>
      <div className="help-toc">
        <select aria-label="Guide chapter" value={page.id} onChange={(e) => open(e.target.value as typeof page.id)}>
          {/* The CI/CD Setup chapters are shown whole-page on their own tab, not here. */}
          {HELP_PAGES.filter((p) => !p.id.startsWith('cicd-') || p.id === page.id).map((p) => (
            <option key={p.id} value={p.id}>
              {p.title}
            </option>
          ))}
        </select>
        <div className="help-toc-sections">
          {page.sections.map((s) => (
            <button
              key={s.id}
              type="button"
              className={s.id === activeSection ? 'help-chip active' : 'help-chip'}
              onClick={() => scrollTo(s.id)}
            >
              {s.title}
            </button>
          ))}
        </div>
      </div>
      <div className="help-body" ref={bodyRef} onScroll={onScroll}>
        {page.sections.map((s) => (
          <section key={s.id} id={`help-${s.id}`}>
            <h3>{s.title}</h3>
            <GuideMarkdown markdown={s.markdown} onGuideLink={followLink} />
          </section>
        ))}
        
      </div>
    </aside>
  )
}
