/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { execute, query, type Row } from '../db'
import { jsonParam, parseJson } from './jsonParam'

export interface RuntimeAppArtifactRow {
  id: number
  sourceOrgId: string
  envId: string
  platform: string
  appId: string
  appName?: string | null
  artifactFilename?: string | null
  runtimeVersion?: string | null
  sha256: string
  sizeBytes: number
  storagePath: string
  analysis: unknown
  downloadedAt: string
}

export interface UpsertRuntimeAppArtifact {
  sourceOrgId: string
  envId: string
  platform: string
  appId: string
  appName?: string
  artifactFilename?: string
  runtimeVersion?: string
  sha256: string
  sizeBytes: number
  storagePath: string
  analysis: unknown
}

export async function upsertRuntimeAppArtifact(row: UpsertRuntimeAppArtifact): Promise<void> {
  // One row per app (uq_runtime_app); id is never supplied, so that is the only key that can conflict.
  await execute(
    `INSERT INTO runtime_app_artifacts
       (source_org_id, env_id, platform, app_id, app_name, artifact_filename, runtime_version,
        sha256, size_bytes, storage_path, analysis, downloaded_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (source_org_id, env_id, platform, app_id) DO UPDATE SET
       app_name = excluded.app_name, artifact_filename = excluded.artifact_filename,
       runtime_version = excluded.runtime_version, sha256 = excluded.sha256,
       size_bytes = excluded.size_bytes, storage_path = excluded.storage_path,
       analysis = excluded.analysis, downloaded_at = excluded.downloaded_at`,
    [
      row.sourceOrgId,
      row.envId,
      row.platform,
      row.appId,
      row.appName ?? null,
      row.artifactFilename ?? null,
      row.runtimeVersion ?? null,
      row.sha256,
      row.sizeBytes,
      row.storagePath,
      jsonParam(row.analysis),
      new Date()
    ]
  )
}

export async function listRuntimeAppArtifacts(sourceOrgId: string, envId: string): Promise<RuntimeAppArtifactRow[]> {
  const [rows] = await query<Row[]>(
    `SELECT id, source_org_id, env_id, platform, app_id, app_name, artifact_filename, runtime_version,
            sha256, size_bytes, storage_path, analysis, downloaded_at
       FROM runtime_app_artifacts WHERE source_org_id = ? AND env_id = ?`,
    [sourceOrgId, envId]
  )
  return rows.map((r) => ({
    id: Number(r.id),
    sourceOrgId: String(r.source_org_id),
    envId: String(r.env_id),
    platform: String(r.platform),
    appId: String(r.app_id),
    appName: r.app_name as string | null,
    artifactFilename: r.artifact_filename as string | null,
    runtimeVersion: r.runtime_version as string | null,
    sha256: String(r.sha256),
    sizeBytes: Number(r.size_bytes),
    storagePath: String(r.storage_path),
    analysis: parseJson(r.analysis),
    downloadedAt: new Date(String(r.downloaded_at)).toISOString()
  }))
}

export async function getRuntimeAppArtifact(id: number): Promise<RuntimeAppArtifactRow | undefined> {
  const [rows] = await query<Row[]>(
    'SELECT source_org_id, env_id FROM runtime_app_artifacts WHERE id = ?',
    [id]
  )
  if (rows.length === 0) return undefined
  const all = await listRuntimeAppArtifacts(String(rows[0].source_org_id), String(rows[0].env_id))
  return all.find((a) => a.id === id)
}

export async function deleteRuntimeAppArtifactsBySha(sha256: string): Promise<void> {
  await execute('DELETE FROM runtime_app_artifacts WHERE sha256 = ?', [sha256])
}

export async function deleteAllRuntimeAppArtifacts(): Promise<void> {
  await execute('DELETE FROM runtime_app_artifacts')
}
