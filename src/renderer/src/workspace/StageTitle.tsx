/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import type { JSX } from 'react'
import type { WorkspaceModule } from '../../../shared/workspaceTypes'
import HelpButton from '../help/HelpButton'
import { useHelpPage } from '../help/HelpContext'
import { MODULE_CHAPTERS } from '../help/guide'
import { STAGES, type Stage } from './workspaceView'

// A module stage's title, "<Tab> — <Stage>", with its ◨: the tab's guide chapter at
// this stage's section (IN_APP_HELP_PLAN.md §6). An open guide follows the tab and
// stage; a tab without a chapter has no ◨ and leaves the guide where it is.

export default function StageTitle({ module, title, stage }: { module: WorkspaceModule; title: string; stage: Stage }): JSX.Element {
  const chapter = MODULE_CHAPTERS[module]
  useHelpPage(chapter, stage)
  const label = STAGES.find((s) => s.key === stage)?.label ?? stage
  return (
    <div className="screen-title">
      <h2>
        {title} — {label}
      </h2>
      {chapter && <HelpButton page={chapter} at={stage} />}
    </div>
  )
}
