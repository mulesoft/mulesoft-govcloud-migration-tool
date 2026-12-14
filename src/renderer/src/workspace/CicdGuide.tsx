/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { useLayoutEffect, useRef, useState, type JSX } from 'react'
import GuideMarkdown from '../help/GuideMarkdown'
import { HELP_PAGES } from '../help/guide'
import { useHelp } from '../help/HelpContext'
import { CICD_STAGES, type CicdStage } from './workspaceView'

// The CI/CD Setup tab's stage: its guide chapter on the whole page, not in the side guide.
// A link to another CI/CD chapter moves the tab's stage; a link to any other chapter opens the side guide.

const isCicdStage = (id: string): id is CicdStage => CICD_STAGES.some((s) => s.key === id)

export default function CicdGuide({ chapter, onChapter }: { chapter: CicdStage; onChapter: (c: CicdStage) => void }): JSX.Element {
  const { open } = useHelp()
  const rootRef = useRef<HTMLDivElement>(null)
  // Where to land once the chapter is on screen; bumped so the same section can be jumped to again.
  // A jump for another chapter (the rail moved the stage) lands at the top.
  const [jump, setJump] = useState<{ chapter?: CicdStage; section?: string; n: number }>({ n: 0 })
  const page = HELP_PAGES.find((p) => p.id === chapter)

  useLayoutEffect(() => {
    const root = rootRef.current
    if (!root) return
    const node = jump.section && jump.chapter === chapter ? root.querySelector(`#cicd-${CSS.escape(jump.section)}`) : null
    // No section: the top of the stage (its scroll box is the parent .ws-stage).
    if (node) node.scrollIntoView({ block: 'start' })
    else root.parentElement?.scrollTo({ top: 0 })
  }, [chapter, jump])

  function goTo(to: CicdStage, section?: string): void {
    setJump((j) => ({ chapter: to, section, n: j.n + 1 }))
  }

  // `#section` is in this chapter; `#chapter/section` is another one.
  function followLink(link: string): void {
    const [target, section] = link.includes('/') ? link.split('/', 2) : [chapter, link]
    if (!isCicdStage(target)) open(target, section)
    else {
      if (target !== chapter) onChapter(target)
      goTo(target, section)
    }
  }

  if (!page) return <p className="status-error">This guide chapter is missing: {chapter}</p>

  return (
    <div className="cicd-guide" ref={rootRef}>
      <h2>{page.title}</h2>
      <div className="cicd-guide-toc help-toc-sections">
        {page.sections.map((s) => (
          <button key={s.id} type="button" className="help-chip" onClick={() => goTo(chapter, s.id)}>
            {s.title}
          </button>
        ))}
      </div>
      {page.sections.map((s) => (
        <section key={s.id} id={`cicd-${s.id}`}>
          <h3>{s.title}</h3>
          <GuideMarkdown markdown={s.markdown} onGuideLink={followLink} />
        </section>
      ))}
    </div>
  )
}
