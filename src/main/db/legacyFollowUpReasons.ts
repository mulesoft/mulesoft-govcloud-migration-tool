/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { transaction, type RunResult } from './db'
import { APIM_LEGACY_REASON_CODES } from '../../shared/apimTypes'

// API Manager follow-ups stored before kinds had names carry the decision code
// (D1…D11). Renamed at startup, on the follow-ups and on the follow-up steps of
// saved plans, so a plan made before the upgrade still raises the name. Data
// only, no schema change. Finds nothing once done. Returns the rows renamed.
export function renameLegacyFollowUpReasons(): number {
  return transaction((tx) => {
    let renamed = 0
    for (const [name, code] of Object.entries(APIM_LEGACY_REASON_CODES)) {
      // OR IGNORE: a row already under the name (the same follow-up) wins; the old one stays as it was.
      const [followUps] = tx.execute<RunResult>(
        "UPDATE OR IGNORE migration_follow_up SET reason = ? WHERE module = 'api_manager' AND reason = ?",
        [name, code]
      )
      const [steps] = tx.execute<RunResult>(
        `UPDATE migration_plan_item SET params_json = json_set(params_json, '$.reason', ?)
          WHERE category = 'follow_up' AND json_extract(params_json, '$.reason') = ?
            AND plan_id IN (SELECT id FROM migration_plan WHERE module = 'api_manager')`,
        [name, code]
      )
      renamed += followUps.affectedRows + steps.affectedRows
    }
    return renamed
  })
}
