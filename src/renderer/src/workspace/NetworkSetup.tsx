/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { useEffect, useState, type JSX, type ReactNode } from 'react'
import type { WorkspaceModule } from '../../../shared/workspaceTypes'
import {
  NETWORK_SETUP_STEPS,
  TARGET_SPACE_REGION,
  type NetworkSetupView,
  type NetworkStepState,
  type NetworkStepStatus,
  type SetupFact
} from '../../../shared/networkSetup'
import { parseCidr, spaceCidrProblems, UNUSABLE_SPACE_CIDRS } from '../../../shared/cidr'
import StageTitle from './StageTitle'
import HelpButton from '../help/HelpButton'
import { ageText, MODULE_CATEGORIES } from './workspaceView'

// Network Configurations' Set up (NETWORK_GUIDED_SETUP_PLAN.md §3): the object picked on Discover, one step at a time.
// Each step says what the source has and what to do in the target, takes the target values, and Check reads only that
// object in the target. A step that doesn't match can be moved on from with a comment; the next one opens after
// a match or a comment. The tool writes nothing to the target.

interface Props {
  waveId: number
  module: WorkspaceModule
  title: string
  onBack: () => void
  onContinue: () => void
}

type ObjectInfo = NonNullable<NetworkSetupView['object']>

const STATUS_LABEL: Record<NetworkStepStatus, string> = { open: 'To do', done: '✓ Done', moved_on: 'Moved on' }
const STATUS_CLASS: Record<NetworkStepStatus, string> = { open: 'muted', done: 'status-ok', moved_on: 'status-warn' }
const str = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '')

export default function NetworkSetup({ waveId, module, title, onBack, onContinue }: Props): JSX.Element {
  const [view, setView] = useState<NetworkSetupView>()
  const [error, setError] = useState<string>()

  useEffect(() => {
    let live = true
    window.api
      .getNetworkSetup({ waveId })
      .then((v) => live && setView(v))
      .catch((e: Error) => live && setError(e.message))
    return () => {
      live = false
    }
  }, [waveId])

  function saved(s: NetworkStepState): void {
    setView((v) => v && { ...v, steps: [...v.steps.filter((x) => x.step !== s.step), s] })
  }

  const object = view?.object
  const steps = object ? (NETWORK_SETUP_STEPS[object.category] ?? []) : []
  const category = MODULE_CATEGORIES.network_configurations?.find((c) => c.key === object?.category)

  return (
    <div>
      <StageTitle module={module} title={title} stage="setup" />
      {error && <p className="status-error">{error}</p>}
      {!view && !error && <p className="muted">Loading…</p>}
      {view && !object && (
        <p className="muted">Pick a VPC, VPN, Transit Gateway or load balancer on Discover first, then come back here.</p>
      )}
      {object && (
        <>
          <div className="card">
            <h3>{object.name}</h3>
            <p>
              {category?.label ?? object.category} in business group <strong>{object.bgName}</strong>
              {view?.targetBg && (
                <>
                  {' '}
                  → set up in target business group <strong>{view.targetBg.name}</strong>
                </>
              )}
            </p>
            {!view?.targetBg && (
              <p className="status-warn">
                ⚠ Migrate business group <strong>{object.bgName}</strong> in Access Management first. Its steps open once
                the target has a business group with the same name.
              </p>
            )}
            <p className="muted">
              The tool creates nothing in the target. Do each step there, then <strong>Check</strong> reads it back and
              shows what differs.
            </p>
          </div>
          {!steps.length && (
            <p className="muted">
              The steps for {category?.plural ?? 'this object'} come in a later version. What it has is listed in its
              details on Discover.
            </p>
          )}
          {steps.map((def, i) => {
            // The step before that counts: placeholders don't hold up the next one.
            let prev = i - 1
            while (prev >= 0 && steps[prev].placeholder) prev--
            const before = prev >= 0 ? view?.steps.find((s) => s.step === steps[prev].key) : undefined
            const locked = !view?.targetBg || (prev >= 0 && (before?.status ?? 'open') === 'open')
            if (def.placeholder) {
              return (
                <PlaceholderStep key={`${object.key}:${def.key}`} n={i + 1} title={def.title} facts={view?.source?.[def.key] ?? []} />
              )
            }
            return (
              <SetupStep
                key={`${object.key}:${def.key}`}
                waveId={waveId}
                n={i + 1}
                title={def.title}
                stepKey={def.key}
                state={view?.steps.find((s) => s.step === def.key)}
                locked={locked}
                lockedReason={!view?.targetBg ? 'Migrate the business group first.' : `Finish step ${prev + 1} or move on from it first.`}
                object={object}
                targetBgName={view?.targetBg?.name ?? ''}
                spaceName={view?.steps.find((s) => s.step === 'private-space')?.inputs.name ?? ''}
                facts={view?.source?.[def.key] ?? []}
                onSaved={saved}
              />
            )
          })}
        </>
      )}
      <div className="actions">
        <button type="button" onClick={onBack}>
          Back
        </button>
        <button type="button" className="primary" onClick={onContinue}>
          Continue to Report
        </button>
      </div>
    </div>
  )
}

