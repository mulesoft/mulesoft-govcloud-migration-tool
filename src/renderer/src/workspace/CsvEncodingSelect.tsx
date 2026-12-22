/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { useState, type JSX } from 'react'
import { isCsvEncoding, type CsvEncoding } from '../../../shared/csvEncoding'
import { getCsvEncoding, setCsvEncoding } from './csvEncoding'

// Next to the CSV export buttons. Read again at each download, so every select agrees.
export default function CsvEncodingSelect(): JSX.Element {
  const [value, setValue] = useState<CsvEncoding>(getCsvEncoding)
  return (
    <label className="row" title="Excel needs the BOM to show accents and non-Latin names correctly. Choose plain UTF-8 for scripts and databases">
      CSV encoding
      <select
        value={value}
        onChange={(e) => {
          if (!isCsvEncoding(e.target.value)) return
          setValue(e.target.value)
          setCsvEncoding(e.target.value)
        }}
      >
        <option value="bom">UTF-8 with BOM (Excel)</option>
        <option value="utf8">UTF-8</option>
      </select>
    </label>
  )
}
