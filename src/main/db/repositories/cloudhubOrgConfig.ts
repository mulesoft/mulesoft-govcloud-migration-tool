/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { execute } from '../db'
import { jsonParam } from './jsonParam'

export interface CloudhubOrgConfigRow {
  orgId: string
  cloudhubOrgId?: string | null
  defaultRegion?: string | null
  globalDeploymentEnabled?: boolean | null
  maxProductionWorkers?: number | null
  maxSandboxWorkers?: number | null
  maxStandardConnectors?: number | null
  maxPremiumConnectors?: number | null
  maxStaticIps?: number | null
  maxDeploymentGroups?: number | null
  apiFabric?: boolean | null
  secureDataGateway?: boolean | null
  directVpn?: boolean | null
  downloadApplicationsEnabled?: boolean | null
  persistentQueuesEncryptionEnabled?: boolean | null
  osV1Disabled?: boolean | null
  deploymentGroupEnabled?: boolean | null
  loggingCustomLog4jEnabled?: boolean | null
  multitenancyEnabled?: boolean | null
  workerTypes?: unknown
  usage?: unknown
  capturedAt: Date | string
}

const SQL = `INSERT INTO cloudhub_org_config (
  org_id, cloudhub_org_id, default_region, global_deployment_enabled,
  max_production_workers, max_sandbox_workers, max_standard_connectors,
  max_premium_connectors, max_static_ips, max_deployment_groups, api_fabric,
  secure_data_gateway, direct_vpn, download_applications_enabled,
  persistent_queues_encryption_enabled, os_v1_disabled, deployment_group_enabled,
  logging_custom_log4j_enabled, multitenancy_enabled, worker_types, "usage", captured_at
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT (org_id) DO UPDATE SET
  cloudhub_org_id = excluded.cloudhub_org_id,
  default_region = excluded.default_region,
  global_deployment_enabled = excluded.global_deployment_enabled,
  max_production_workers = excluded.max_production_workers,
  max_sandbox_workers = excluded.max_sandbox_workers,
  max_standard_connectors = excluded.max_standard_connectors,
  max_premium_connectors = excluded.max_premium_connectors,
  max_static_ips = excluded.max_static_ips,
  max_deployment_groups = excluded.max_deployment_groups,
  api_fabric = excluded.api_fabric,
  secure_data_gateway = excluded.secure_data_gateway,
  direct_vpn = excluded.direct_vpn,
  download_applications_enabled = excluded.download_applications_enabled,
  persistent_queues_encryption_enabled = excluded.persistent_queues_encryption_enabled,
  os_v1_disabled = excluded.os_v1_disabled,
  deployment_group_enabled = excluded.deployment_group_enabled,
  logging_custom_log4j_enabled = excluded.logging_custom_log4j_enabled,
  multitenancy_enabled = excluded.multitenancy_enabled,
  worker_types = excluded.worker_types,
  "usage" = excluded."usage",
  captured_at = excluded.captured_at`

export async function upsertCloudhubOrgConfig(row: CloudhubOrgConfigRow): Promise<void> {
  await execute(SQL, [
    row.orgId,
    row.cloudhubOrgId ?? null,
    row.defaultRegion ?? null,
    row.globalDeploymentEnabled ?? null,
    row.maxProductionWorkers ?? null,
    row.maxSandboxWorkers ?? null,
    row.maxStandardConnectors ?? null,
    row.maxPremiumConnectors ?? null,
    row.maxStaticIps ?? null,
    row.maxDeploymentGroups ?? null,
    row.apiFabric ?? null,
    row.secureDataGateway ?? null,
    row.directVpn ?? null,
    row.downloadApplicationsEnabled ?? null,
    row.persistentQueuesEncryptionEnabled ?? null,
    row.osV1Disabled ?? null,
    row.deploymentGroupEnabled ?? null,
    row.loggingCustomLog4jEnabled ?? null,
    row.multitenancyEnabled ?? null,
    jsonParam(row.workerTypes),
    jsonParam(row.usage),
    row.capturedAt
  ])
}
