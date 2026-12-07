/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { describe, expect, it } from 'vitest'
import type { TransformChange } from '../../../shared/transformTypes'
import { buildReport, renderReportMarkdown, sizeToReplicas, targetFor, transformPom } from '../configTransform'

const sized = (workers: number, workerType: string) => {
  const r = sizeToReplicas({ workers, workerType })
  if ('error' in r) throw new Error(r.error)
  return r
}

describe('sizeToReplicas', () => {
  it.each([
    ['Micro', 0.1],
    ['Small', 0.2],
    ['Medium', 1],
    ['Large', 2],
    ['xLarge', 4]
  ])('maps %s to a %s vCore replica with the same worker count, automatically', (type, vCores) => {
    const r = sized(3, type)
    expect(r).toMatchObject({ replicas: 3, replicaSize: vCores })
    expect(r.changes.map((c) => c.kind)).toEqual(['auto', 'auto'])
  })

  it('is case- and whitespace-insensitive', () => {
    expect(sized(1, '  MEDIUM ').replicaSize).toBe(1)
  })

  it.each([
    ['2xLarge', 2, 4], // 2 × 8 vCores = 16 → 4 × 4
    ['4xLarge', 1, 4] // 1 × 16 vCores = 16 → 4 × 4
  ])('spreads %s over 4 vCore replicas and flags it for review', (type, workers, replicas) => {
    const r = sized(workers, type)
    expect(r.replicaSize).toBe(4)
    expect(r.replicas).toBe(replicas)
    expect(r.changes).toHaveLength(1)
    expect(r.changes[0]).toMatchObject({ kind: 'review', field: 'workers / workerType' })
  })

  it('keeps the total vCores: workers × size is preserved when splitting', () => {
    const r = sized(3, '2xLarge')
    expect(r.replicas * r.replicaSize).toBe(3 * 8)
  })

  it('accepts a numeric worker type', () => {
    expect(sized(2, '0.5')).toMatchObject({ replicas: 2, replicaSize: 0.5 })
    expect(sized(1, '5')).toMatchObject({ replicas: 2, replicaSize: 4 })
  })

  it('rounds a vCore size CloudHub 2.0 does not offer up to the next one, for review', () => {
    const r = sized(1, '0.3')
    expect(r.replicaSize).toBe(0.5)
    expect(r.changes).toHaveLength(1)
    expect(r.changes[0]).toMatchObject({ kind: 'review', newValue: '0.5 vCores' })
  })

  it.each(['gigantic', '', '0', '-1', 'NaN'])('reports %j as an unknown worker type', (type) => {
    expect(sizeToReplicas({ workers: 1, workerType: type })).toEqual({ error: `Unknown worker type "${type}"` })
  })
})

describe('targetFor', () => {
  it('prefers the Private Space of the app VPC, as automatic', () => {
    const { target, change } = targetFor('us-east-1', { spaceName: 'space-a', targetByRegion: { 'us-east-1': 'other' } })
    expect(target).toBe('space-a')
    expect(change).toMatchObject({ kind: 'auto', oldValue: 'us-east-1', newValue: 'space-a', note: undefined })
  })

  it('falls back to the region mapping, for review', () => {
    const { target, change } = targetFor('us-east-1', { targetByRegion: { 'us-east-1': 'region-space' } })
    expect(target).toBe('region-space')
    expect(change.kind).toBe('review')
    expect(change.note).toContain('region mapping')
  })

  it('uses a placeholder and a manual step when nothing is mapped', () => {
    const { target, change } = targetFor('eu-west-1', { targetByRegion: { 'us-east-1': 'x' } })
    expect(target).toBe('<private-space-name>')
    expect(change.kind).toBe('manual')
  })

  it('handles an app with no region', () => {
    expect(targetFor(null, {}).target).toBe('<private-space-name>')
    expect(targetFor(null, { spaceName: 'space-a' }).target).toBe('space-a')
  })
})

