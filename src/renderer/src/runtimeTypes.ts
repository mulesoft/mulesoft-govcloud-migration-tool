/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

// Renderer-side type for a stored JAR analysis, derived from window.api
// because the renderer tsconfig cannot import from src/preload.
export type StoredArtifact = Awaited<ReturnType<Window['api']['fetchAndAnalyzeRuntimeApp']>>
