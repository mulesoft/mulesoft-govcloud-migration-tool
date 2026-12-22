/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { Fragment, useCallback, useEffect, useMemo, useState, type JSX } from 'react'
import {
  ASSET_STATUSES,
  type AssetFilters,
  type AssetPage,
  type AssetRow,
  type AssetStatus,
  type WorkspaceModule
} from '../../../shared/workspaceTypes'
import AssetSync from './AssetSync'
import AssetTable, { rowKey } from './AssetTable'
import DetailsDrawer from './DetailsDrawer'
import IdentityProvidersCard from './IdentityProvidersCard'
import { invalidateCatalog, useCatalogQuery } from './useCatalogQuery'
import { ASSET_STATUS_LABELS, MODULE_CATEGORIES, bgLabel, bgName, type DiscoverFocus } from './workspaceView'
import StageTitle from './StageTitle'
import HelpButton from '../help/HelpButton'

// Discover stage of a ported module (W-4): Sync, the filters every section
// shares, one collapsible table per type, and the details drawer.

interface Props {
  waveId: number
  module: WorkspaceModule
  title: string
  // From a follow-up's "Open in Discover": search for the row, every status, and open its drawer.
  focus?: DiscoverFocus
  onContinue: () => void
}

const DEFAULT_STATUSES: AssetStatus[] = ['not_migrated', 'differs']

