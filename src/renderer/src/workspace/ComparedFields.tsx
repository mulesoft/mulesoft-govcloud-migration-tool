/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { useState, type JSX } from 'react'
import type { AssetDetail, FieldDiff } from '../../../shared/workspaceTypes'
import HelpButton from '../help/HelpButton'

// The Discover comparison for one object (MIGRATION_WORKSPACE_PLAN.md §4.1): the
// compared fields from diff_json (W-4c), differing ones first. Rows reconciled before
// diff_json fall back to parsing the legacy "field: source=X target=Y; …" text.
// Exchange lists every version (source status vs target). Shared by the details
// drawer and the Resolve follow-up dialog.

const LEGACY_PART = /^(.+?): source=(.*) target=(.*)$/

function parseLegacy(detail: string): FieldDiff[] {
  return detail
    .split('; ')
    .map((part) => LEGACY_PART.exec(part.trim()))
    .filter((m): m is RegExpExecArray => m !== null)
    .map((m) => ({
      field: m[1],
      source: m[2] === '∅' ? null : m[2],
      target: m[3] === '∅' ? null : m[3]
    }))
}

export default function ComparedFields({ detail: d, isExchange }: { detail: AssetDetail; isExchange: boolean }): JSX.Element {
  const [showAll, setShowAll] = useState(false)
  const compared = d.diff ?? (d.detail ? parseLegacy(d.detail) : [])
  const fromLegacy = !d.diff && compared.length > 0
  const differing = compared.filter((f) => f.same !== true)
  // Exchange versions keep their order (newest first) and are all shown.
  const diffs = isExchange ? compared : showAll ? [...differing, ...compared.filter((f) => f.same === true)] : differing

  return (
    <>
      <div className="drawer-section-head">
        <h4>
          {isExchange ? 'Versions' : 'Confirmation fields'}
          {isExchange ? <HelpButton page="exchange" section="discover-versions" /> : <HelpButton page="discover" section="compared-fields" />}
        </h4>
        {!isExchange && !fromLegacy && compared.length > differing.length && (
          <label className="row">
            <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} />
            Show all {compared.length} fields
          </label>
        )}
      </div>
      {diffs.length > 0 ? (
        <>
          <table className="inventory-table drawer-diff">
            <thead>
              <tr>
                <th scope="col">{isExchange ? 'Version' : 'Field'}</th>
                <th scope="col">Source</th>
                <th scope="col">Target</th>
              </tr>
            </thead>
            <tbody>
              {diffs.map((f) => (
                <tr key={f.field} className={f.same === true ? undefined : 'diff-row'}>
                  <td>{f.field}</td>
                  <td>{f.source ?? <span className="muted">empty</span>}</td>
                  <td>
                    {f.target ?? <span className="muted">{isExchange ? 'missing' : 'empty'}</span>}
                    {f.same !== true && <span aria-label="differs"> ⚠</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {fromLegacy && <p className="note">Read from the last reconcile&apos;s text. Only differing fields are listed.</p>}
        </>
      ) : (
        <p className="muted">
          {!d.targetObjectId
            ? 'Nothing to compare until the object exists in the target.'
            : compared.length > 0
              ? `All ${compared.length} compared fields match the target.`
              : 'Every confirmation field matches the target.'}
        </p>
      )}
    </>
  )
}
