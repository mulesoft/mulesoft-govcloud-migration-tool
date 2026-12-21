/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { Fragment, useEffect, useState, type JSX } from 'react'
import type { AssetRow, FollowUp, WorkspaceModule } from '../../../shared/workspaceTypes'
import ComparedFields from './ComparedFields'
import ResolveFollowUpDialog from './ResolveFollowUpDialog'
import RuntimeLivePanel from './RuntimeLivePanel'
import UserMatchPanel from './UserMatchPanel'
import { invalidateCatalog, useCatalogQuery } from './useCatalogQuery'
import { kindLabel, typeLabel } from './followUpView'
import { ASSET_STATUS_PILL, NETWORK_FIELD_LABELS, assetStatusText, bgLabel, bgName } from './workspaceView'
import HelpButton from '../help/HelpButton'

// "What moved, and does it match" (MIGRATION_WORKSPACE_PLAN.md §4.1): the
// compared fields (ComparedFields.tsx) and Acknowledge for a `differs` row.
// Exchange lists every version (source status vs target) and has Recheck
// (W-5a). API Manager (W-6a) syncs lists only, so it shows the match note and
// Recheck. Anypoint MQ (W-7a1) compares settings and an exchange's bindings,
// with Acknowledge and Recheck. Runtime Manager (W-7b1) matches by name only:
// the match note and Recheck, plus the live panel (RuntimeLivePanel.tsx).
// Every module lists the object's follow-ups (F12), with Resolve.

interface Props {
  waveId: number
  module: WorkspaceModule
  row: AssetRow
  categoryLabel: string
  onClose: () => void
}

const MAX_REASON = 1000

