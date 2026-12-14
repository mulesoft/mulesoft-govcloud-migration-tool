/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import type { JSX } from 'react'
import { HELP_PAGES, HelpPageId } from './guide'
import { useHelp } from './HelpContext'

// The guide's buttons (IN_APP_HELP_PLAN.md §2). Without `section`: a page's ◨
// button, which opens the guide panel on its chapter and, selected again,
// closes it; `at` is the section it lands on (a stage's ◨ lands on that stage). With
// `section`: a field's ⓘ button, which opens the panel at that section.

export default function HelpButton({ page, section, at }: { page: HelpPageId; section?: string; at?: string }): JSX.Element {
  const help = useHelp()

  if (section) {
    const title = HELP_PAGES.find((p) => p.id === page)?.sections.find((s) => s.id === section)?.title ?? 'this'
    return (
      <button
        type="button"
        className="help-info"
        aria-label={`Guide: ${title}`}
        title={`Guide: ${title}`}
        onClick={() => help.open(page, section)}
      >
        ⓘ
      </button>
    )
  }

  const showing = help.target?.page === page
  return (
    <button
      type="button"
      className={showing ? 'help-button active' : 'help-button'}
      aria-label="Guide for this page"
      aria-pressed={showing}
      title={showing ? 'Close the guide' : 'Guide for this page'}
      onClick={() => help.toggle(page, at)}
    >
      ◨
    </button>
  )
}
