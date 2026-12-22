/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { resolve } from 'path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'

// main and preload keep electron-vite's default build.externalizeDeps: true, so
// node_modules dependencies are loaded at runtime rather than bundled.
export default defineConfig({
  main: {},
  preload: {
    // sandbox: true (see src/main/index.ts) requires the preload script to
    // be CommonJS — Electron's sandboxed preload loader can't parse ESM
    // `import` syntax. Force CJS output regardless of the root
    // package.json's "type": "module".
    build: {
      rolldownOptions: {
        output: {
          format: 'cjs',
          entryFileNames: '[name].js'
        }
      }
    }
  },
  renderer: {
    resolve: {
      alias: {
        '@renderer': resolve('src/renderer/src')
      }
    },
    plugins: [react()]
  }
})
