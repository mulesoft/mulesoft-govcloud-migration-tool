/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

/// <reference types="vite/client" />

// Dev login defaults read by devDefaults.local.ts (see .env.example).
interface ImportMetaEnv {
  readonly RENDERER_VITE_SOURCE_BASE_URL?: string
  readonly RENDERER_VITE_SOURCE_CLIENT_ID?: string
  readonly RENDERER_VITE_SOURCE_CLIENT_SECRET?: string
  readonly RENDERER_VITE_SOURCE_USERNAME?: string
  readonly RENDERER_VITE_SOURCE_PASSWORD?: string
  readonly RENDERER_VITE_TARGET_BASE_URL?: string
  readonly RENDERER_VITE_TARGET_CLIENT_ID?: string
  readonly RENDERER_VITE_TARGET_CLIENT_SECRET?: string
  readonly RENDERER_VITE_TARGET_USERNAME?: string
  readonly RENDERER_VITE_TARGET_PASSWORD?: string
}
