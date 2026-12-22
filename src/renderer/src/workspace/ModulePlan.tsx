/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { useCallback, useEffect, useState, type JSX } from 'react'
import type { PlanAction, PlanItem, RuntimePlanLookups, WorkspaceModule } from '../../../shared/workspaceTypes'
import { invalidateCatalog, useCatalogQuery } from './useCatalogQuery'
import { MODULE_CATEGORIES, PLAN_SECTION_LABELS, ageText, bgLabel } from './workspaceView'
import PlanStepDrawer from './PlanStepDrawer'
import BusinessGroupCreatePanel from './BusinessGroupCreatePanel'
import { RuntimeAppOptionsPanel, RuntimeDestinationPanel } from './RuntimePlanPanels'
import { ApimGatewayDefaultsPanel, ApimInstanceGatewayPanel, ApimOmniGatewaysPanel } from './ApimGatewayPanels'
import NetworkPlanPanel from './NetworkPlanPanel'
import StageTitle from './StageTitle'
import { EXCHANGE_LATEST_VERSIONS } from '../../../shared/exchangeTypes'
import HelpButton from '../help/HelpButton'

// Plan stage of a ported module (MIGRATION_WORKSPACE_PLAN.md §5, W-4d): the
// saved plan built in main from the wave's selection, one section per type
// in dependency order; a row opens its step's details (runs after, blockers)
// in the side drawer. Out of date (selection, scope or catalog changed since
// it was built) → Re-plan. Runtime Manager (W-7b2) adds its destination
// defaults above the plan and each app's options in its step drawer.

interface Props {
  waveId: number
  module: WorkspaceModule
  title: string
  onBack: () => void
  onContinue: () => void
}

const ACTIONS: PlanAction[] = ['create', 'update', 'skip', 'manual', 'blocked']

const ACTION_LABELS: Record<PlanAction, string> = {
  create: 'Create',
  update: 'Update',
  skip: 'Skip',
  manual: 'Manual',
  blocked: 'Blocked'
}

const ACTION_PILL: Record<PlanAction, string> = {
  create: 'pill pill-pending',
  update: 'pill pill-queued',
  skip: 'pill pill-success',
  manual: 'pill pill-differs',
  blocked: 'pill pill-failed'
}