export default function DetailsDrawer({ waveId, module, row, categoryLabel, onClose }: Props): JSX.Element {
  const q = useCatalogQuery(`detail:${waveId}:${module}:${row.category}:${row.objectId}`, () =>
    window.api.getAssetDetail({ waveId, module, category: row.category, objectId: row.objectId })
  )
  const d = q.data
  const [reason, setReason] = useState('')
  const [acking, setAcking] = useState(false)
  const [ackError, setAckError] = useState<string>()
  const [rechecking, setRechecking] = useState(false)
  const [recheckError, setRecheckError] = useState<string>()
  const [resolving, setResolving] = useState<FollowUp>()
  const isExchange = module === 'exchange'
  const isApim = module === 'api_manager'
  const isRuntime = module === 'runtime_manager'

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const canAck = d?.reconcileStatus === 'differs' && d.mappingId !== null

  async function acknowledge(): Promise<void> {
    if (d?.mappingId == null) return
    setAcking(true)
    setAckError(undefined)
    try {
      await window.api.acknowledgeDifference({ mappingId: d.mappingId, reason: reason.trim() || undefined })
      setReason('')
      invalidateCatalog()
    } catch (err) {
      setAckError((err as Error).message)
    } finally {
      setAcking(false)
    }
  }
  async function recheck(): Promise<void> {
    setRechecking(true)
    setRecheckError(undefined)
    try {
      await window.api.recheckAsset({ waveId, module, category: row.category, objectId: row.objectId })
      invalidateCatalog()
    } catch (err) {
      setRecheckError((err as Error).message)
    } finally {
      setRechecking(false)
    }
  }

  const summary = Object.entries(row.summary ?? {}).filter(([, v]) => v !== null && v !== undefined && v !== '')
  // Network Configurations: the source object only (nothing is compared), with plain labels and its linked objects by name.
  const network = module === 'network_configurations'
  const fields = network
    ? Object.entries(NETWORK_FIELD_LABELS).flatMap(([k, label]) => {
        // A VPC's own row doesn't repeat its name as its VPC.
        const v = k === 'vpc' && row.category === 'network_isolation' ? null : row.summary?.[k]
        return v === null || v === undefined || v === '' ? [] : [[label, typeof v === 'boolean' ? (v ? 'Yes' : 'No') : String(v)] as const]
      })
    : []
  const links = network && Array.isArray(row.summary?.links) ? (row.summary.links as { label: string; items: string[] }[]) : []

  if (network) {
    return (
      <aside className="drawer" role="dialog" aria-label={`${row.name} details`}>
        <div className="drawer-head">
          <div>
            <h3>{row.name}</h3>
            <div className="muted">
              {categoryLabel} · {bgName(row.bgName, row.bgId)}
            </div>
          </div>
          <button type="button" onClick={onClose} aria-label="Close details">
            ✕
          </button>
        </div>
        {fields.length > 0 && (
          <dl className="drawer-ids">
            {fields.map(([label, v]) => (
              <div key={label} className="drawer-pair">
                <dt>{label}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
        )}
        {links.map((l) => (
          <Fragment key={l.label}>
            <h4>
              {l.label} <span className="muted">({l.items.length})</span>
            </h4>
            <ul className="drawer-follow-ups">
              {l.items.map((item, i) => (
                <li key={i}>{item}</li>
              ))}
            </ul>
          </Fragment>
        ))}
      </aside>
    )
  }

  return (
    <aside className="drawer" role="dialog" aria-label={`${row.name} details`}>
      <div className="drawer-head">
        <div>
          <h3>{row.name}</h3>
          <div className="muted">
            {categoryLabel} · {bgLabel(row.bgName, row.bgId)}
            {row.envName && ` / ${row.envName}`}
          </div>
        </div>
        <button type="button" onClick={onClose} aria-label="Close details">
          ✕
        </button>
      </div>

      <p className="row">
        <span className={ASSET_STATUS_PILL[row.status]}>{assetStatusText(row.status, row.reconcileStatus, row.diffCount, row.followUps)}</span>
        {(isExchange || isApim || isRuntime || module === 'anypoint_mq') && (
          <button type="button" disabled={rechecking} onClick={() => void recheck()} title="Read this again from both orgs">
            {rechecking ? 'Rechecking…' : '↻ Recheck'}
          </button>
        )}
        {(isExchange || isApim || isRuntime || module === 'anypoint_mq') && <HelpButton page="discover" section="recheck" />}
      </p>
      {recheckError && <p className="status-error">{recheckError}</p>}

      <dl className="drawer-ids">
        <dt>Source id</dt>
        <dd className="mono-cell">{row.objectId}</dd>
        <dt>Target</dt>
        <dd className="mono-cell">
          {d?.targetObjectId ? `${d.targetObjectName ?? ''} ${d.targetObjectId}`.trim() : 'No counterpart in the target yet'}
        </dd>
        <dt>Last reconciled</dt>
        <dd>
          {d?.lastReconciledAt ? new Date(d.lastReconciledAt).toLocaleString() : 'Never'}
          {d?.updatedBy && !d.acknowledgedAt && ` · ${d.updatedBy}`}
        </dd>
        {d?.acknowledgedAt && (
          <>
            <dt>Acknowledged</dt>
            <dd>{new Date(d.acknowledgedAt).toLocaleString()}</dd>
            {d.updatedBy && (
              <>
                <dt>Acknowledged by</dt>
                <dd>{d.updatedBy}</dd>
              </>
            )}
            {d.ackReason && (
              <>
                <dt>Reason</dt>
                <dd>{d.ackReason}</dd>
              </>
            )}
          </>
        )}
      </dl>

      {q.error && <p className="status-error">{q.error}</p>}
      {q.loading && !d && <p className="muted">Loading…</p>}

      {d && isApim && (
        <p className="muted">
          {d.detail ?? (d.targetObjectId ? 'Found in the target.' : '')} Policies, tiers and contracts are read when you
          build the plan.
        </p>
      )}

      {d && module === 'anypoint_mq' && !d.targetObjectId && d.detail && <p className="muted">{d.detail}</p>}

      {d && isRuntime && d.detail && <p className="muted">{d.detail}</p>}

      {module === 'access_management' && row.category === 'users' && <UserMatchPanel waveId={waveId} sourceUserId={row.objectId} />}

      {d && !isApim && !isRuntime && (
        <>
          <ComparedFields detail={d} isExchange={isExchange} />
          {(module === 'access_management' || module === 'anypoint_mq') && (
            <p className="muted">
              What Execute can change, per type
              <HelpButton page={module === 'access_management' ? 'access-management' : 'anypoint-mq'} section="discover-compared" />
            </p>
          )}

          {canAck && (
            <div className="drawer-ack">
              <h4>
                Acknowledge
                <HelpButton page="discover" section="acknowledge" />
              </h4>
              <p className="note">
                Accept these differences as expected. The row counts as migrated until a sync finds a different set of
                differing fields.
              </p>
              <textarea
                aria-label="Reason (optional)"
                placeholder="Reason (optional), e.g. target is a different subscription tier"
                rows={2}
                maxLength={MAX_REASON}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
              <button type="button" disabled={acking} onClick={() => void acknowledge()}>
                {acking ? 'Acknowledging…' : 'Acknowledge differences'}
              </button>
              {ackError && <p className="status-error">{ackError}</p>}
            </div>
          )}
        </>
      )}

      {d && d.followUps.length > 0 && (
        <>
          <h4>
            Follow-ups
            <HelpButton page="discover" section="follow-ups" />
          </h4>
          <p className="note">Open follow-ups count as differences until they&apos;re resolved.</p>
          <ul className="drawer-follow-ups">
            {d.followUps.map((f) => (
              <li key={f.id}>
                <strong>{kindLabel(f)}</strong>
                {f.discover?.link === 'parent' && <span className="muted"> · {typeLabel(module, f.category)}</span>}
                {f.waveId !== waveId && <span className="muted"> · another wave</span>}
                <div>{f.whatToDo}</div>
                {f.resolvedAt ? (
                  <div className="status-warn">
                    {f.flag} (resolved {new Date(f.resolvedAt).toLocaleString()}
                    {f.resolvedBy && ` by ${f.resolvedBy}`})
                  </div>
                ) : (
                  <button type="button" onClick={() => setResolving(f)}>
                    Resolve
                  </button>
                )}
              </li>
            ))}
          </ul>
        </>
      )}

      {summary.length > 0 && (
        <>
          <h4>Summary</h4>
          <dl className="drawer-ids">
            {summary.map(([k, v]) => (
              <div key={k} className="drawer-pair">
                <dt>{k}</dt>
                <dd>{typeof v === 'object' ? JSON.stringify(v) : String(v)}</dd>
              </div>
            ))}
          </dl>
        </>
      )}

      {isRuntime && <RuntimeLivePanel waveId={waveId} row={row} />}

      {resolving && (
        <ResolveFollowUpDialog
          followUp={resolving}
          name={resolving.discover?.link === 'parent' ? `${row.name} (${typeLabel(module, resolving.category)})` : row.name}
          categoryLabel={typeLabel(module, resolving.category)}
          kindLabel={kindLabel(resolving)}
          onClose={() => setResolving(undefined)}
          onResolved={() => {
            setResolving(undefined)
            invalidateCatalog()
          }}
        />
      )}
    </aside>
  )
}