export default function ModuleDiscover({ waveId, module, title, focus, onContinue }: Props): JSX.Element {
  // Network Configurations is discovery-only: nothing is compared, so no status filter; one object is picked at a time.
  const network = module === 'network_configurations'
  const [open, setOpen] = useState<AssetRow | null>(null)
  const [statuses, setStatuses] = useState<AssetStatus[]>(focus || network ? [] : DEFAULT_STATUSES)
  const [bgId, setBgId] = useState('')
  const [vpcId, setVpcId] = useState('')
  const [searchInput, setSearchInput] = useState(focus?.objectId ?? '')
  const [search, setSearch] = useState(focus?.objectId ?? '')
  const [selectedOnly, setSelectedOnly] = useState(false)
  // Runtime Manager: stopped apps are hidden until asked for.
  const [showStopped, setShowStopped] = useState(!!focus)
  const [focusPending, setFocusPending] = useState(!!focus)
  // Each section's latest page, for the page-wide counts and sync age.
  const [pages, setPages] = useState<Record<string, AssetPage>>({})
  const categories = MODULE_CATEGORIES[module] ?? []
  const close = useCallback(() => setOpen(null), [])
  const onPage = useCallback((category: string, page: AssetPage) => setPages((p) => ({ ...p, [category]: page })), [])

  useEffect(() => {
    const t = setTimeout(() => setSearch(searchInput.trim()), 300)
    return () => clearTimeout(t)
  }, [searchInput])

  const filters: AssetFilters = useMemo(
    () => ({ statuses, bgIds: bgId ? [bgId] : undefined, search: search || undefined, selectedOnly, showStopped, vpcId: vpcId || undefined }),
    [statuses, bgId, search, selectedOnly, showStopped, vpcId]
  )

  const sel = useCatalogQuery(`selection:${waveId}:${module}`, () => window.api.getSelection({ waveId, module }))
  const selectedCount = sel.data?.length ?? 0
  const [clearing, setClearing] = useState(false)
  const [clearError, setClearError] = useState<string>()
  // The VPC filter's choices: every VPC in scope (one VPC shared with several business groups is listed once).
  const vpcArgs = { waveId, module, filters: { categories: ['network_isolation'] }, pageSize: 50 }
  const vpcList = useCatalogQuery(network ? `assets:${JSON.stringify(vpcArgs)}` : null, () => window.api.queryAssets(vpcArgs))
  const vpcs = useMemo(
    () => [...new Map((vpcList.data?.rows ?? []).map((r) => [String(r.summary?.vpcId ?? ''), r.name])).entries()].filter(([id]) => id).sort((a, b) => a[1].localeCompare(b[1])),
    [vpcList.data]
  )
  const [exporting, setExporting] = useState(false)
  const [exported, setExported] = useState<string>()
  const [exportError, setExportError] = useState<string>()

  async function exportInventory(): Promise<void> {
    setExporting(true)
    setExportError(undefined)
    try {
      const r = await window.api.exportNetworkBlueprint({ waveId })
      setExported(r.saved ? r.path : undefined)
    } catch (err) {
      setExportError((err as Error).message)
    } finally {
      setExporting(false)
    }
  }

  async function clearAll(): Promise<void> {
    if (!window.confirm(`Untick all ${selectedCount} selected object(s) on this tab, also those Discover doesn't list?`)) return
    setClearing(true)
    setClearError(undefined)
    try {
      await window.api.clearSelection({ waveId, module })
      invalidateCatalog()
    } catch (err) {
      setClearError((err as Error).message)
    } finally {
      setClearing(false)
    }
  }

  // Opens the focused row's drawer once its section has loaded it.
  useEffect(() => {
    if (!focusPending || !focus) return
    const hit = pages[focus.category]?.rows.find((r) => r.objectId === focus.objectId)
    if (hit) {
      setOpen(hit)
      setFocusPending(false)
    } else if (pages[focus.category]) {
      setFocusPending(false)
    }
  }, [pages, focus, focusPending])

  // Network Configurations: the one object picked for Set up, by name when a section has it loaded.
  const picked = network ? sel.data?.[0] : undefined
  const pickedName = picked && pages[picked.category]?.rows.find((r) => r.objectId === picked.sourceObjectId)?.name

  const loaded = Object.values(pages)
  const statusCount = (s: AssetStatus): number => loaded.reduce((n, p) => n + (p.facets.statuses[s] ?? 0), 0)
  const bgs = useMemo(() => {
    const byId = new Map<string, { id: string; name: string | null; count: number }>()
    for (const p of Object.values(pages)) {
      for (const b of p.facets.bgs) {
        const prev = byId.get(b.id)
        byId.set(b.id, { ...b, count: (prev?.count ?? 0) + b.count })
      }
    }
    return [...byId.values()].sort((a, b) => (a.name ?? a.id).localeCompare(b.name ?? b.id))
  }, [pages])

  function toggleStatus(s: AssetStatus): void {
    setStatuses((prev) => (prev.includes(s) ? prev.filter((x) => x !== s) : [...prev, s]))
  }

  return (
    <div className="screen">
      <StageTitle module={module} title={title} stage="discover" />
      {network ? (
        <p className="muted">
          The source network in this wave&apos;s scope, as read from CloudHub 1.0. Pick one VPC, VPN, Transit Gateway or
          load balancer to set up in the target; its firewall rules, DNS, certificates and other parts are in its details.
        </p>
      ) : (
        <p className="muted">
          Source objects in this wave&apos;s scope, by type, with their migration status from the last sync. Sync reads
          source and target from Anypoint and compares them. Ticks are saved to the wave.
        </p>
      )}
      <div className={open ? 'with-drawer' : undefined}>
        <AssetSync waveId={waveId} module={module} bgId={bgId} syncedAt={loaded[0]?.syncedAt} warnings={loaded[0]?.syncWarnings}>
          <button
            type="button"
            onClick={() => void clearAll()}
            disabled={clearing || selectedCount === 0}
            title={selectedCount === 0 ? 'Nothing is selected' : 'Untick everything selected on this tab'}
          >
            {clearing ? 'Clearing…' : 'Clear all selections'}
          </button>
          {clearError && <span className="status-error">{clearError}</span>}
          {network && (
            <>
              <button
                type="button"
                onClick={() => void exportInventory()}
                disabled={exporting}
                title="Every discovered network object in the wave's scope, for the network team (Markdown and JSON)"
              >
                {exporting ? 'Exporting…' : 'Export network inventory'}
              </button>
              {exported && <span className="muted">Saved to {exported}</span>}
              {exportError && <span className="status-error">{exportError}</span>}
            </>
          )}
        </AssetSync>

        <div className="asset-filters">
          <input
            type="search"
            aria-label="Search"
            placeholder="Search name, email or id"
            value={searchInput}
            maxLength={200}
            onChange={(e) => setSearchInput(e.target.value)}
          />
          <select aria-label="Business group" value={bgId} onChange={(e) => setBgId(e.target.value)}>
            <option value="">All business groups</option>
            {bgs.map((b) => (
              <option key={b.id} value={b.id}>
                {network ? bgName(b.name, b.id) : bgLabel(b.name, b.id)} ({b.count})
              </option>
            ))}
          </select>
          {network && (
            <select aria-label="VPC" value={vpcId} onChange={(e) => setVpcId(e.target.value)} title="Show only this VPC's VPNs, Transit Gateways and load balancers">
              <option value="">All VPCs</option>
              {vpcs.map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          )}
          <HelpButton page={network ? 'network-configurations' : 'discover'} section={network ? 'discover-vpc' : 'filters'} />
        </div>

        {!network && <div className="asset-status-chips" role="group" aria-label="Status">
          <button
            type="button"
            className={`chip ${statuses.length === 0 ? 'active' : ''}`}
            aria-pressed={statuses.length === 0}
            onClick={() => setStatuses([])}
          >
            All
          </button>
          {ASSET_STATUSES.map((s) => (
            <button
              key={s}
              type="button"
              className={`chip ${statuses.includes(s) ? 'active' : ''}`}
              aria-pressed={statuses.includes(s)}
              onClick={() => toggleStatus(s)}
            >
              {ASSET_STATUS_LABELS[s]} ({statusCount(s)})
            </button>
          ))}
          <HelpButton page="discover" section="statuses" />
          <button
            type="button"
            className={`chip chip-selected ${selectedOnly ? 'active' : ''}`}
            aria-pressed={selectedOnly}
            onClick={() => setSelectedOnly((v) => !v)}
            title="Show only what's selected in this wave"
          >
            {sel.data?.length ?? 0} selected
          </button>
          {module === 'runtime_manager' && (
            <button
              type="button"
              className={`chip ${showStopped ? 'active' : ''}`}
              aria-pressed={showStopped}
              onClick={() => setShowStopped((v) => !v)}
              title="Include applications that are stopped or not running"
            >
              Show stopped apps
            </button>
          )}
        </div>}

        {categories.map((c) => (
          <Fragment key={c.key}>
            {module === 'access_management' && c.key === 'users' && <IdentityProvidersCard waveId={waveId} />}
            <AssetTable
              waveId={waveId}
              module={module}
              category={c}
              filters={filters}
              openKey={open ? rowKey(open) : undefined}
              onOpen={setOpen}
              onPage={onPage}
            />
          </Fragment>
        ))}

        {open && (
          <DetailsDrawer
            key={rowKey(open)}
            waveId={waveId}
            module={module}
            row={open}
            categoryLabel={categories.find((c) => c.key === open.category)?.label ?? open.category}
            onClose={close}
          />
        )}
      </div>
      <div className="actions actions-end">
        {network ? (
          <>
            {picked && <span className="muted">Selected: {pickedName ?? 'an object not listed with these filters'}</span>}
            <button
              type="button"
              className="primary"
              disabled={!picked}
              title={picked ? undefined : 'Pick one object first'}
              onClick={onContinue}
            >
              Continue to Set up
            </button>
          </>
        ) : (
          <button
            type="button"
            className="primary"
            disabled={!sel.data?.length}
            title={sel.data?.length ? undefined : 'Select something first'}
            onClick={onContinue}
          >
            Continue to Plan
          </button>
        )}
      </div>
    </div>
  )
}
