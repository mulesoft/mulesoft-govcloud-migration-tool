/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { useEffect, useState, type JSX } from 'react'
import LogPanel from './components/LogPanel'
import ReloginDialog from './components/ReloginDialog'
import IdleSignOutDialog from './components/IdleSignOutDialog'
import { getIdleSignOut, setIdleSignOut, useIdleSignOut } from './idleSignOut'
import { idleLabel, type IdleSignOutMinutes } from '../../shared/idleSignOut'
import ConnectScreen from './screens/ConnectScreen'
import HelpPanel from './help/HelpPanel'
import { OrgConnection } from './types'
import { DEFAULT_CONTROL_PLANE } from '../../shared/loginHosts'
import WorkspaceShell from './workspace/WorkspaceShell'
import ModuleDiscover from './workspace/ModuleDiscover'
import ModulePlan from './workspace/ModulePlan'
import ModuleExecute from './workspace/ModuleExecute'
import ModuleReport from './workspace/ModuleReport'
import NetworkSetup from './workspace/NetworkSetup'
import type { StageStatus } from './workspace/StageRail'
import type { DiscoverFocus, Stage } from './workspace/workspaceView'
import type { Wave, WorkspaceModule } from '../../shared/workspaceTypes'

function moduleTitle(module: WorkspaceModule): string {
  return module === 'exchange'
    ? 'Exchange'
    : module === 'api_manager'
      ? 'API Manager'
      : module === 'anypoint_mq'
        ? 'Anypoint MQ'
        : module === 'runtime_manager'
          ? 'Runtime Manager'
          : module === 'network_configurations'
            ? 'Network Configurations'
            : 'Access Management'
}

type ReloginRequest = Parameters<Parameters<typeof window.api.onReloginRequired>[0]>[0]

function emptyConnection(label: 'source' | 'target'): OrgConnection {
  return {
    label,
    baseUrl: DEFAULT_CONTROL_PLANE,
    clientId: '',
    clientSecret: '',
    username: '',
    connected: false
  }
}