interface StepProps {
  waveId: number
  n: number
  title: string
  stepKey: string
  state?: NetworkStepState
  locked: boolean
  lockedReason: string
  object: ObjectInfo
  targetBgName: string
  // The space named in step 1; the later VPC steps are done in it.
  spaceName: string
  facts: SetupFact[]
  onSaved: (s: NetworkStepState) => void
}

function SetupStep(props: StepProps): JSX.Element {
  const { waveId, n, title, stepKey, state, locked, lockedReason, object, targetBgName, spaceName, facts, onSaved } = props
  const [inputs, setInputs] = useState<Record<string, string>>(() => state?.inputs ?? defaultInputs(stepKey, object))
  const [comment, setComment] = useState(state?.comment ?? '')
  const [busy, setBusy] = useState<'check' | 'comment'>()
  const [error, setError] = useState<string>()
  const status = state?.status ?? 'open'

  async function run(kind: 'check' | 'comment'): Promise<void> {
    setBusy(kind)
    setError(undefined)
    try {
      onSaved(
        kind === 'check'
          ? await window.api.checkNetworkStep({ waveId, step: stepKey, inputs })
          : await window.api.commentNetworkStep({ waveId, step: stepKey, inputs, comment })
      )
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(undefined)
    }
  }

  const body =
    stepKey === 'private-space'
      ? privateSpace(object, targetBgName, inputs, setInputs)
      : VPC_STEPS[stepKey]?.(spaceName || '…', facts)
  const commentChanged = comment.trim() !== (state?.comment ?? '')

  return (
    <section className={`card setup-step${locked ? ' setup-step-locked' : ''}`}>
      <h3>
        Step {n}: {title} <span className={STATUS_CLASS[status]}>{STATUS_LABEL[status]}</span>
      </h3>
      {locked ? (
        <p className="muted">{lockedReason}</p>
      ) : (
        body && (
          <>
            <h4>In the source</h4>
            {body.source}
            <h4>
              Do in the target
              <HelpButton page="network-configurations" section={body.help} />
            </h4>
            {body.todo}
            {body.fields && (
              <>
                <h4>Target values</h4>
                {body.fields}
              </>
            )}
            <p className="row">
              <button type="button" className="primary" disabled={!!busy || !body.ready} onClick={() => void run('check')}>
                {busy === 'check' ? 'Checking…' : 'Check'}
              </button>
              {state?.checkedAt && <span className="muted">Last checked {ageText(state.checkedAt, Date.now())}</span>}
            </p>
            {state?.result && <CheckResult result={state.result} />}
            <h4>Comment</h4>
            <textarea
              aria-label="Comment"
              placeholder="Why this step is fine as it is, or what's left to do, e.g. waiting for the network team"
              rows={2}
              maxLength={2000}
              value={comment}
              onChange={(e) => setComment(e.target.value)}
            />
            <p className="row">
              <button type="button" disabled={!!busy || !commentChanged} onClick={() => void run('comment')}>
                {busy === 'comment'
                  ? 'Saving…'
                  : !comment.trim()
                    ? 'Clear comment'
                    : status === 'done'
                      ? 'Save comment'
                      : 'Save comment and move on'}
              </button>
            </p>
            {error && <p className="status-error">{error}</p>}
          </>
        )
      )}
    </section>
  )
}

