/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { app, BrowserWindow, dialog } from 'electron'
import { createHash } from 'node:crypto'
import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { downloadRuntimeApp, type RuntimePlatform } from '../anypoint/runtimeApps'
import {
  createDeployment,
  deploymentExists,
  publishToTargetExchange,
  waitForExchangeAsset,
  validateDeployArgs,
  type DeployArgs,
  type DeployResult
} from '../anypoint/runtimeDeploy'
import { analyzeMuleJar, type JarAnalysis } from './analyzeJar'
import {
  deleteAllRuntimeAppArtifacts,
  deleteRuntimeAppArtifactsBySha,
  listRuntimeAppArtifacts,
  upsertRuntimeAppArtifact
} from '../db/repositories/runtimeAppArtifacts'
import { requireSession, TooLargeError } from '../anypoint/httpClient'
import { logError, logInfo } from '../logging/logger'

export interface FetchAndAnalyzeArgs {
  orgId: string
  envId: string
  appId: string
  platform: RuntimePlatform
}

export interface StoredArtifact {
  id?: number
  appId: string
  platform: string
  appName?: string
  artifactFilename?: string
  runtimeVersion?: string
  sha256: string
  sizeBytes: number
  downloadedAt: string
  analysis: JarAnalysis
  persisted: boolean
}

function artifactDir(): string {
  return path.join(app.getPath('userData'), 'runtime-artifacts')
}

function assertArgs(args: FetchAndAnalyzeArgs): void {
  if (args.platform !== 'cloudhub1' && args.platform !== 'cloudhub2' && args.platform !== 'hybrid') throw new Error(`Unsupported platform "${args.platform}"`)
  for (const key of ['orgId', 'envId', 'appId'] as const) {
    if (typeof args[key] !== 'string' || !args[key].trim()) throw new Error(`${key} is required`)
  }
}

export async function fetchAndAnalyze(args: FetchAndAnalyzeArgs): Promise<StoredArtifact> {
  assertArgs(args)
  logInfo(`Downloading ${args.platform} app ${args.appId}`, 'source')
  let artifact: Awaited<ReturnType<typeof downloadRuntimeApp>>
  try {
    artifact = await downloadRuntimeApp({ label: 'source', ...args })
  } catch (err) {
    // F92: the limit stays; the message says what to do instead.
    if (!(err instanceof TooLargeError)) throw err
    throw new Error(
      `${args.appId}: the app's JAR is ${err.size}. Deploy this app to the target by hand ` +
        '(download its JAR from the source, publish it to the target Exchange and deploy it), then resolve its follow-up on the Report tab'
    )
  }

  const sha256 = createHash('sha256').update(artifact.bytes).digest('hex')
  const analysis = analyzeMuleJar(artifact.bytes, requireSession('source').orgId)

  // Named by content hash, never by the remote filename, so a hostile or
  // odd app name can't influence the on-disk path.
  const dir = artifactDir()
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const storagePath = path.join(dir, `${sha256}.jar`)
  await writeFile(storagePath, artifact.bytes, { mode: 0o600 })
  logInfo(
    `Stored ${artifact.filename} (${artifact.bytes.length} bytes, sha256 ${sha256.slice(0, 12)}…) — ${analysis.dependencies.length} dependencies, ${analysis.prerequisites.length} prerequisites`,
    'source'
  )

  const base: StoredArtifact = {
    appId: args.appId,
    platform: args.platform,
    appName: artifact.appName,
    artifactFilename: artifact.filename,
    runtimeVersion: artifact.runtimeVersion,
    sha256,
    sizeBytes: artifact.bytes.length,
    downloadedAt: new Date().toISOString(),
    analysis,
    persisted: false
  }

  // The JAR is already on disk, so a DB failure must not lose the download/analysis.
  try {
    await upsertRuntimeAppArtifact({
      sourceOrgId: args.orgId,
      envId: args.envId,
      platform: args.platform,
      appId: args.appId,
      appName: artifact.appName,
      artifactFilename: artifact.filename,
      runtimeVersion: artifact.runtimeVersion,
      sha256,
      sizeBytes: artifact.bytes.length,
      storagePath,
      analysis
    })
    base.persisted = true
  } catch (err) {
    logError(`Artifact saved to disk but not recorded in the database: ${(err as Error).message}`, 'source')
  }
  return base
}

