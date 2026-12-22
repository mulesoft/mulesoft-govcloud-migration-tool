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

// `stages`: a module's Discover → Report by default; the CI/CD Setup tab passes its chapters.
export default function StageRail<K extends string = Stage>({
  current,
  status,
  onSelect,
  stages = STAGES as { key: K; label: string }[]
}: {
  current: K
  status: Record<K, StageStatus>
  onSelect: (stage: K) => void
  stages?: { key: K; label: string }[]
}): JSX.Element {
  return (
    <nav className="stage-rail" aria-label="Stages">
      {stages.map((s) => {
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