// Step 5, Internal DNS: a Private Space has no such option, so it only shows the VPC's DNS, greyed out.
function PlaceholderStep({ n, title, facts }: { n: number; title: string; facts: SetupFact[] }): JSX.Element {
  return (
    <section className="card setup-step setup-step-locked">
      <h3>
        Step {n}: {title} <span className="muted">Placeholder</span>
      </h3>
      <h4>In the source</h4>
      <Facts facts={facts} none="The VPC has no internal DNS." />
      <p className="muted">
        A Private Space has no Internal DNS option, so there&apos;s nothing to do or check here yet. The VPC&apos;s DNS
        is listed for reference. The next step doesn&apos;t wait for this one.
        <HelpButton page="network-configurations" section="setup-dns" />
      </p>
    </section>
  )
}

function CheckResult({ result }: { result: NonNullable<NetworkStepState['result']> }): JSX.Element {
  const cls = result.outcome === 'match' ? 'status-ok' : result.outcome === 'not_ready' ? 'status-warn' : 'status-error'
  return (
    <div className="setup-result">
      <p className={cls}>
        {result.outcome === 'match' ? '✓ ' : '⚠ '}
        {result.message}
      </p>
      {result.rows.length > 0 && result.outcome !== 'match' && (
        <table>
          <thead>
            <tr>
              <th>Field</th>
              <th>Expected</th>
              <th>In the target</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {result.rows.map((r) => (
              <tr key={r.field}>
                <td>{r.field}</td>
                <td>{r.expected}</td>
                <td>{r.actual}</td>
                <td className={r.ok ? 'status-ok' : 'status-error'}>{r.ok ? '✓' : '✗'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  )
}

function defaultInputs(stepKey: string, o: ObjectInfo): Record<string, string> {
  if (stepKey === 'private-space') return { name: o.name, cidr: str(o.summary.cidrBlock) }
  return {}
}

interface StepBody {
  source: ReactNode
  todo: ReactNode
  fields?: ReactNode
  help: string
  // The fields are complete enough to Check.
  ready: boolean
}

// VPC step 1: the VPC becomes a Private Space in the counterpart business group, in the only GovCloud region.
function privateSpace(o: ObjectInfo, targetBg: string, inputs: Record<string, string>, set: (v: Record<string, string>) => void): StepBody {
  const name = inputs.name ?? ''
  const cidr = inputs.cidr ?? ''
  const problems = cidr.trim() ? spaceCidrProblems(cidr) : []
  return {
    source: (
      <dl className="setup-facts">
        <dt>VPC</dt>
        <dd>{o.name}</dd>
        <dt>Region</dt>
        <dd>{str(o.summary.region) || '—'}</dd>
        <dt>CIDR block</dt>
        <dd>{str(o.summary.cidrBlock) || '—'}</dd>
      </dl>
    ),
    todo: (
      <>
        <ol>
          <li>
            Sign in to the target and switch to business group <strong>{targetBg}</strong>.
          </li>
          <li>
            Open <strong>Runtime Manager</strong>, select <strong>Private Spaces</strong> and create a private space named{' '}
            <strong>{name.trim() || '…'}</strong>.
          </li>
          <li>
            Set its network: region <strong>{TARGET_SPACE_REGION}</strong> (the only one) and CIDR block{' '}
            <strong>{cidr.trim() || '…'}</strong>. The network can&apos;t be changed later.
          </li>
          <li>Save, then come back and press Check. Setting up the space takes a while.</li>
        </ol>
        <p className="muted">
          This tool sets up one Private Space per VPC. MuleSoft&apos;s docs recommend separate spaces for production and
          non-production environments.
        </p>
      </>
    ),
    fields: (
      <div className="setup-fields">
        <label>
          Space name
          <input value={name} maxLength={255} onChange={(e) => set({ ...inputs, name: e.target.value })} />
        </label>
        <label>
          CIDR block
          <input value={cidr} maxLength={43} placeholder="10.0.0.0/22" onChange={(e) => set({ ...inputs, cidr: e.target.value })} />
        </label>
        <p className="muted">
          A /22 is suggested. It mustn&apos;t overlap the networks the space will connect to (over VPN or Transit Gateway)
          or {UNUSABLE_SPACE_CIDRS.join(', ')}.
        </p>
        {problems.map((p) => (
          <p key={p} className="status-warn">
            ⚠ {p}
          </p>
        ))}
      </div>
    ),
    help: 'setup-private-space',
    ready: !!name.trim() && !!parseCidr(cidr)
  }
}

// What the source has for a step, as lists; "None" when it has nothing.
function Facts({ facts, none }: { facts: SetupFact[]; none: string }): JSX.Element {
  if (!facts.length) return <p className="muted">{none}</p>
  return (
    <dl className="setup-facts">
      {facts.map((f) => (
        <div key={f.label}>
          <dt>{f.label}</dt>
          <dd>
            <ul>
              {f.items.map((x) => (
                <li key={x}>{x}</li>
              ))}
            </ul>
          </dd>
        </div>
      ))}
    </dl>
  )
}

// VPC steps 2 to 4, 6 and 7: done in the space step 1 names, nothing to type in; Check compares it with the source.
const VPC_STEPS: Record<string, (space: string, facts: SetupFact[]) => StepBody> = {
  environments: (space, facts) => ({
    source: <Facts facts={facts} none="The VPC isn't used by any environment." />,
    todo: (
      <ol>
        <li>
          In <strong>Runtime Manager</strong> → <strong>Private Spaces</strong>, open <strong>{space}</strong> and
          select <strong>Environments</strong>.
        </li>
        <li>Add each environment listed, from its business group. Pick the environment itself, or all production or all sandbox environments.</li>
        <li>Add each business group it&apos;s shared with.</li>
        <li>Save, then press Check.</li>
      </ol>
    ),
    help: 'setup-environments',
    ready: true
  }),
  tls: (space, facts) => ({
    source: <Facts facts={facts} none="No certificates on the VPC's load balancers." />,
    todo: (
      <>
        <ol>
          <li>
            In <strong>{space}</strong>, select <strong>Domains &amp; TLS</strong>.
          </li>
          <li>Add a TLS context for each certificate listed, with the same common name or a SAN that covers it.</li>
          <li>Save, then press Check.</li>
        </ol>
        <p className="muted">The tool never reads certificates or keys. Upload them from where you keep them.</p>
      </>
    ),
    help: 'setup-tls',
    ready: true
  }),
  connections: (space, facts) => ({
    source: <Facts facts={facts} none="No VPNs or Transit Gateways on this VPC." />,
    todo: (
      <>
        <ol>
          <li>
            In <strong>{space}</strong>, select <strong>Network</strong>.
          </li>
          <li>Add a VPN connection for each VPN listed, with the same name.</li>
          <li>Attach each Transit Gateway listed. This needs the AWS account that owns it.</li>
          <li>Press Check.</li>
        </ol>
        <p className="muted">Routes and tunnels are set up in each VPN&apos;s own Set up.</p>
      </>
    ),
    help: 'setup-connections',
    ready: true
  }),
  firewall: (space, facts) => ({
    source: <Facts facts={facts} none="The VPC has no firewall rules." />,
    todo: (
      <>
        <ol>
          <li>
            In <strong>{space}</strong>, select <strong>Firewall Rules</strong>.
          </li>
          <li>Add an inbound rule for each rule listed: same CIDR block, protocol and ports. Keep the default rules.</li>
          <li>Save, then press Check.</li>
        </ol>
        <p className="muted">
          A Private Space has no UDP rules: move on from those with a comment. Check a rule open to anywhere (0.0.0.0/0)
          is still wanted.
        </p>
      </>
    ),
    help: 'setup-firewall',
    ready: true
  }),
  reserved: (space, facts) => ({
    source: <Facts facts={facts} none="The VPC routes nothing through a VPN or Transit Gateway." />,
    todo: (
      <ol>
        <li>
          In <strong>{space}</strong>, select <strong>Network</strong> and go to <strong>Reserved CIDRs</strong>.
        </li>
        <li>Add each range listed, so the space never uses an address the VPN or Transit Gateway routes to.</li>
        <li>Save, then press Check.</li>
      </ol>
    ),
    help: 'setup-reserved',
    ready: true
  })
}
