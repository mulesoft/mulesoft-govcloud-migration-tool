/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

// Dev-only convenience so the renderer can be previewed in a plain browser
// tab (e.g. for design review / screenshots) without the Electron preload
// bridge. Tree-shaken out of production builds by the import.meta.env.DEV
// check below. Structurally checked against the global `Window.api` type
// declared in src/preload/index.d.ts.
if (import.meta.env.DEV && typeof window.api === 'undefined') {
  console.warn('[devApiFallback] window.api missing — installing mock sign-in (Electron preload did not attach)')
  window.api = {
    browserLogin: async (args) => {
      await new Promise((resolve) => setTimeout(resolve, 1500))
      return {
        ok: true,
        orgName: args.label === 'source' ? 'Preview source org' : 'Preview target org',
        orgId: `${args.label}-org-preview`,
        userFullName: 'Preview User',
        username: 'preview.user',
        silentRefresh: true
      }
    },
    cancelBrowserLogin: async () => false,
    reopenBrowserLogin: async () => false,
    logout: async () => undefined,
    idleSignOut: async () => ({ signedOut: true }),
    isRunActive: async () => false,
    reauthenticate: async (args) => ({
      ok: true,
      orgName: 'Preview org',
      orgId: `${args.label}-org-preview`,
      userFullName: 'Preview User',
      username: 'preview.user',
      silentRefresh: true
    }),
    getLoginSettings: async () => ({}),
    getDbStatus: async () => ({ ok: new URLSearchParams(location.search).get('dbStatus') !== 'unreachable' }),
    reconcilePhase: async (args) => {
      await new Promise((resolve) => setTimeout(resolve, 500))
      const categories: Array<
        | 'business_groups'
        | 'environments'
        | 'teams'
        | 'users'
        | 'connected_apps'
        | 'role_groups'
        | 'trusted_domains'
      > = [
        'business_groups',
        'environments',
        'teams',
        'users',
        'connected_apps',
        'role_groups',
        'trusted_domains'
      ]
      return categories.map((category) => ({
        phase: args.phase,
        category,
        status: 'reconciled' as const,
        sourceCount: 1,
        targetCount: 1,
        matchedCount: 1,
        pendingCount: 0,
        failedCount: 0,
        differsCount: 0
      }))
    },
    acknowledgeDifference: async () => {
      await new Promise((resolve) => setTimeout(resolve, 300))
    },
    fetchAndAnalyzeRuntimeApp: async () => {
      throw new Error('Runtime deployments need the Electron app (no preload bridge in browser preview)')
    },
    listStoredRuntimeArtifacts: async () => [],
    exportRuntimeArtifact: async () => ({ saved: false }),
    getSourceStructure: async () => ({
      rootId: 'dev-root',
      businessGroups: [{ id: 'dev-root', name: 'Dev root' }],
      environments: [{ id: 'dev-sbx', name: 'Sandbox', bgId: 'dev-root', type: 'sandbox' }],
      refreshedAt: new Date().toISOString(),
      loadedFrom: 'live' as const
    }),
    setAutoSync: async () => undefined,
    listWaves: async () => [],
    createWave: async () => {
      throw new Error('Waves need the Electron main process and the DB')
    },
    updateWave: async () => {
      throw new Error('Waves need the Electron main process and the DB')
    },
    getWaveScope: async () => [],
    setWaveScope: async () => [],
    getSelection: async () => [],
    setSelection: async () => undefined,
    clearSelection: async () => ({ count: 0 }),
    queryAssets: async (args) => ({
      rows: [],
      total: 0,
      page: args.page ?? 1,
      pageSize: args.pageSize ?? 15,
      facets: { statuses: {}, categories: {}, bgs: [] },
      syncedAt: null,
      syncWarnings: [],
      noTarget: 0
    }),
    setSelectionMatching: async () => ({ count: 0 }),
    syncModule: async () => ({ synced: 0, skipped: 0, errors: [] }),
    recheckAsset: async () => undefined,
    runtimeAppLive: async () => ({ properties: [], more: 0, apis: [], analyzed: false }),
    getPlanOptions: async () => ({ defaults: {}, apps: {} }),
    setPlanOptions: async () => undefined,
    getBusinessGroupCreate: async () => {
      throw new Error('Plans need the Electron main process')
    },
    setBusinessGroupCreate: async () => undefined,
    getExchangePlanOptions: async () => ({ latestOnly: false }),
    setExchangePlanOptions: async () => undefined,
    getApimPlanOptions: async () => ({ gateway: 'mule' as const, instances: {}, omniGateways: {} }),
    setApimPlanOptions: async () => undefined,
    apimOmniGateways: async () => [],
    getNetworkPlanOptions: async () => ({ spaces: {} }),
    setNetworkPlanOptions: async () => undefined,
    setNetworkEnvironments: async () => undefined,
    chooseTlsFiles: async () => ({ chosen: false }),
    clearTlsFiles: async () => undefined,
    tlsFilesChosen: async () => ({}),
    transformPomFiles: async () => ({ saved: false, poms: 0, changes: 0 }),
    exportNetworkBlueprint: async () => ({ saved: false }),
    saveCicdBundle: async () => ({ saved: false }),
    usersNotInTarget: async () => [],
    identityProviderLinks: async () => ({ rows: [], targetProviders: [], syncedAt: null }),
    setIdentityProviderLink: async () => undefined,
    userMatch: async () => ({ reconcileStatus: null, detail: null, match: null, takenBy: {} }),
    setUserTarget: async () => undefined,
    networkPlanLookups: async () => ({ targetBgs: [] }),
    runtimePlanLookups: async () => ({ targetBgs: [] }),
    setRuntimeSecureValues: async () => [],
    getRuntimeSecureNames: async () => ({}),
    getAssetDetail: async () => ({
      mappingId: null,
      reconcileStatus: null,
      detail: null,
      diff: null,
      acknowledgedAt: null,
      ackReason: null,
      targetObjectId: null,
      targetObjectName: null,
      lastReconciledAt: null,
      updatedBy: null,
      followUps: []
    }),
    getPlan: async () => null,
    buildPlan: async () => {
      throw new Error('Plans need the Electron main process')
    },
    executePlan: async () => {
      throw new Error('Execute needs the Electron main process')
    },
    stopRun: async () => {
      throw new Error('Execute needs the Electron main process')
    },
    getLatestRun: async () => null,
    getReport: async () => ({ runs: [], latest: [], followUps: [] }),
    getConsolidatedReport: async () => ({ generatedAt: new Date().toISOString(), rows: [], otherSteps: [] }),
    listFollowUps: async () => [],
    resolveFollowUp: async () => undefined,
    followUpHistory: async () => [],
    logView: async () => undefined,
    listSessionLogs: async () => ({ rows: [], total: 0 }),
    logEntries: async () => ({ rows: [], total: 0 }),
    exportLog: async () => {
      throw new Error('Export needs the Electron main process')
    },
    onLog: () => () => {},
    onReloginRequired: () => () => {}
  }
}