const POM = `<project>
  <build>
    <plugins>
      <plugin>
        <groupId>org.mule.tools.maven</groupId>
        <artifactId>mule-maven-plugin</artifactId>
        <version>3.5.0</version>
        <configuration>
          <cloudHubDeployment>
            <uri>https://anypoint.mulesoft.com</uri>
            <muleVersion>4.4.0</muleVersion>
            <username>deploy-user</username>
            <password>hunter2-plaintext</password>
            <applicationName>orders-api</applicationName>
            <environment>Sandbox</environment>
            <region>us-east-1</region>
            <workers>2</workers>
            <workerType>Medium</workerType>
            <persistentQueues>true</persistentQueues>
            <properties>
              <db.password>db-secret-value</db.password>
              <api.token>tok-123456</api.token>
              <log.level>INFO</log.level>
            </properties>
          </cloudHubDeployment>
        </configuration>
      </plugin>
    </plugins>
  </build>
</project>
`

describe('transformPom', () => {
  const run = (opts = {}) => transformPom('orders-api', POM, { spaceName: 'gov-space', ...opts })

  it('replaces the CloudHub 1.0 block with a CloudHub 2.0 one and keeps the rest of the pom', () => {
    const { pom } = run()
    expect(pom).toContain('<cloudhub2Deployment>')
    expect(pom).toContain('</cloudhub2Deployment>')
    expect(pom).not.toContain('cloudHubDeployment')
    expect(pom).toContain('<artifactId>mule-maven-plugin</artifactId>')
    expect(pom.startsWith('<project>')).toBe(true)
    expect(pom.endsWith('</project>\n')).toBe(true)
  })

  it('writes the CloudHub 2.0 fields', () => {
    const { pom } = run()
    expect(pom).toContain('<uri>https://anypoint.mulesoft.com</uri>')
    expect(pom).toContain('<provider>MC</provider>')
    expect(pom).toContain('<environment>Sandbox</environment>')
    expect(pom).toContain('<target>gov-space</target>')
    expect(pom).toContain('<muleVersion>4.4.0</muleVersion>')
    expect(pom).toContain('<applicationName>orders-api</applicationName>')
    expect(pom).toContain('<replicas>2</replicas>')
    expect(pom).toContain('<vCores>1</vCores>')
  })

  it('swaps Basic Auth for a Connected App with property references, never the real password', () => {
    const { pom, changes, secrets } = run()
    expect(pom).toContain('<connectedAppClientId>${ch2.connectedApp.clientId}</connectedAppClientId>')
    expect(pom).toContain('<connectedAppClientSecret>${ch2.connectedApp.clientSecret}</connectedAppClientSecret>')
    expect(pom).toContain('<connectedAppGrantType>client_credentials</connectedAppGrantType>')
    expect(pom).not.toContain('<username>')
    expect(pom).not.toContain('<password>')
    expect(JSON.stringify({ pom, changes, secrets })).not.toContain('hunter2-plaintext')
    expect(secrets).toContainEqual({ app: 'orders-api', name: 'ch2.connectedApp.clientSecret', where: expect.any(String) })
  })

  it('uses the supplied Connected App client id and property names', () => {
    const { pom, changes } = run({ connectedAppClientId: 'abc123client', clientSecretProperty: 'my.secret' })
    expect(pom).toContain('<connectedAppClientId>abc123client</connectedAppClientId>')
    expect(pom).toContain('<connectedAppClientSecret>${my.secret}</connectedAppClientSecret>')
    // the username change becomes automatic once the id is known, and the id is masked in the report
    const usernameChange = changes.find((c) => c.field === 'username')
    expect(usernameChange?.kind).toBe('auto')
    expect(usernameChange?.newValue).toBe('connectedAppClientId = ab***')
  })

  it('masks the old username in the report', () => {
    const c = run().changes.find((c) => c.field === 'username')
    expect(c?.oldValue).toBe('de***')
  })

  it('replaces secret-looking properties with references and reports only their names', () => {
    const { pom, changes, secrets } = run()
    expect(pom).toContain('<db.password>${db.password}</db.password>')
    expect(pom).toContain('<api.token>${api.token}</api.token>')
    expect(pom).toContain('<log.level>INFO</log.level>')
    expect(pom).not.toContain('db-secret-value')
    expect(pom).not.toContain('tok-123456')
    expect(JSON.stringify(changes)).not.toContain('db-secret-value')
    expect(secrets.map((s) => s.name)).toEqual(expect.arrayContaining(['db.password', 'api.token']))
    expect(secrets.map((s) => s.name)).not.toContain('log.level')
    const props = changes.find((c) => c.field === 'properties')
    expect(props).toMatchObject({ oldValue: '3 properties', newValue: '3 (carried over)', kind: 'auto' })
    expect(props?.note).toContain('db.password, api.token, log.level')
  })

  it('flags CloudHub 1.0 settings that have no CloudHub 2.0 equivalent as manual', () => {
    const { changes } = run()
    const gone = changes.filter((c) => c.rule === 'Setting removed')
    expect(gone.map((c) => c.field)).toEqual(['persistentQueues'])
    expect(gone[0].kind).toBe('manual')
  })

  it('does not report the region as a removed setting', () => {
    expect(run().changes.filter((c) => c.rule === 'Setting removed').map((c) => c.field)).not.toContain('region')
  })

  it('asks for review when the mule-maven-plugin is older than 3.7', () => {
    const c = run().changes.find((c) => c.field === 'version')
    expect(c).toMatchObject({ kind: 'review', oldValue: '3.5.0', location: 'pom.xml › mule-maven-plugin' })
  })

  it.each(['3.7.0', '3.8.2', '4.0.0'])('does not flag mule-maven-plugin %s', (version) => {
    const pom = POM.replace('<version>3.5.0</version>', `<version>${version}</version>`)
    expect(transformPom('a', pom, { spaceName: 's' }).changes.find((c) => c.field === 'version')).toBeUndefined()
  })

  it('adds the public URL as ingress settings, with https added when missing', () => {
    const { pom, changes } = run({ publicUrl: 'orders.example.gov' })
    expect(pom).toContain('<publicUrl>https://orders.example.gov</publicUrl>')
    expect(pom).toContain('<forwardSslSession>true</forwardSslSession>')
    expect(pom).toContain('<lastMileSecurity>true</lastMileSecurity>')
    expect(changes.find((c) => c.field === 'DLB mapping')?.kind).toBe('review')
  })

  it('keeps an explicit http(s) scheme on the public URL', () => {
    expect(run({ publicUrl: 'https://orders.example.gov' }).pom).toContain('<publicUrl>https://orders.example.gov</publicUrl>')
  })

  it('takes the public URL from the <domain> tag when no option is given', () => {
    const pom = POM.replace('<region>', '<domain>my-orders</domain>\n            <region>')
    const out = transformPom('a', pom, { spaceName: 's' })
    expect(out.pom).toContain('<publicUrl>https://my-orders</publicUrl>')
    expect(out.changes.some((c) => c.field === 'domain')).toBe(true)
  })

  it('writes no ingress block when there is no public URL', () => {
    expect(run().pom).not.toContain('<deploymentSettings>')
  })

  it('uses a placeholder target and a manual change when no space is known', () => {
    const { pom, changes } = transformPom('a', POM)
    expect(pom).toContain('<target><private-space-name></target>')
    expect(changes.find((c) => c.field === 'region')?.kind).toBe('manual')
  })

  it('splits a large worker type over several 4 vCore replicas', () => {
    const pom = POM.replace('<workerType>Medium</workerType>', '<workerType>2xlarge</workerType>')
    const out = transformPom('a', pom, { spaceName: 's' })
    expect(out.pom).toContain('<replicas>4</replicas>')
    expect(out.pom).toContain('<vCores>4</vCores>')
  })

  it('records a manual change for an unknown worker type and writes no sizing', () => {
    const pom = POM.replace('<workerType>Medium</workerType>', '<workerType>Huge</workerType>')
    const out = transformPom('a', pom, { spaceName: 's' })
    expect(out.pom).not.toContain('<replicas>')
    expect(out.changes.find((c) => c.field === 'workers / workerType')).toMatchObject({ kind: 'manual', note: 'Unknown worker type "Huge"' })
  })

  it('defaults to 1 worker of type Micro when they are not given', () => {
    const pom = POM.replace('<workers>2</workers>', '').replace('<workerType>Medium</workerType>', '')
    const out = transformPom('a', pom, { spaceName: 's' })
    expect(out.pom).toContain('<replicas>1</replicas>')
    expect(out.pom).toContain('<vCores>0.1</vCores>')
  })

  it('treats an invalid worker count as 1', () => {
    const pom = POM.replace('<workers>2</workers>', '<workers>lots</workers>')
    expect(transformPom('a', pom, { spaceName: 's' }).pom).toContain('<replicas>1</replicas>')
  })

  it('keeps the server and authToken elements but asks for review', () => {
    const pom = POM.replace('<applicationName>', '<server>my-server</server>\n<authToken>abcd</authToken>\n<applicationName>')
    const { pom: out, changes } = transformPom('a', pom, { spaceName: 's' })
    expect(out).toContain('<server>my-server</server>')
    expect(out).toContain('<authToken>abcd</authToken>')
    expect(changes.find((c) => c.field === 'server')?.kind).toBe('review')
    // the token itself is not echoed into the report
    expect(changes.find((c) => c.field === 'authToken')?.oldValue).toBe('[redacted]')
  })

  it('omits the Connected App fields when the pom had no credentials', () => {
    const pom = POM.replace(/<username>.*<\/username>\s*/, '').replace(/<password>.*<\/password>\s*/, '')
    const { pom: out, secrets } = transformPom('a', pom, { spaceName: 's' })
    expect(out).not.toContain('connectedApp')
    expect(secrets.map((s) => s.name)).not.toContain('ch2.connectedApp.clientSecret')
  })

  it('returns the pom unchanged with a manual change when there is no CloudHub 1.0 block', () => {
    const plain = '<project><artifactId>x</artifactId></project>'
    const out = transformPom('app-x', plain)
    expect(out.pom).toBe(plain)
    expect(out.secrets).toEqual([])
    expect(out.changes).toEqual([
      expect.objectContaining({ app: 'app-x', field: 'cloudHubDeployment', kind: 'manual', oldValue: null, newValue: null })
    ])
  })

  it('tags every change with the app name', () => {
    expect(run().changes.every((c) => c.app === 'orders-api')).toBe(true)
  })

  it('is idempotent: the output has no CloudHub 1.0 block, so a second pass changes nothing', () => {
    const once = run()
    const twice = transformPom('orders-api', once.pom, { spaceName: 'gov-space' })
    expect(twice.pom).toBe(once.pom)
    expect(twice.changes.map((c) => c.kind)).toEqual(['manual'])
  })
})

