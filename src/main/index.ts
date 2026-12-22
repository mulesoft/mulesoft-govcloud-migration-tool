/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { transformPomFiles } from './transform/transformService'
import { saveCicdBundle } from './cicd/cicdBundle'
import { app, shell, BrowserWindow, ipcMain } from 'electron'
import { join } from 'path'
import { electronApp, is } from '@electron-toolkit/utils'
import { reauthDetails, revokeAndLogout, setDevSessionTtl } from './anypoint/authenticate'
import { browserLogin, cancelBrowserLogin, reopenBrowserLogin } from './anypoint/browserLogin'
import { clearCatalogSession } from './catalog/structure'
import { closeLocalDb, getDbStatus, openLocalDb } from './db/dbApi'
import { acknowledgeDifference } from './db/reconcile'
import { exportArtifact, fetchAndAnalyze, listStoredArtifacts, purgeAllArtifacts } from './runtime/runtimeService'
import { sweepExchangeTemp } from './exchange/exchangePublish'
import * as workspace from './workspace/workspaceService'
import { closeRunLogs, openSessionLog } from './logging/runLog'
import { logInfo } from './logging/logger'
import { getLoginSettings, saveLogin } from './settings/loginSettings'
import { applyChromiumCaBlocklist, applyNodeCaBlocklist } from './security/caBlocklist'

applyNodeCaBlocklist()

// One instance per user (SQLITE_MIGRATION_PLAN.md §7.3): a second one would
// share migration.db, and its startup sweep would abort the first one's runs.
// It exits before opening anything; the first one comes to the front.
if (!app.requestSingleInstanceLock()) app.exit(0)

app.on('second-instance', () => {
  const win = BrowserWindow.getAllWindows()[0]
  if (!win) return
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
})

function createWindow(): void {
  const mainWindow = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 960,
    minHeight: 640,
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false
    }
  })

  mainWindow.on('ready-to-show', () => {
    mainWindow.show()
  })

  mainWindow.webContents.on('preload-error', (_event, preloadPath, error) => {
    console.error('[preload-error]', preloadPath, error)
  })

  mainWindow.webContents.setWindowOpenHandler((details) => {
    shell.openExternal(details.url)
    return { action: 'deny' }
  })

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

