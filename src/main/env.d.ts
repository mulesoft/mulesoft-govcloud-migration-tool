/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

// `?raw` imports (bundled .sql schema files) resolve to the file's text.
// electron-vite/node doesn't declare them; vite/client would also pull in DOM types.
declare module '*?raw' {
  const content: string
  export default content
}