describe('buildReport / renderReportMarkdown', () => {
  const change = (over: Partial<TransformChange>): TransformChange => ({
    app: 'a',
    location: 'pom.xml',
    field: 'f',
    oldValue: 'old',
    newValue: 'new',
    rule: 'r',
    kind: 'auto',
    ...over
  })

  it('combines the parts and stamps the time', () => {
    const report = buildReport(
      [
        { changes: [change({ field: '1' })], secrets: [{ app: 'a', name: 's1', where: 'w' }] },
        { changes: [change({ field: '2' }), change({ field: '3' })], secrets: [] }
      ],
      new Date('2026-12-07T10:00:00.000Z')
    )
    expect(report.generatedAt).toBe('2026-12-07T10:00:00.000Z')
    expect(report.changes.map((c) => c.field)).toEqual(['1', '2', '3'])
    expect(report.secrets).toHaveLength(1)
  })

  it('handles no parts at all', () => {
    expect(buildReport([], new Date(0))).toEqual({ generatedAt: '1970-01-01T00:00:00.000Z', changes: [], secrets: [] })
  })

  it('renders counts per kind, escapes pipes and newlines, and shows null as a dash', () => {
    const md = renderReportMarkdown({
      generatedAt: 'T',
      changes: [
        change({ kind: 'auto' }),
        change({ kind: 'review', note: 'a | b\nc', oldValue: null }),
        change({ kind: 'manual', newValue: null })
      ],
      secrets: [{ app: 'a', name: 'db.password', where: 'Secrets Manager' }]
    })
    expect(md).toContain('Generated T · 3 change(s): 1 automatic, 1 to review, 1 manual')
    expect(md).toContain('a \\| b c')
    expect(md).toContain('| a | pom.xml | f | — | new | r | Review | a \\| b c |')
    expect(md).toContain('| a | pom.xml | f | old | — | r | Manual | — |')
    expect(md).toContain('| a | db.password | Secrets Manager |')
    expect(md).not.toContain('_None._')
  })

  it('says so when there are no secrets', () => {
    expect(renderReportMarkdown({ generatedAt: 'T', changes: [], secrets: [] })).toContain('_None._')
  })
})
