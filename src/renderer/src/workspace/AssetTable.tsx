/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { useEffect, useMemo, useState, type ReactNode, type JSX } from 'react'
import {
  ASSET_PAGE_SIZES,
  ASSET_STATUSES,
  type AssetFilters,
  type AssetPage,
  type AssetRow,
  type AssetSort,
  type UserNotInTargetRow,
  type WorkspaceModule
} from '../../../shared/workspaceTypes'
import { download, toCsv } from './reportExport'
import CsvEncodingSelect from './CsvEncodingSelect'

const USER_CSV_COLUMNS: (keyof UserNotInTargetRow)[] = [
  'email',
  'username',
  'first_name',
  'last_name',
  'identity_provider',
  'idp_user_name',
  'federated',
  'teams',
  'role_groups'
]
import { invalidateCatalog, useCatalogQuery } from './useCatalogQuery'
import { ASSET_STATUS_LABELS, ASSET_STATUS_PILL, TRANSIT_GATEWAY_NOTE, ageText, assetStatusText, bgLabel, bgName, type ModuleCategory } from './workspaceView'
import HelpButton from '../help/HelpButton'

// One type's section of the Discover page (MIGRATION_WORKSPACE_PLAN.md §4):
// a collapsible table with its own columns, sort, paging and select-all,
// one server-side page at a time from catalog:query. Search, BG and status
// filters come from the page. Selection is saved to the wave in the DB.

interface Props {
  waveId: number
  module: WorkspaceModule
  category: ModuleCategory
  // The page's shared filters; the section adds its own category.
  filters: AssetFilters
  openKey?: string
  onOpen: (row: AssetRow) => void
  onPage: (category: string, page: AssetPage) => void
}

interface Column {
  label: string
  sort?: AssetSort
  cell: (r: AssetRow) => ReactNode
  // Shared width class (global.css .fixed-cols); none = takes what's left.
  col?: string
}

export const rowKey = (r: { category: string; objectId: string }): string => `${r.category}:${r.objectId}`

function summaryValue(r: AssetRow, key: string): string {
  const v = r.summary?.[key]
  if (v === null || v === undefined || v === '') return '—'
  return Array.isArray(v) ? v.join(', ') : String(v)
}

const summaryCol = (label: string, key: string): Column => ({ label, cell: (r) => summaryValue(r, key) })