app.whenReady().then(() => {
  electronApp.setAppUserModelId('com.mulesoft.govcloud-migration-tool')
  applyChromiumCaBlocklist()

  // The local database (SQLITE_MIGRATION_PLAN.md §8.1), opened before any
  // handler or the session log can use it. MIGRATION_DB_PATH is for tests/dev.
  openLocalDb(process.env['MIGRATION_DB_PATH'] || join(app.getPath('userData'), 'migration.db'))
  // Execute runs the last session left running: aborted, with their follow-ups (F52).
  void workspace.abortInterruptedRuns()

  // Dev only: short sessions with no refresh, to try the re-login pause (BROWSER_LOGIN_PLAN.md §6).
  const devTtl = Number(process.env['DEV_SESSION_TTL_SECONDS'])
  if (is.dev && devTtl > 0) setDevSessionTtl(devTtl)

  // Migration engine IPC surface. Each handler below is the seam where the
  // real Anypoint Platform client (source/target) plugs in — the renderer
  // never talks to the network directly, matching the "no direct network
  // access from the UI layer" boundary in the architecture doc.
  // A new login starts a new catalog session for that org (§6.2).
  // Browser sign-in (BROWSER_LOGIN_PLAN.md §4.1). Only the result reaches the renderer, never a token.
  ipcMain.handle('anypoint:browserLogin', async (_event, args) => {
    const result = await browserLogin(args)
    clearCatalogSession(args.label)
    saveLogin(args.label, { baseUrl: args.baseUrl, clientId: args.clientId.trim(), ssoPortalUrl: args.ssoPortalUrl, loopbackPorts: args.loopbackPorts })
    return result
  })
  ipcMain.handle('anypoint:cancelBrowserLogin', (_event, args) => cancelBrowserLogin(args?.label))
  ipcMain.handle('anypoint:reopenBrowserLogin', (_event, args) => reopenBrowserLogin(args?.label, args?.page === 'portal' ? 'portal' : 'signIn'))
  // Sign-out revokes the tokens (BROWSER_LOGIN_PLAN.md §4.5). Not while a run uses the orgs.
  ipcMain.handle('anypoint:logout', async (_event, args) => {
    const label = args?.label === 'target' ? 'target' : 'source'
    if (workspace.anyRunActive()) throw new Error('Execute is running — stop it, or let it finish, before signing out')
    await revokeAndLogout(label)
    clearCatalogSession(label)
  })
  // Sign-out after no activity (shared/idleSignOut.ts): both orgs, never while a run uses them.
  ipcMain.handle('session:runActive', () => workspace.anyRunActive())
  ipcMain.handle('anypoint:idleSignOut', async (_event, args) => {
    if (workspace.anyRunActive()) return { signedOut: false }
    await Promise.all([revokeAndLogout('source'), revokeAndLogout('target')])
    clearCatalogSession('source')
    clearCatalogSession('target')
    const minutes = Number(args?.minutes)
    logInfo(`Signed out of both orgs after ${Number.isFinite(minutes) ? `${minutes} minutes` : 'a time'} with no activity`)
    return { signedOut: true }
  })
  ipcMain.handle('settings:getLogin', () => getLoginSettings())
  // Signing in again while Execute waits (BROWSER_LOGIN_PLAN.md §4.3): same org,
  // same control plane and Connected App; the catalog and the session log are kept.
  ipcMain.handle('anypoint:reauthenticate', async (_event, args) => {
    const label = args?.label === 'target' ? 'target' : 'source'
    const prev = reauthDetails(label)
    if (!prev) throw new Error(`${label}: not signed in`)
    const expected = { expectedOrgId: prev.orgId }
    return browserLogin(
      { label, baseUrl: prev.baseUrl, clientId: prev.clientId, clientSecret: prev.clientSecret ?? '', ssoPortalUrl: prev.ssoPortalUrl, loopbackPorts: prev.loopbackPorts },
      expected
    )
  })
  ipcMain.handle('db:status', () => getDbStatus())
  ipcMain.handle('db:reconcilePhase', (_event, args) => workspace.syncAccessManagement(args ?? {}))
  ipcMain.handle('db:acknowledgeDifference', (_event, args) => acknowledgeDifference(args.mappingId, args.reason))

  ipcMain.handle('runtime:fetchAndAnalyze', (_event, args) => fetchAndAnalyze(args))
  ipcMain.handle('runtime:listStored', (_event, args) => listStoredArtifacts(String(args.orgId), String(args.envId)))
  ipcMain.handle('runtime:exportArtifact', (_event, args) =>
    exportArtifact(String(args.sha256), args.suggestedName ? String(args.suggestedName) : undefined)
  )

  // Migration workspace (MIGRATION_WORKSPACE_PLAN.md W-2). Args are validated
  // in the service; plan/run/follow-up writes are not exposed.
  ipcMain.handle('catalog:sourceStructure', (_event, args) => workspace.sourceStructure(args ?? {}))
  ipcMain.handle('catalog:setAutoSync', (_event, args) => workspace.setAutoSyncSetting(args ?? {}))
  ipcMain.handle('catalog:query', (_event, args) => workspace.queryAssets(args ?? {}))
  ipcMain.handle('catalog:assetDetail', (_event, args) => workspace.assetDetail(args ?? {}))
  ipcMain.handle('workspace:setSelectionMatching', (_event, args) => workspace.setSelectionMatching(args ?? {}))
  ipcMain.handle('workspace:syncModule', (_event, args) => workspace.syncModule(args ?? {}))
  ipcMain.handle('workspace:recheckAsset', (_event, args) => workspace.recheckAsset(args ?? {}))
  ipcMain.handle('workspace:runtimeAppLive', (_event, args) => workspace.runtimeAppLive(args ?? {}))
  ipcMain.handle('workspace:getPlanOptions', (_event, args) => workspace.getPlanOptions(args ?? {}))
  ipcMain.handle('workspace:setPlanOptions', (_event, args) => workspace.setPlanOptions(args ?? {}))
  ipcMain.handle('workspace:getBusinessGroupCreate', (_event, args) => workspace.getBusinessGroupCreate(args ?? {}))
  ipcMain.handle('workspace:setBusinessGroupCreate', (_event, args) => workspace.setBusinessGroupCreate(args ?? {}))
  ipcMain.handle('workspace:getExchangePlanOptions', (_event, args) => workspace.getExchangePlanOptions(args ?? {}))
  ipcMain.handle('workspace:setExchangePlanOptions', (_event, args) => workspace.setExchangePlanOptions(args ?? {}))
  ipcMain.handle('workspace:getApimPlanOptions', (_event, args) => workspace.getApimPlanOptions(args ?? {}))
  ipcMain.handle('workspace:setApimPlanOptions', (_event, args) => workspace.setApimPlanOptions(args ?? {}))
  ipcMain.handle('workspace:apimOmniGateways', (_event, args) => workspace.apimOmniGateways(args ?? {}))
  ipcMain.handle('workspace:getNetworkPlanOptions', (_event, args) => workspace.getNetworkPlanOptions(args ?? {}))
  ipcMain.handle('workspace:setNetworkPlanOptions', (_event, args) => workspace.setNetworkPlanOptions(args ?? {}))
  ipcMain.handle('workspace:chooseTlsFiles', (_event, args) => workspace.chooseTlsFiles(args ?? {}))
  ipcMain.handle('workspace:clearTlsFiles', (_event, args) => workspace.clearTlsFiles(args ?? {}))
  ipcMain.handle('workspace:tlsFilesChosen', (_event, args) => workspace.tlsFilesChosen(args ?? {}))
  ipcMain.handle('workspace:setNetworkEnvironments', (_event, args) => workspace.setNetworkEnvironments(args ?? {}))
  ipcMain.handle('transform:pomFiles', (_event, args) => transformPomFiles(args ?? {}))
  ipcMain.handle('workspace:exportNetworkBlueprint', (_event, args) => workspace.exportNetworkBlueprint(args ?? {}))
  ipcMain.handle('cicd:saveBundle', () => saveCicdBundle())
  ipcMain.handle('workspace:usersNotInTarget', (_event, args) => workspace.usersNotInTarget(args ?? {}))
  ipcMain.handle('workspace:identityProviderLinks', (_event, args) => workspace.identityProviderLinks(args ?? {}))
  ipcMain.handle('workspace:setIdentityProviderLink', (_event, args) => workspace.setIdentityProviderLink(args ?? {}))
  ipcMain.handle('workspace:userMatch', (_event, args) => workspace.userMatch(args ?? {}))
  ipcMain.handle('workspace:setUserTarget', (_event, args) => workspace.setUserTarget(args ?? {}))
  ipcMain.handle('workspace:networkPlanLookups', (_event, args) => workspace.networkPlanLookups(args ?? {}))
  ipcMain.handle('workspace:runtimePlanLookups', (_event, args) => workspace.runtimePlanLookups(args ?? {}))
  ipcMain.handle('workspace:setRuntimeSecureValues', (_event, args) => workspace.setRuntimeSecureValues(args ?? {}))
  ipcMain.handle('workspace:getRuntimeSecureNames', (_event, args) => workspace.getRuntimeSecureNames(args ?? {}))
  ipcMain.handle('workspace:listWaves', (_event, args) => workspace.listWaves(args ?? {}))
  ipcMain.handle('workspace:createWave', (_event, args) => workspace.createWave(args ?? {}))
  ipcMain.handle('workspace:updateWave', (_event, args) => workspace.updateWave(args ?? {}))
  ipcMain.handle('workspace:getWaveScope', (_event, args) => workspace.getWaveScope(args ?? {}))
  ipcMain.handle('workspace:setWaveScope', (_event, args) => workspace.setWaveScope(args ?? {}))
  ipcMain.handle('workspace:getSelection', (_event, args) => workspace.getSelection(args ?? {}))
  ipcMain.handle('workspace:setSelection', (_event, args) => workspace.setSelection(args ?? {}))
  ipcMain.handle('workspace:clearSelection', (_event, args) => workspace.clearSelection(args ?? {}))
  ipcMain.handle('workspace:getPlan', (_event, args) => workspace.getPlan(args ?? {}))
  ipcMain.handle('workspace:buildPlan', (_event, args) => workspace.buildPlan(args ?? {}))
  ipcMain.handle('workspace:executePlan', (_event, args) => workspace.executePlan(args ?? {}))
  ipcMain.handle('workspace:stopRun', (_event, args) => workspace.stopRun(args ?? {}))
  ipcMain.handle('workspace:getLatestRun',(_event, args) => workspace.getLatestRun(args ?? {}))
  ipcMain.handle('workspace:getReport', (_event, args) => workspace.getReport(args ?? {}))
  ipcMain.handle('workspace:getConsolidatedReport', (_event, args) => workspace.getConsolidatedReport(args ?? {}))
  ipcMain.handle('workspace:listFollowUps', (_event, args) => workspace.listFollowUps(args ?? {}))
  ipcMain.handle('workspace:resolveFollowUp', (_event, args) => workspace.resolveFollowUp(args ?? {}))
  ipcMain.handle('workspace:followUpHistory', (_event, args) => workspace.followUpHistory(args ?? {}))
  ipcMain.handle('logs:listSessions', (_event, args) => workspace.listSessionLogs(args ?? {}))
  ipcMain.handle('logs:entries', (_event, args) => workspace.logEntries(args ?? {}))
  ipcMain.handle('logs:export', (_event, args) => workspace.exportLog(args ?? {}))
  ipcMain.handle('logs:view', (_event, args) => workspace.logView(args ?? {}))

  openSessionLog()

  // Downloaded JARs only live for one run — clear any left over from a previous session.
  void purgeAllArtifacts().catch(() => undefined)
  void sweepExchangeTemp()

  createWindow()

  app.on('activate', function () {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

// Closes the session log and writes the queued run-log entries before quitting
// (at most 3 s), then closes the database.
let logsClosed = false
app.on('before-quit', (event) => {
  if (logsClosed) return
  event.preventDefault()
  logsClosed = true
  cancelBrowserLogin()
  // Revoke what can be revoked (at most 2 s), then close the logs.
  void Promise.allSettled([revokeAndLogout('source'), revokeAndLogout('target')])
    .then(() => closeRunLogs())
    .finally(() => {
      closeLocalDb()
      app.quit()
    })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
