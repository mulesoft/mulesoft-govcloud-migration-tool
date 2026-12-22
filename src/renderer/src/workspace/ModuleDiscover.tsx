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
import { ASSET_STATUS_LABELS, MODULE_CATEGORIES, bgLabel, type DiscoverFocus } from './workspaceView'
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
  const [open, setOpen] = useState<AssetRow | null>(null)
  const [statuses, setStatuses] = useState<AssetStatus[]>(focus ? [] : DEFAULT_STATUSES)
  const [bgId, setBgId] = useState('')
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
    () => ({ statuses, bgIds: bgId ? [bgId] : undefined, search: search || undefined, selectedOnly, showStopped, forSelectedVpcs: module === 'network_configurations' }),
    [statuses, bgId, search, selectedOnly, showStopped, module]
  )

  const sel = useCatalogQuery(`selection:${waveId}:${module}`, () => window.api.getSelection({ waveId, module }))
  const selectedCount = sel.data?.length ?? 0
  const [clearing, setClearing] = useState(false)
  const [clearError, setClearError] = useState<string>()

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
      <p className="muted">
        Source objects in this wave&apos;s scope, by type, with their migration status from the last sync. Sync reads
        source and target from Anypoint and compares them. Ticks are saved to the wave.
      </p>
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
                {bgLabel(b.name, b.id)} ({b.count})
              </option>
            ))}
          </select>
          <HelpButton page="discover" section="filters" />
        </div>
        {module === 'network_configurations' && (
          <p className="muted">
            Select a VPC to narrow the other sections to that VPC and its business group. Clear the VPC selection to see everything again.{' '}
            <HelpButton page="network-configurations" section="discover-vpc" />
          </p>
        )}

        <div className="asset-status-chips" role="group" aria-label="Status">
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
        </div>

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
        <button
          type="button"
          className="primary"
          disabled={!sel.data?.length}
          title={sel.data?.length ? undefined : 'Select something first'}
          onClick={onContinue}
        >
          Continue to Plan
        </button>
      </div>
    </div>
  )
}