// Each type shows the summary fields the catalog keeps for it (v_catalog).
function columnsFor(module: WorkspaceModule, category: string, now: number): Column[] {
  const name = (label = 'Name'): Column => ({ label, sort: 'name', col: 'col-name', cell: (r) => r.name })
  const bg: Column = { label: 'Business group', sort: 'bg', cell: (r) => bgLabel(r.bgName, r.bgId) }
  const status: Column = {
    label: 'Status',
    sort: 'status',
    col: 'col-status',
    cell: (r) => <span className={ASSET_STATUS_PILL[r.status]}>{assetStatusText(r.status, r.reconcileStatus, r.diffCount, r.followUps)}</span>
  }
  const target: Column = { label: 'Target', col: 'col-target', cell: (r) => r.targetObjectName ?? r.targetObjectId ?? '—' }
  const updated: Column = {
    label: 'Updated',
    sort: 'updated',
    col: 'col-updated',
    cell: (r) => (
      <span title={r.updatedAt ? new Date(r.updatedAt).toLocaleString() : undefined}>
        {r.updatedAt ? ageText(r.updatedAt, now) : '—'}
        {r.updatedBy && <div className="note">{r.updatedBy}</div>}
      </span>
    )
  }
  if (module === 'exchange') return [name(), bg, summaryCol('Latest version', 'latest_version'), status, updated]
  if (module === 'api_manager') {
    const env: Column = { label: 'Business group / env', sort: 'bg', cell: (r) => `${bgLabel(r.bgName, r.bgId)} / ${r.envName ?? r.envId ?? '—'}` }
    switch (category) {
      case 'instances':
        return [name('API'), env, summaryCol('Technology', 'technology'), status, target, updated]
      case 'automated_policies':
        return [name('Policy'), env, summaryCol('Version', 'version'), status, target, updated]
      case 'group_instances':
        return [name('API group'), env, summaryCol('APIs', 'apis'), status, target, updated]
      default:
        return [name(), summaryCol('Grant types', 'grant_types'), status, target, updated]
    }
  }
  if (module === 'anypoint_mq') {
    const env: Column = { label: 'Business group / env', sort: 'bg', cell: (r) => `${bgLabel(r.bgName, r.bgId)} / ${r.envName ?? r.envId ?? '—'}` }
    if (category === 'mq_exchanges') return [name('Exchange'), env, summaryCol('Region', 'region'), summaryCol('Type', 'type'), summaryCol('Bindings', 'bindings'), status, target, updated]
    return [name('Queue'), env, summaryCol('Region', 'region'), summaryCol('Type', 'type'), summaryCol('Dead-letter queue', 'dead_letter_queue'), summaryCol('Fallback', 'fallback'), status, target, updated]
  }
  if (module === 'runtime_manager') {
    const env: Column = { label: 'Business group / env', sort: 'bg', cell: (r) => `${bgLabel(r.bgName, r.bgId)} / ${r.envName ?? r.envId ?? '—'}` }
    return [name('Application'), env, summaryCol('Platform', 'platform'), summaryCol('App status', 'status'), summaryCol('Runtime', 'runtime'), summaryCol('Size', 'size'), status, target, updated]
  }
  if (module === 'network_configurations') {
    // The source objects as read from CloudHub 1.0, by name; nothing is compared, so no status.
    const bgOnly: Column = { label: 'Business group', sort: 'bg', cell: (r) => bgName(r.bgName, r.bgId) }
    const vpc = summaryCol('VPC', 'vpc')
    switch (category) {
      case 'network_isolation':
        return [name('VPC'), bgOnly, summaryCol('Region', 'region'), summaryCol('CIDR block', 'cidrBlock'), summaryCol('Environments', 'environments'), summaryCol('Shared with', 'sharedWith'), summaryCol('Firewall rules', 'firewallRules'), summaryCol('DNS servers', 'dnsServers'), summaryCol('VPNs', 'vpns'), summaryCol('Load balancers', 'loadBalancers')]
      case 'network_vpn':
        return [name('VPN'), vpc, bgOnly, summaryCol('Remote IP', 'remoteIpAddress'), summaryCol('Routing', 'routing'), summaryCol('Remote networks', 'remoteNetworks'), summaryCol('Tunnels', 'tunnelsUp')]
      case 'load_balancer_ingress':
        return [name('Load balancer'), vpc, bgOnly, summaryCol('Domain', 'domain'), summaryCol('Certificates', 'certificates'), summaryCol('Mapping rules', 'mappingRules'), summaryCol('Allowlist', 'allowlistEntries'), summaryCol('State', 'state')]
      default:
        return [name('Transit Gateway'), vpc, bgOnly, summaryCol('Status', 'status')]
    }
  }
  switch (category) {
    case 'business_groups':
      return [name(), summaryCol('Type', 'org_type'), status, target, updated]
    case 'environments':
      return [name(), bg, summaryCol('Type', 'type'), status, target, updated]
    case 'teams':
      return [name(), summaryCol('Team type', 'team_type'), status, target, updated]
    case 'users': {
      // Matched on email + identity provider (the last Users sync).
      const targetUser: Column = { label: 'Target user', col: 'col-target', cell: (r) => String(r.summary?.target_username ?? r.targetObjectName ?? '—') }
      return [
        name('Source user'),
        summaryCol('Email', 'email'),
        summaryCol('Source identity provider', 'identity_provider'),
        status,
        targetUser,
        summaryCol('Target identity provider', 'target_identity_provider'),
        updated
      ]
    }
    case 'connected_apps':
      return [name(), summaryCol('Grant types', 'grant_types'), status, target, updated]
    case 'trusted_domains':
      return [name('Domain'), summaryCol('Source', 'source'), status, updated]
    default:
      return [name(), bg, status, target, updated]
  }
}

