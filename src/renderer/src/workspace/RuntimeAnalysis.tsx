/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import type { JSX } from 'react'
import type { StoredArtifact } from '../runtimeTypes'

// A downloaded JAR's analysis: prerequisites for the target org, connectors,
// Anypoint MQ destinations used, property placeholders. Shared by the Runtime
// Manager drawer (W-7b1b) and the legacy runtime Discover until W-7b3.

type JarAnalysis = StoredArtifact['analysis']

export default function AnalysisPanel({ analysis }: { analysis: JarAnalysis }): JSX.Element {
  const connectors = analysis.dependencies.filter((d) => d.kind === 'connector')
  const libraries = analysis.dependencies.filter((d) => d.kind === 'library')
  const order = { required: 0, review: 1, info: 2 } as const
  const prereqs = [...analysis.prerequisites].sort((a, b) => order[a.severity] - order[b.severity])

  return (
    <div className="runtime-analysis">
      <p className="muted">
        {analysis.usage.flows} flow(s) · min Mule {analysis.mule.minMuleVersion ?? 'unknown'} · {connectors.length}{' '}
        connector(s) · {libraries.length} librar{libraries.length === 1 ? 'y' : 'ies'} ·{' '}
        {analysis.propertyFiles.length} property file(s)
      </p>

      <h4>Prerequisites for the target org</h4>
      {prereqs.length === 0 ? (
        <p className="muted">No target-side prerequisites detected.</p>
      ) : (
        <table className="inventory-table">
          <thead>
            <tr>
              <th scope="col">Severity</th>
              <th scope="col">Type</th>
              <th scope="col">Item</th>
              <th scope="col">What to do</th>
            </tr>
          </thead>
          <tbody>
            {prereqs.map((p, i) => (
              <tr key={`${p.kind}-${p.name}-${i}`}>
                <td>{p.severity}</td>
                <td>{p.kind}</td>
                <td>{p.name}</td>
                <td>{p.action}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <h4>Connectors</h4>
      {connectors.length === 0 ? (
        <p className="muted">None detected.</p>
      ) : (
        <ul>
          {connectors.map((c) => (
            <li key={`${c.groupId}:${c.artifactId}:${c.version}`}>
              {c.artifactId} {c.version}
              {c.orgScoped && <span className="muted"> — private Exchange asset ({c.groupId})</span>}
            </li>
          ))}
        </ul>
      )}

      {analysis.usage.mqDestinations.length > 0 && (
        <>
          <h4>Anypoint MQ destinations used</h4>
          <p className="muted">{analysis.usage.mqDestinations.join(', ')}</p>
        </>
      )}

      {analysis.usage.placeholders.length > 0 && (
        <>
          <h4>Property placeholders</h4>
          <p className="muted">{analysis.usage.placeholders.join(', ')}</p>
        </>
      )}

      {analysis.warnings.length > 0 && (
        <>
          <h4>Warnings</h4>
          <ul>
            {analysis.warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </>
      )}
    </div>
  )
}