export default function App(): JSX.Element {
  // Connect first; after that the workspace shell (tabs, waves, stage rail).
  const [view, setView] = useState<'connect' | 'workspace'>('connect')

  const [source, setSource] = useState<OrgConnection>(emptyConnection('source'))
  const [target, setTarget] = useState<OrgConnection>(emptyConnection('target'))

  // Execute paused for a sign-in (BROWSER_LOGIN_PLAN.md §4.3), shown over any screen.
  const [relogin, setRelogin] = useState<{ req: ReloginRequest; since: number }>()
  useEffect(
    () =>
      window.api.onReloginRequired((req) =>
        setRelogin((prev) =>
          req.waiting ? (prev?.req.runId === req.runId ? prev : { req, since: Date.now() }) : prev?.req.runId === req.runId ? undefined : prev
        )
      ),
    []
  )

  function handleConnectionChange(label: 'source' | 'target', patch: Partial<OrgConnection>): void {
    const setter = label === 'source' ? setSource : setTarget
    setter((prev) => ({ ...prev, ...patch }))
    if (patch.connected) setIdleNote(undefined)
  }

  // Sign-out after no activity, chosen on the Connect screen (shared/idleSignOut.ts).
  const [idleMinutes, setIdleMinutes] = useState<IdleSignOutMinutes>(getIdleSignOut)
  const [idleNote, setIdleNote] = useState<string>()
  const idle = useIdleSignOut({
    enabled: source.connected || target.connected,
    minutes: idleMinutes,
    onSignedOut: () => {
      const out = { connected: false, orgName: undefined, orgId: undefined, userFullName: undefined, silentRefresh: undefined, error: undefined }
      setSource((prev) => ({ ...prev, ...out }))
      setTarget((prev) => ({ ...prev, ...out }))
      setView('connect')
      setIdleNote(`Signed out of both orgs after ${idleLabel(idleMinutes)} with no activity. Sign in again to carry on.`)
    }
  })

  // Every module's stages come from the wave's selection, plan and runs in the database.
  function stageStatus(_module: WorkspaceModule, dbSelected?: number): Record<Stage, StageStatus> {
    return {
      discover: { line: `${dbSelected ?? 0} selected` },
      setup: { line: dbSelected ? 'step by step' : '—', disabled: !dbSelected, disabledReason: 'Pick an object in Discover first' },
      plan: { line: dbSelected ? `${dbSelected} selected` : '—', disabled: !dbSelected, disabledReason: 'Select something in Discover first' },
      execute: { line: 'runs the plan' },
      report: { line: 'runs and follow-ups' }
    }
  }

  function renderStage(module: WorkspaceModule, stage: Stage, goTo: (stage: Stage) => void, wave?: Wave, focus?: DiscoverFocus): JSX.Element {
    const title = moduleTitle(module)
    if (!wave) return <p className="muted">Open or create a wave to work on {title}.</p>
    if (stage === 'discover') {
      // Keyed per module: its per-section counts and filters mustn't carry over to another tab.
      // A follow-up's "Open in Discover" starts it afresh on that row.
      const f = focus?.module === module ? focus : undefined
      return (
        <ModuleDiscover
          key={`${wave.id}:${module}:${f?.n ?? 0}`}
          waveId={wave.id}
          module={module}
          title={title}
          focus={f}
          onContinue={() => goTo(module === 'network_configurations' ? 'setup' : 'plan')}
        />
      )
    }
    if (stage === 'setup') {
      return <NetworkSetup key={wave.id} waveId={wave.id} module={module} title={title} onBack={() => goTo('discover')} onContinue={() => goTo('report')} />
    }
    if (stage === 'plan') {
      return <ModulePlan waveId={wave.id} module={module} title={title} onBack={() => goTo('discover')} onContinue={() => goTo('execute')} />
    }
    if (stage === 'execute') {
      return <ModuleExecute waveId={wave.id} module={module} title={title} onBack={() => goTo('plan')} onContinue={() => goTo('report')} />
    }
    return <ModuleReport waveId={wave.id} module={module} title={title} onBack={() => goTo(module === 'network_configurations' ? 'setup' : 'execute')} />
  }

  return (
    <div className="app">
      <header className="app-header">
        <h1>GovCloud Plus Migration Tool</h1>
      </header>

      {/* The guide panel docks beside the page, so both stay usable (IN_APP_HELP_PLAN.md §2). */}
      <div className="app-body">
        <main className={view === 'workspace' ? 'app-main app-main-workspace' : 'app-main'}>
          {view === 'connect' ? (
            <ConnectScreen
              source={source}
              target={target}
              onChange={handleConnectionChange}
              onContinue={() => setView('workspace')}
              idleMinutes={idleMinutes}
              onIdleMinutes={(m) => {
                setIdleMinutes(m)
                setIdleSignOut(m)
              }}
              notice={idleNote}
            />
          ) : (
            <WorkspaceShell
              key={`${source.orgId}:${target.orgId}`}
              source={source}
              target={target}
              stageStatus={stageStatus}
              renderStage={renderStage}
              onConnections={() => setView('connect')}
            />
          )}
        </main>
        <HelpPanel />
      </div>

      <LogPanel />

      {relogin && (
        <ReloginDialog
          key={relogin.req.runId}
          req={relogin.req}
          since={relogin.since}
          onSignedIn={(r) =>
            handleConnectionChange(relogin.req.label, {
              orgName: r.orgName,
              userFullName: r.userFullName,
              username: r.username,
              silentRefresh: r.silentRefresh,
              error: undefined
            })
          }
        />
      )}

      {idle.msLeft !== undefined && !relogin && <IdleSignOutDialog msLeft={idle.msLeft} minutes={idleMinutes} onStay={idle.stay} />}
    </div>
  )
}
