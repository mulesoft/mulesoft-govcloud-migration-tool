/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { useEffect, type ReactNode, type JSX } from 'react'
import type { PlanItem } from '../../../shared/workspaceTypes'
import HelpButton from '../help/HelpButton'

// A plan step's details, opened from its row on the Plan stage: why, the
// steps it runs after, what blocks it, and its parameters.

interface Props {
  item: PlanItem
  categoryLabel: string
  actionLabel: string
  actionPill: string
  bySeq: Map<number, PlanItem>
  onOpen: (seq: number) => void
  onClose: () => void
  // A module's own panel below the details (Runtime Manager: the app's options).
  children?: ReactNode
}

const PARAM_LABELS: Record<string, string> = {
  where: 'Where',
  targetOrgName: 'Target business group',
  object: 'Object',
  reason: 'Follow-up',
  detail: 'Detail',
  todo: 'What to do',
  groupId: 'Group id',
  assetId: 'Asset id',
  version: 'Version',
  origin: 'Origin',
  targetObjectId: 'Target id',
  targetRegionId: 'Target region',
  changes: 'Changes',
  rule: 'Routing rules',
  platform: 'Source platform',
  sourceStatus: 'Source status',
  targetName: 'Target name',
  deployTarget: 'Deploy to',
  kind: 'Target kind',
  runtimeVersion: 'Runtime version',
  sourceRuntimeVersion: 'Source runtime',
  replicas: 'Replicas',
  vCores: 'vCores',
  cpuReserved: 'CPU reserved',
  cpuLimit: 'CPU limit',
  memoryReserved: 'Memory reserved',
  propertyCount: 'Properties copied',
  propertyOverrides: 'Property overrides',
  protectedKeys: 'Protected values',
  apiIdOverrides: 'API ids set',
  analyzed: 'JAR analyzed',
  notes: 'Notes'
}

// Shown as their own sections, or internal ids.
const HIDDEN = new Set(['dependsOnSeqs', 'sourceBgId', 'targetBgId', 'targetEnvId', 'targetId'])

export default function PlanStepDrawer({ item, categoryLabel, actionLabel, actionPill, bySeq, onOpen, onClose, children }: Props): JSX.Element {
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const seqs = Array.isArray(item.params.dependsOnSeqs)
    ? item.params.dependsOnSeqs.filter((n): n is number => typeof n === 'number')
    : item.parentSeq !== null
      ? [item.parentSeq]
      : []
  const after = seqs.map((s) => bySeq.get(s)).filter((i): i is PlanItem => !!i)
  const params = Object.entries(item.params).filter(([k, v]) => !HIDDEN.has(k) && v !== null && v !== undefined && v !== '')

  return (
    <aside className="drawer" role="dialog" aria-label={`Step ${item.seq} details`}>
      <div className="drawer-head">
        <div>
          <h3>
            #{item.seq} {item.name ?? item.sourceObjectId}
          </h3>
          <div className="muted">{categoryLabel}</div>
        </div>
        <button type="button" onClick={onClose} aria-label="Close details">
          ✕
        </button>
      </div>

      <p className="row">
        <span className={actionPill}>{actionLabel}</span>
        {item.reason && <span>{item.reason}</span>}
      </p>

      <h4>
        Runs after
        <HelpButton page="plan" section="step-drawer" />
      </h4>
      {after.length === 0 ? (
        <p className="muted">Nothing: this step doesn&apos;t wait for another.</p>
      ) : (
        <ul>
          {after.map((a) => (
            <li key={a.seq}>
              <button type="button" className="link" onClick={() => onOpen(a.seq)}>
                #{a.seq} {a.name ?? a.sourceObjectId}
              </button>
            </li>
          ))}
        </ul>
      )}

      {item.blockers.length > 0 && (
        <>
          <h4>Blocked by</h4>
          <ul>
            {item.blockers.map((b) => (
              <li key={`${b.category}:${b.objectId}`}>
                {b.name ?? b.objectId}: {b.reason}
              </li>
            ))}
          </ul>
        </>
      )}

      <h4>Details</h4>
      <dl className="drawer-ids">
        {params.map(([k, v]) => (
          <div key={k} className="drawer-pair">
            <dt>{PARAM_LABELS[k] ?? k}</dt>
            <dd>{Array.isArray(v) ? v.join(', ') : typeof v === 'object' ? JSON.stringify(v) : typeof v === 'boolean' ? (v ? 'yes' : 'no') : String(v)}</dd>
          </div>
        ))}
        <div className="drawer-pair">
          <dt>Step key</dt>
          <dd className="mono-cell">{item.sourceObjectId}</dd>
        </div>
      </dl>
      {children}
    </aside>
  )
}