export default function ModulePlan({ waveId, module, title, onBack, onContinue }: Props): JSX.Element {
  const q = useCatalogQuery(`plan:${waveId}:${module}`, () => window.api.getPlan({ waveId, module }))
  const [building, setBuilding] = useState(false)
  const [buildError, setBuildError] = useState<string>()
  const [showSkipped, setShowSkipped] = useState(false)
  const [openSeq, setOpenSeq] = useState<number | null>(null)
  const close = useCallback(() => setOpenSeq(null), [])
  const view = q.data
  const items = view?.items ?? []
  const now = Date.now()
  const categories = MODULE_CATEGORIES[module] ?? []
  const label = (key: string): string =>
    categories.find((c) => c.key === key)?.plural ?? PLAN_SECTION_LABELS[module]?.[key] ?? key
  const bySeq = new Map(items.map((i) => [i.seq, i]))
  // Access Management steps carry the business group they sit in.
  const hasBg = items.some((i) => typeof i.params.sourceBgId === 'string')
  const tally = (a: PlanAction): number => items.filter((i) => i.action === a).length
  const shown = showSkipped ? items : items.filter((i) => i.action !== 'skip')
  const sections = [...new Set(items.map((i) => i.category))].map((c) => ({
    category: c,
    all: items.filter((i) => i.category === c),
    rows: shown.filter((i) => i.category === c)
  }))
  // Network Configurations has no create steps yet: Execute turns every step into a follow-up.
  const actionable = module === 'network_configurations' ? items.length : tally('create') + tally('update')
  const opened: PlanItem | undefined = openSeq === null ? undefined : bySeq.get(openSeq)

  const runtime = module === 'runtime_manager'
  const options = useCatalogQuery(runtime ? `planOptions:${waveId}` : null, () => window.api.getPlanOptions({ waveId, module }))
  const network = module === 'network_configurations'
  const networkOptions = useCatalogQuery(network ? `networkPlanOptions:${waveId}` : null, () => window.api.getNetworkPlanOptions({ waveId }))
  const exchange = module === 'exchange'
  const exchangeOptions = useCatalogQuery(exchange ? `exchangePlanOptions:${waveId}` : null, () => window.api.getExchangePlanOptions({ waveId }))
  const apim = module === 'api_manager'
  const apimOptions = useCatalogQuery(apim ? `apimPlanOptions:${waveId}` : null, () => window.api.getApimPlanOptions({ waveId }))
  const apimGateways = useCatalogQuery(apim ? `apimOmniGateways:${waveId}` : null, () => window.api.apimOmniGateways({ waveId }))
  const [optionError, setOptionError] = useState<string>()
  async function setLatestOnly(latestOnly: boolean): Promise<void> {
    setOptionError(undefined)
    try {
      await window.api.setExchangePlanOptions({ waveId, latestOnly })
      invalidateCatalog()
    } catch (err) {
      setOptionError((err as Error).message)
    }
  }
  const networkLookups = useCatalogQuery(network ? `networkPlanLookups:${waveId}` : null, () => window.api.networkPlanLookups({ waveId }))
  const [lookups, setLookups] = useState<RuntimePlanLookups>()
  const [lookupsError, setLookupsError] = useState<string>()
  const [held, setHeld] = useState<Record<string, string[]>>({})
  const loadLookups = useCallback(
    async (refresh: boolean): Promise<void> => {
      setLookupsError(undefined)
      try {
        setLookups(await window.api.runtimePlanLookups({ waveId, refresh }))
      } catch (err) {
        setLookupsError((err as Error).message)
      }
    },
    [waveId]
  )
  useEffect(() => {
    if (!runtime) return
    void loadLookups(false)
    window.api
      .getRuntimeSecureNames({ waveId })
      .then(setHeld)
      .catch(() => undefined)
  }, [runtime, waveId, loadLookups])

  async function build(): Promise<void> {
    setBuilding(true)
    setBuildError(undefined)
    try {
      await window.api.buildPlan({ waveId, module })
      invalidateCatalog()
    } catch (err) {
      setBuildError((err as Error).message)
    } finally {
      setBuilding(false)
    }
  }

  return (
    <div className="screen">
      <StageTitle module={module} title={title} stage="plan" />
      <p className="muted">
        The wave&apos;s selection turned into ordered steps, from the last sync. Nothing is written to the target
        until Execute.
      </p>

      <div className="asset-sync">
        <button type="button" onClick={() => void build()} disabled={building}>
          {building ? 'Building…' : view ? '↻ Re-plan' : 'Build plan'}
        </button>
        <HelpButton page="plan" section="build" />
        {view && (
          <span className={view.outOfDate ? 'status-warn' : 'muted'}>
            {view.outOfDate
              ? `Out of date: the selection, scope${runtime || exchange || apim ? ', options' : ''} or sync results changed since this plan was built. Re-plan.`
              : `Plan #${view.plan.id} · built ${ageText(view.plan.createdAt, now)} by ${view.plan.createdBy}`}
            {view.outOfDate && <HelpButton page="plan" section="out-of-date" />}
          </span>
        )}
        {!view && !q.loading && !q.error && <span className="muted">No plan yet for this wave.</span>}
        {(buildError || q.error) && <span className="status-error">{buildError ?? q.error}</span>}
      </div>

      {runtime && options.data && (
        <RuntimeDestinationPanel
          waveId={waveId}
          lookups={lookups}
          lookupsError={lookupsError}
          options={options.data}
          onSaved={invalidateCatalog}
          onRefreshTargets={() => void loadLookups(true)}
        />
      )}

      {exchange && exchangeOptions.data && (
        <div className="card">
          <label className="row">
            <input
              type="checkbox"
              checked={exchangeOptions.data.latestOnly}
              onChange={(e) => void setLatestOnly(e.target.checked)}
            />
            Only the latest {EXCHANGE_LATEST_VERSIONS} versions of each asset
            <HelpButton page="exchange" section="plan-latest-versions" />
          </label>
          <p className="note">
            Publishing every old version takes a long time. With this on, the plan publishes only each selected asset&apos;s
            newest {EXCHANGE_LATEST_VERSIONS} versions that the target doesn&apos;t have. Older versions a selected version
            depends on are still published. Re-plan after changing it.
          </p>
          {optionError && <p className="status-error">{optionError}</p>}
        </div>
      )}

      {network && networkOptions.data && (
        <NetworkPlanPanel
          waveId={waveId}
          vpcs={items.filter((i) => i.category === 'network_isolation')}
          tlsContexts={items.filter((i) => i.category === 'tls_and_certificates' && i.action === 'create')}
          options={networkOptions.data}
          lookups={networkLookups.data}
          onSaved={invalidateCatalog}
        />
      )}

      {apim && apimOptions.data && <ApimGatewayDefaultsPanel waveId={waveId} options={apimOptions.data} onSaved={invalidateCatalog} />}
      {apim && apimOptions.data && apimGateways.data && (
        <ApimOmniGatewaysPanel waveId={waveId} envs={apimGateways.data} options={apimOptions.data} onSaved={invalidateCatalog} />
      )}
      {apim && apimGateways.error && <p className="status-error">Couldn&apos;t list the Omni Gateways: {apimGateways.error}</p>}

      {view && (
        <div className={opened ? 'with-drawer' : undefined}>
          <div className="asset-status-chips">
            {ACTIONS.map((a) => (
              <span key={a} className={ACTION_PILL[a]}>
                {tally(a)} {ACTION_LABELS[a].toLowerCase()}
              </span>
            ))}
            <HelpButton page="plan" section="actions" />
            <label className="row">
              <input type="checkbox" checked={showSkipped} onChange={(e) => setShowSkipped(e.target.checked)} />
              Show skipped
            </label>
          </div>
          <p className="muted">
            {items.length} step(s). One selected object can need more than one step
            {module === 'api_manager' ? ' (its policies, SLA tiers and contracts), plus follow-ups' : ''}
            {module === 'anypoint_mq' ? ' (its dead-letter queue, bound queues and bindings)' : ''}.
          </p>
          {view.outsideScope > 0 && (
            <p className="note">
              {view.outsideScope} selected object(s) are outside the wave&apos;s scope and are left out of the plan. To drop
              them, use <strong>Clear all selections</strong> on Discover and tick again what you want.
            </p>
          )}

          {sections.map((s) => (
            <details key={s.category} className="card asset-section" open>
              <summary>
                <span className="asset-section-title">
                  {label(s.category)} <span className="muted">({s.all.length})</span>
                </span>
                <span className="asset-section-counts">
                  {ACTIONS.map((a) => [a, s.all.filter((i) => i.action === a).length] as const)
                    .filter(([, n]) => n > 0)
                    .map(([a, n]) => (
                      <span key={a} className={ACTION_PILL[a]}>
                        {n} {ACTION_LABELS[a].toLowerCase()}
                      </span>
                    ))}
                </span>
              </summary>
              {s.rows.length === 0 ? (
                <p className="muted">Everything here is skipped.</p>
              ) : (
                <table className="inventory-table fixed-cols">
                  <colgroup>
                    <col className="col-lead" />
                    <col className="col-name" />
                    {hasBg && <col />}
                    <col className="col-action" />
                    <col />
                  </colgroup>
                  <thead>
                    <tr>
                      <th scope="col">#</th>
                      <th scope="col">Name</th>
                      {hasBg && <th scope="col">Business group</th>}
                      <th scope="col">Action</th>
                      <th scope="col">Why</th>
                    </tr>
                  </thead>
                  <tbody>
                    {s.rows.map((i) => (
                      <tr
                        key={i.seq}
                        className={`asset-row ${i.seq === openSeq ? 'row-current' : ''}`}
                        title="Show the step's details"
                        onClick={() => setOpenSeq(i.seq)}
                      >
                        <td className="muted">{i.seq}</td>
                        <td>{i.name ?? i.sourceObjectId}</td>
                        {hasBg && (
                          <td>{typeof i.params.sourceBgId === 'string' ? bgLabel(i.params.sourceBgName as string | null, i.params.sourceBgId) : '—'}</td>
                        )}
                        <td>
                          <span className={ACTION_PILL[i.action]}>{ACTION_LABELS[i.action]}</span>
                        </td>
                        <td>{i.reason}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </details>
          ))}

          {opened && (
            <PlanStepDrawer
              key={opened.seq}
              item={opened}
              categoryLabel={label(opened.category)}
              actionLabel={ACTION_LABELS[opened.action]}
              actionPill={ACTION_PILL[opened.action]}
              bySeq={bySeq}
              onOpen={setOpenSeq}
              onClose={close}
            >
              {module === 'access_management' && opened.category === 'business_groups' && opened.action === 'create' && (
                <BusinessGroupCreatePanel waveId={waveId} bgId={opened.sourceObjectId} />
              )}
              {runtime && options.data && (
                <RuntimeAppOptionsPanel
                  key={`${opened.sourceObjectId}:${JSON.stringify(options.data.apps[opened.sourceObjectId] ?? {})}`}
                  waveId={waveId}
                  item={opened}
                  lookups={lookups}
                  saved={options.data.apps[opened.sourceObjectId]}
                  held={held[opened.sourceObjectId] ?? []}
                  onSaved={invalidateCatalog}
                  onHeld={(names) => setHeld((h) => ({ ...h, [opened.sourceObjectId]: names }))}
                />
              )}
              {apim && apimOptions.data && opened.category === 'instance' && (
                <ApimInstanceGatewayPanel
                  key={`${opened.sourceObjectId}:${JSON.stringify(apimOptions.data.instances[opened.sourceObjectId] ?? {})}`}
                  waveId={waveId}
                  item={opened}
                  options={apimOptions.data}
                  onSaved={invalidateCatalog}
                />
              )}
            </PlanStepDrawer>
          )}
        </div>
      )}

      <div className="actions">
        <button type="button" onClick={onBack}>
          Back
        </button>
        <button
          type="button"
          className="primary"
          disabled={!view || view.outOfDate || actionable === 0}
          title={!view ? 'Build the plan first' : view.outOfDate ? 'Re-plan first' : actionable === 0 ? 'Nothing to create or update' : undefined}
          onClick={onContinue}
        >
          Continue to Execute
        </button>
      </div>
    </div>
  )
}
