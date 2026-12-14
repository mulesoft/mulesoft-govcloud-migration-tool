/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import type { JSX } from 'react'
import HelpButton from '../help/HelpButton'
import { idleLabel, type IdleSignOutMinutes } from '../../../shared/idleSignOut'

// The warning before the sign-out after no activity (idleSignOut.ts).
export default function IdleSignOutDialog({
  msLeft,
  minutes,
  onStay
}: {
  msLeft: number
  minutes: IdleSignOutMinutes
  onStay: () => void
}): JSX.Element {
  const s = Math.max(0, Math.ceil(msLeft / 1000))
  const left = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
  return (
    <div className="modal-backdrop" role="alertdialog" aria-modal="true" aria-labelledby="idle-title" aria-describedby="idle-body">
      <div className="modal relogin">
        <h2 id="idle-title">
          Signing out in {left}
          <HelpButton page="connect" section="idle-sign-out" />
        </h2>
        <div className="modal-body" id="idle-body">
          <p>
            Nothing has been done in the tool for a while. To keep the orgs safe, it signs out of both after{' '}
            {idleLabel(minutes)} with no activity.
          </p>
          <p className="muted">Your waves, plans and reports are kept. After signing out, sign in again to carry on.</p>
        </div>
        <div className="actions">
          <button type="button" className="primary" autoFocus onClick={onStay}>
            Stay signed in
          </button>
        </div>
      </div>
    </div>
  )
}
