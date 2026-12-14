/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import type { JSX } from 'react'
import { STAGES, type Stage } from './workspaceView'

export interface StageStatus {
  line: string
  // Plan needs a selection; the others are always open (§3).
  disabled?: boolean
  disabledReason?: string
}

export default function StageRail({
  current,
  status,
  onSelect
}: {
  current: Stage
  status: Record<Stage, StageStatus>
  onSelect: (stage: Stage) => void
}): JSX.Element {
  return (
    <nav className="stage-rail" aria-label="Stages">
      {STAGES.map((s) => {
        const st = status[s.key]
        return (
          <button
            key={s.key}
            type="button"
            className={`stage-rail-item ${s.key === current ? 'active' : ''}`}
            disabled={st.disabled}
            title={st.disabled ? st.disabledReason : undefined}
            aria-current={s.key === current ? 'step' : undefined}
            onClick={() => onSelect(s.key)}
          >
            <span className="stage-rail-label">
              <span className="stage-rail-dot" aria-hidden="true">
                {s.key === current ? '●' : '○'}
              </span>
              {s.label}
            </span>
            <span className="stage-rail-line">{st.line}</span>
          </button>
        )
      })}
    </nav>
  )
}
