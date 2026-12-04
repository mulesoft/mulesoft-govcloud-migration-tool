/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import { HelpProvider } from './help/HelpContext'
import './styles/global.css'
import './devApiFallback'

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <HelpProvider>
      <App />
    </HelpProvider>
  </React.StrictMode>
)
