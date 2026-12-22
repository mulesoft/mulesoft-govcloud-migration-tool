/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { DEFAULT_CSV_ENCODING, isCsvEncoding, type CsvEncoding } from '../../../shared/csvEncoding'

// The user's choice, kept in localStorage like the other small UI preferences.
const KEY = 'govcloud.csvEncoding'

export function getCsvEncoding(): CsvEncoding {
  try {
    const v = localStorage.getItem(KEY)
    return isCsvEncoding(v) ? v : DEFAULT_CSV_ENCODING
  } catch {
    return DEFAULT_CSV_ENCODING
  }
}

export function setCsvEncoding(v: CsvEncoding): void {
  try {
    localStorage.setItem(KEY, v)
  } catch {
    // The choice just isn't remembered.
  }
}