export default function AssetTable({ waveId, module, category, filters, openKey, onOpen, onPage }: Props): JSX.Element | null {
  const [sort, setSort] = useState<AssetSort>('name')
  const [desc, setDesc] = useState(false)
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState<number>(15)
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState<string>()
  // Set when the user opens or closes the section; until then it's open only if rows match.
  const [manualOpen, setManualOpen] = useState<boolean>()

  const sectionFilters: AssetFilters = useMemo(
    () => ({ ...filters, categories: [category.key], includeOrgLevel: category.orgLevel === true }),
    [filters, category]
  )

  // Any filter change goes back to page 1.
  useEffect(() => setPage(1), [sectionFilters, pageSize])
  // and back to the default open/closed state.
  useEffect(() => setManualOpen(undefined), [sectionFilters])

  const args = { waveId, module, filters: sectionFilters, sort, desc, page, pageSize }
  const q = useCatalogQuery(`assets:${JSON.stringify(args)}`, () => window.api.queryAssets(args))

  const data = q.data
  useEffect(() => {
    if (data) onPage(category.key, data)
  }, [data, category.key, onPage])

  const rows = data?.rows ?? []
  const total = data?.total ?? 0
  const pages = Math.max(1, Math.ceil(total / pageSize))
  // Network Configurations sets up one object at a time: a radio per row, across its tables, and no
  // select-all; nothing is compared, so no status counts.
  const single = module === 'network_configurations'
  const selectable = !single
  // Transit Gateways always show, with a placeholder row when the source has none.
  const placeholder = single && category.key === 'network_transit_gateway'
  const open = manualOpen ?? (total > 0 || placeholder)
  const columns = columnsFor(module, category.key, Date.now())
  const counts = ASSET_STATUSES.map((s) => [s, data?.facets.statuses[s] ?? 0] as const).filter(([, n]) => n > 0)

  async function act(fn: () => Promise<unknown>): Promise<void> {
    setBusy(true)
    setActionError(undefined)
    try {
      await fn()
      invalidateCatalog()
    } catch (err) {
      setActionError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  function setRows(target: AssetRow[], selected: boolean): Promise<void> {
    return act(() =>
      window.api.setSelection({ waveId, module, category: category.key, sourceObjectIds: target.map((r) => r.objectId), selected })
    )
  }

  function pickOnly(r: AssetRow): Promise<void> {
    return act(() => window.api.setSelection({ waveId, module, category: category.key, sourceObjectIds: [r.objectId], selected: true, exclusive: true }))
  }

  const userCsv = module === 'access_management' && category.key === 'users'
  const notMigrated = data?.facets.statuses.not_migrated ?? 0

  async function downloadUsersNotInTarget(): Promise<void> {
    setBusy(true)
    setActionError(undefined)
    try {
      const list = await window.api.usersNotInTarget({ waveId })
      const stamp = new Date().toISOString().slice(0, 10)
      download(`users-not-in-target-wave-${waveId}-${stamp}.csv`, 'text/csv', toCsv(list, USER_CSV_COLUMNS))
    } catch (err) {
      setActionError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  function setMatching(selected: boolean): Promise<void> {
    return act(() => window.api.setSelectionMatching({ waveId, module, filters: sectionFilters, selected }))
  }

  function sortBy(key: AssetSort): void {
    if (sort === key) setDesc((d) => !d)
    else {
      setSort(key)
      setDesc(false)
    }
  }

  const sortMark = (key: AssetSort): string => (sort === key ? (desc ? ' ▼' : ' ▲') : '')
  // A row whose business group or environment isn't in the target can't be ticked, only unticked.
  const tickable = rows.filter((r) => r.selected || !r.noTarget)
  const pageAllSelected = tickable.length > 0 && tickable.every((r) => r.selected)
  const selectableTotal = total - (data?.noTarget ?? 0)

  // Exchange, API Manager, Anypoint MQ and Runtime Manager hide the sections the scope has none of.
  if (!placeholder && ((module === 'exchange' || module === 'api_manager' || module === 'anypoint_mq' || module === 'runtime_manager' || module === 'network_configurations') && data && counts.length === 0)) return null

  return (
    <details
      className="card asset-section"
      open={open}
      // Also fires when `open` changes from the filters; only a user's click differs from it.
      onToggle={(e) => {
        if (e.currentTarget.open !== open) setManualOpen(e.currentTarget.open)
      }}
    >
      <summary>
        <span className="asset-section-title">
          {category.plural} <span className="muted">({total})</span>
        </span>
        {/* Counts ignore the status filter, so they show what's hidden too. */}
        <span className="asset-section-counts">
          {!single && counts.map(([s, n]) => (
            <span key={s} className={ASSET_STATUS_PILL[s]}>
              {n} {ASSET_STATUS_LABELS[s].toLowerCase()}
            </span>
          ))}
        </span>
      </summary>

      {(q.error || actionError) && <p className="status-error">{q.error ?? actionError}</p>}

      <div className="table-scroll">
      <table className="inventory-table fixed-cols">
        <colgroup>
          <col className="col-lead" />
          {columns.map((c) => (
            <col key={c.label} className={c.col} />
          ))}
        </colgroup>
        <thead>
          <tr>
            <th scope="col" className="checkbox-col">
              {selectable && (
                <input
                  type="checkbox"
                  aria-label={`Select this page of ${category.plural.toLowerCase()}`}
                  checked={pageAllSelected}
                  disabled={busy || tickable.length === 0}
                  onChange={() => void setRows(pageAllSelected ? rows : tickable, !pageAllSelected)}
                />
              )}
            </th>
            {columns.map((c) => (
              <th key={c.label} scope="col">
                {c.sort ? (
                  <button type="button" className="link th-sort" onClick={() => sortBy(c.sort as AssetSort)}>
                    {c.label}
                    {sortMark(c.sort)}
                  </button>
                ) : (
                  c.label
                )}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className={q.loading ? 'asset-loading' : undefined}>
          {rows.length === 0 && placeholder && !q.loading ? (
            <tr>
              <td className="checkbox-col" />
              {columns.map((c) => (
                <td key={c.label}>{c.label === 'Status' ? TRANSIT_GATEWAY_NOTE : c.label === 'Transit Gateway' ? 'None found' : ''}</td>
              ))}
            </tr>
          ) : rows.length === 0 ? (
            <tr>
              <td colSpan={columns.length + 1} className="muted">
                {q.loading ? 'Loading…' : 'Nothing matches the filters.'}
              </td>
            </tr>
          ) : (
            rows.map((r) => (
              <tr
                key={rowKey(r)}
                className={`asset-row ${rowKey(r) === openKey ? 'row-current' : ''}`}
                onClick={() => onOpen(r)}
              >
                {/* The reason sits on the cell: a disabled checkbox shows no tooltip. */}
                <td className="checkbox-col" onClick={(e) => e.stopPropagation()} title={r.noTarget ?? undefined}>
                  {selectable && (
                    <input
                      type="checkbox"
                      aria-label={`Select ${r.name}`}
                      checked={r.selected}
                      disabled={busy || (!r.selected && !!r.noTarget)}
                      onChange={() => void setRows([r], !r.selected)}
                    />
                  )}
                  {single && (
                    <input
                      type="radio"
                      name={`network-pick-${waveId}`}
                      aria-label={`Set up ${r.name}`}
                      checked={r.selected}
                      disabled={busy}
                      onChange={() => void pickOnly(r)}
                    />
                  )}
                </td>
                {columns.map((c) => (
                  <td key={c.label}>{c.cell(r)}</td>
                ))}
              </tr>
            ))
          )}
        </tbody>
      </table>
      </div>

      {total > 0 && (
        <div className="asset-footer">
          <span className="row">
            <button type="button" disabled={page <= 1} onClick={() => setPage((p) => p - 1)} aria-label="Previous page">
              «
            </button>
            <span>
              Page {Math.min(page, pages)} of {pages}
            </span>
            <button type="button" disabled={page >= pages} onClick={() => setPage((p) => p + 1)} aria-label="Next page">
              »
            </button>
            <select aria-label="Rows per page" value={pageSize} onChange={(e) => setPageSize(Number(e.target.value))}>
              {ASSET_PAGE_SIZES.map((n) => (
                <option key={n} value={n}>
                  {n} / page
                </option>
              ))}
            </select>
          </span>
          {selectable && (
            <span className="row">
              <button
                type="button"
                disabled={busy || selectableTotal === 0}
                title={selectableTotal < total ? `${total - selectableTotal} can't be selected: their business group or environment isn't in the target yet` : undefined}
                onClick={() => void setMatching(true)}
              >
                Select all {selectableTotal}
              </button>
              <button type="button" disabled={busy} onClick={() => void setMatching(false)}>
                Clear all {total}
              </button>
              <HelpButton page="discover" section="selection" />
            </span>
          )}
          {userCsv && (
            <span className="row">
              <button
                type="button"
                disabled={busy || notMigrated === 0}
                title="Every user Not migrated, whatever is ticked or filtered: to create them in your identity provider"
                onClick={() => void downloadUsersNotInTarget()}
              >
                Download users not in target (CSV)
              </button>
              <CsvEncodingSelect />
              <HelpButton page="access-management" section="discover-users-csv" />
            </span>
          )}
        </div>
      )}
    </details>
  )
}