export async function listStoredArtifacts(orgId: string, envId: string): Promise<StoredArtifact[]> {
  const rows = await listRuntimeAppArtifacts(orgId, envId)
  return rows.map((r) => ({
    id: r.id,
    appId: r.appId,
    platform: r.platform,
    appName: r.appName ?? undefined,
    artifactFilename: r.artifactFilename ?? undefined,
    runtimeVersion: r.runtimeVersion ?? undefined,
    sha256: r.sha256,
    sizeBytes: r.sizeBytes,
    downloadedAt: r.downloadedAt,
    analysis: r.analysis as JarAnalysis,
    persisted: true
  }))
}

// Copies a stored JAR to a user-chosen location. The renderer supplies only a
// SHA-256, which is validated and mapped to our own hash-named file — it can
// never name an arbitrary path to read.
export async function exportArtifact(sha256: string, suggestedName?: string): Promise<{ saved: boolean; path?: string }> {
  if (!/^[0-9a-f]{64}$/.test(sha256)) throw new Error('Invalid artifact hash')
  const win = BrowserWindow.getFocusedWindow() ?? undefined
  const defaultName = path.basename(suggestedName || `${sha256.slice(0, 12)}.jar`)
  const options = { defaultPath: defaultName, filters: [{ name: 'Mule application', extensions: ['jar'] }] }
  const result = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options)
  if (result.canceled || !result.filePath) return { saved: false }
  await copyFile(path.join(artifactDir(), `${sha256}.jar`), result.filePath)
  logInfo(`Exported ${defaultName} to ${result.filePath}`, 'source')
  return { saved: true, path: result.filePath }
}

async function readStoredJar(sha256: string): Promise<Buffer> {
  if (!/^[0-9a-f]{64}$/.test(sha256)) throw new Error('Invalid artifact hash')
  return readFile(path.join(artifactDir(), `${sha256}.jar`))
}

export interface DeployRuntimeAppArgs {
  source: FetchAndAnalyzeArgs
  sha256?: string
  deploy: DeployArgs
}

// JARs live only for the duration of a run: each one is deleted (file and DB
// row) as soon as its deployment attempt finishes, and everything left over
// is purged at startup and on restart.
export async function discardArtifact(sha256: string): Promise<void> {
  if (!/^[0-9a-f]{64}$/.test(sha256)) return
  await rm(path.join(artifactDir(), `${sha256}.jar`), { force: true })
  await deleteRuntimeAppArtifactsBySha(sha256).catch(() => undefined)
}

export async function purgeAllArtifacts(): Promise<void> {
  await rm(artifactDir(), { recursive: true, force: true })
  await deleteAllRuntimeAppArtifacts().catch(() => undefined)
}

// One app, end to end: skip if the target already has it, otherwise make sure
// the JAR is on disk (re-downloading if it was discarded), publish to the
// target Exchange, create the deployment, and finally discard the JAR.
export async function deployRuntimeApp(args: DeployRuntimeAppArgs): Promise<DeployResult> {
  validateDeployArgs(args.deploy)
  requireSession('target')
  let sha256 = args.sha256 && /^[0-9a-f]{64}$/.test(args.sha256) ? args.sha256 : undefined
  try {
    if (await deploymentExists(args.deploy.targetOrgId, args.deploy.targetEnvId, args.deploy.appName)) {
      logInfo(`${args.deploy.appName} already exists in the target environment — skipped`, 'target')
      return { skipped: true }
    }
    let jar: Buffer | undefined
    if (sha256) jar = await readStoredJar(sha256).catch(() => undefined)
    if (!jar) {
      sha256 = (await fetchAndAnalyze(args.source)).sha256
      jar = await readStoredJar(sha256)
    }
    logInfo(`Deploying ${args.deploy.appName} to target (${args.deploy.kind}, target ${args.deploy.targetId})`, 'target')
    const exchange = await publishToTargetExchange(args.deploy.targetOrgId, args.deploy.appName, args.deploy.version, jar)
    jar = undefined // published: not held through the Exchange wait and the deploy
    await waitForExchangeAsset(exchange)
    const created = await createDeployment(args.deploy, exchange)
    logInfo(`Deployment ${created.deploymentId ?? '(no id returned)'} created for ${args.deploy.appName}`, 'target')
    return { ...created, exchange }
  } finally {
    if (sha256) await discardArtifact(sha256)
  }
}
