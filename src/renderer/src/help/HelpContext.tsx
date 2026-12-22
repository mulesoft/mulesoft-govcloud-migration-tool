/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { ReactNode, createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type JSX } from 'react'
import type { HelpPageId } from './guide'

// Which guide chapter the help panel shows, shared by every page's ◨ and ⓘ buttons and
// the panel (IN_APP_HELP_PLAN.md §2). Kept at App level, so the panel stays open
// while the user works on the page, and each chapter's scroll is remembered.

export interface HelpTarget {
  page: HelpPageId
  section?: string
  // Bumped on every open, so opening the same section again scrolls to it again.
  seq: number
}

interface HelpApi {
  target: HelpTarget | null
  open: (page: HelpPageId, section?: string) => void
  // `section`: where a stage's ◨ lands (the tab chapter's section for that stage).
  toggle: (page: HelpPageId, section?: string) => void
  close: () => void
  // The page on screen: an open panel switches to its chapter, at `section` if given (useHelpPage).
  showPage: (page: HelpPageId, section?: string) => void
  // Where each chapter was scrolled to, so reopening lands on the same line.
  scrollMemory: Map<HelpPageId, number>
}

const HelpContext = createContext<HelpApi | null>(null)

export function HelpProvider({ children }: { children: ReactNode }): JSX.Element {
  const [target, setTarget] = useState<HelpTarget | null>(null)
  const scrollMemory = useRef(new Map<HelpPageId, number>()).current
  const seq = useRef(0)

  const open = useCallback((page: HelpPageId, section?: string) => setTarget({ page, section, seq: ++seq.current }), [])
  const toggle = useCallback(
    (page: HelpPageId, section?: string) =>
      setTarget((prev) => (prev?.page === page ? null : { page, section, seq: ++seq.current })),
    []
  )
  const close = useCallback(() => setTarget(null), [])
  // A closed panel stays closed; an open one moves to the new page's chapter, or to the new stage's section.
  const showPage = useCallback(
    (page: HelpPageId, section?: string) =>
      setTarget((prev) =>
        prev && (prev.page !== page || (section && prev.section !== section)) ? { page, section, seq: ++seq.current } : prev
      ),
    []
  )

  const api = useMemo(
    () => ({ target, open, toggle, close, showPage, scrollMemory }),
    [target, open, toggle, close, showPage, scrollMemory]
  )
  return <HelpContext.Provider value={api}>{children}</HelpContext.Provider>
}

export function useHelp(): HelpApi {
  const api = useContext(HelpContext)
  if (!api) throw new Error('useHelp needs a HelpProvider')
  return api
}

// Called by each page that has a chapter, so the guide follows the user between pages.
// A module stage passes its tab chapter and the stage as `section`; no page (a tab
// without a chapter) leaves the guide where it is.
export function useHelpPage(page: HelpPageId | undefined, section?: string): void {
  const { showPage } = useHelp()
  useEffect(() => {
    if (page) showPage(page, section)
  }, [page, section, showPage])
}
