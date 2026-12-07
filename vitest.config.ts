/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { defineConfig } from 'vitest/config'

// DB tests run inside Electron's own Node (npm run test:db), so they use the
// same node:sqlite / SQLite build the app ships with.
export default defineConfig({
  test: {
    include: [
      'src/main/db/**/*.test.ts',
      'src/main/anypoint/**/*.test.ts',
      'src/main/settings/**/*.test.ts',
      'src/main/workspace/**/*.test.ts',
      'src/main/catalog/**/*.test.ts',
      'src/main/exchange/**/*.test.ts',
      'src/main/logging/**/*.test.ts',
      'src/main/network/**/*.test.ts',
      'src/main/runtime/**/*.test.ts',
      'src/main/transform/**/*.test.ts',
      'src/main/apiManager/**/*.test.ts',
      'src/main/security/**/*.test.ts',
      'src/shared/**/*.test.ts',
      'src/renderer/src/help/**/*.test.ts'
    ],
    environment: 'node'
  }
})
