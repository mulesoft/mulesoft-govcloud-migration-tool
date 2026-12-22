/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import type { JSX } from 'react'

// A run step's Details text. A step that leaves work for a person is recorded as "Follow-up recorded: <what to do>"
// (Network Configurations runs of earlier versions); the part after the prefix is shown in its own highlighted box, so it isn't lost in the text.
const PREFIX = /^Follow-up recorded:\s*/

export default function StepMessage({ message }: { message: string | null | undefined }): JSX.Element | null {
  if (!message) return null
  if (!PREFIX.test(message)) return <>{message}</>
  return (
    <div className="follow-up-box">
      <div className="follow-up-box-title">Follow-up</div>
      <div>{message.replace(PREFIX, '')}</div>
    </div>
  )
}
