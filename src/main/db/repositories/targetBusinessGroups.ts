/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { execute } from '../db'
import { jsonParam } from './jsonParam'

// Target-org mirror of businessGroups.ts — same column set, composite-keyed
// by (target_org_id, id) since every target snapshot is scoped to the
// source<->target org pairing it was reconciled under.
export interface TargetBusinessGroupRow {
  targetOrgId: string
  id: string
  businessGroupUuid?: string | null
  kqBusinessGroupUuid?: string | null
  dataSourceObject?: string | null
  dataSource?: string | null
  name?: string | null
  domain?: string | null
  orgType?: string | null
  ownerId?: string | null
  gdotId?: string | null
  clientId?: string | null
  idproviderId?: string | null
  idpEnabled?: boolean | null
  isFederated?: boolean | null
  isMaster?: boolean | null
  isRoot?: boolean | null
  isAutomaticAdminPromotionExempt?: boolean | null
  mfaRequired?: string | null
  defaultAccessManagementUi?: string | null
  createEnvironments?: boolean | null
  createSubOrgs?: boolean | null
  environmentIds?: unknown
  parentOrganizationIds?: unknown
  subOrganizationIds?: unknown
  tenantOrganizationIds?: unknown
  anypointSecurityEdgePoliciesEnabled?: boolean | null
  anypointSecurityTokenizationEnabled?: boolean | null
  apiGovernanceDomainDomain?: string | null
  apiGovernanceApisPerMonth?: number | null
  apiGovernanceEnabled?: boolean | null
  apiManagerAmt?: number | null
  apiManagerGovernanceEnabled?: boolean | null
  apiManagerSandboxAmt?: number | null
  apiMonitoringSchedules?: unknown
  apiQueryC360Enabled?: boolean | null
  apiQueryEnabled?: boolean | null
  apiQueryProductSku?: string | null
  apiQueryProduction?: boolean | null
  apiQuerySandbox?: boolean | null
  appViz?: boolean | null
  cloudhub1Enabled?: boolean | null
  cloudhubType?: string | null
  designCenterApi?: boolean | null
  designCenterMozart?: boolean | null
  flowDesignerAutomapping?: boolean | null
  globalDeployment?: boolean | null
  highAvailabilityClustering?: boolean | null
  hybridAutoDiscoverProperties?: boolean | null
  hybridInsight?: boolean | null
  hybridEnabled?: boolean | null
  kpiDashboardEnabled?: boolean | null
  loadBalancerAssigned?: number | null
  loadBalancerReassigned?: number | null
  managedGatewayLargeAssigned?: number | null
  managedGatewayLargeReassigned?: number | null
  managedGatewaySmallAssigned?: number | null
  managedGatewaySmallReassigned?: number | null
  messagingAssigned?: number | null
  monitoringCenterProductSku?: string | null
  mqAdvancedFeaturesEnabled?: boolean | null
  mqMessagesAddOn?: number | null
  mqMessagesBase?: number | null
  mqRequestsAddOn?: number | null
  mqRequestsBase?: number | null
  networkConnectionsAssigned?: number | null
  networkConnectionsReassigned?: number | null
  objectStoreKeysAddOn?: number | null
  objectStoreKeysBase?: number | null
  objectStoreRequestUnitsAddOn?: number | null
  objectStoreRequestUnitsBase?: number | null
  partnersProductionAssigned?: number | null
  partnersSandboxAssigned?: number | null
  pcf?: boolean | null
  rpaActive?: boolean | null
  rpaComposerVersion?: string | null
  rpaEnabled?: boolean | null
  runtimeFabricCloudEnabled?: boolean | null
  runtimeFabric?: boolean | null
  staticIpsAssigned?: number | null
  staticIpsReassigned?: number | null
  telemetryExporterEnabled?: boolean | null
  tradingPartnersProductionAssigned?: number | null
  tradingPartnersSandboxAssigned?: number | null
  usageBasedPricingLimitsCpuBase?: number | null
  usageBasedPricingLimitsCpuExtra?: number | null
  usageBasedPricingLimitsMemoryBase?: number | null
  usageBasedPricingLimitsMemoryExtra?: number | null
  usageBasedPricingEnabled?: boolean | null
  usageBasedPricingFlows?: number | null
  usageBasedPricingMessages?: number | null
  usageBasedPricingThroughput?: number | null
  vCoresDesignAssigned?: number | null
  vCoresDesignReassigned?: number | null
  vCoresProductionAssigned?: number | null
  vCoresProductionReassigned?: number | null
  vCoresSandboxAssigned?: number | null
  vCoresSandboxReassigned?: number | null
  vpcsAssigned?: number | null
  vpcsReassigned?: number | null
  vpnsAssigned?: number | null
  vpnsReassigned?: number | null
  workerCloudsAssigned?: number | null
  workerCloudsReassigned?: number | null
  workerLoggingOverrideEnabled?: boolean | null
  sessionTimeout?: number | null
  ipAllowlistEnabled?: boolean | null
  securityStatement?: boolean | null
  subscriptionCategory?: string | null
  subscriptionType?: string | null
  subscriptionExpiration?: Date | string | null
  subscriptionJustification?: string | null
  auditRetentionPeriodDays?: number | null
  createdAt?: Date | string | null
  updatedAt?: Date | string | null
  deletedAt?: Date | string | null
}

const COLUMNS = [
  'target_org_id',
  'id',
  'business_group_uuid',
  'KQ_business_group_uuid',
  'data_source_object',
  'data_source',
  'name',
  'domain',
  'org_type',
  'owner_id',
  'gdot_id',
  'client_id',
  'idprovider_id',
  'idp_enabled',
  'is_federated',
  'is_master',
  'is_root',
  'is_automatic_admin_promotion_exempt',
  'mfa_required',
  'default_access_management_ui',
  'create_environments',
  'create_sub_orgs',
  'environment_ids',
  'parent_organization_ids',
  'sub_organization_ids',
  'tenant_organization_ids',
  'anypoint_security_edge_policies_enabled',
  'anypoint_security_tokenization_enabled',
  'api_governance_domain_domain',
  'api_governance_apis_per_month',
  'api_governance_enabled',
  'api_manager_amt',
  'api_manager_governance_enabled',
  'api_manager_sandbox_amt',
  'api_monitoring_schedules',
  'api_query_c360_enabled',
  'api_query_enabled',
  'api_query_product_sku',
  'api_query_production',
  'api_query_sandbox',
  'app_viz',
  'cloudhub1_enabled',
  'cloudhub_type',
  'design_center_api',
  'design_center_mozart',
  'flow_designer_automapping',
  'global_deployment',
  'high_availability_clustering',
  'hybrid_auto_discover_properties',
  'hybrid_insight',
  'hybrid_enabled',
  'kpi_dashboard_enabled',
  'load_balancer_assigned',
  'load_balancer_reassigned',
  'managed_gateway_large_assigned',
  'managed_gateway_large_reassigned',
  'managed_gateway_small_assigned',
  'managed_gateway_small_reassigned',
  'messaging_assigned',
  'monitoring_center_product_sku',
  'mq_advanced_features_enabled',
  'mq_messages_add_on',
  'mq_messages_base',
  'mq_requests_add_on',
  'mq_requests_base',
  'network_connections_assigned',
  'network_connections_reassigned',
  'object_store_keys_add_on',
  'object_store_keys_base',
  'object_store_request_units_add_on',
  'object_store_request_units_base',
  'partners_production_assigned',
  'partners_sandbox_assigned',
  'pcf',
  'rpa_active',
  'rpa_composer_version',
  'rpa_enabled',
  'runtime_fabric_cloud_enabled',
  'runtime_fabric',
  'static_ips_assigned',
  'static_ips_reassigned',
  'telemetry_exporter_enabled',
  'trading_partners_production_assigned',
  'trading_partners_sandbox_assigned',
  'usage_based_pricing_limits_cpu_base',
  'usage_based_pricing_limits_cpu_extra',
  'usage_based_pricing_limits_memory_base',
  'usage_based_pricing_limits_memory_extra',
  'usage_based_pricing_enabled',
  'usage_based_pricing_flows',
  'usage_based_pricing_messages',
  'usage_based_pricing_throughput',
  'v_cores_design_assigned',
  'v_cores_design_reassigned',
  'v_cores_production_assigned',
  'v_cores_production_reassigned',
  'v_cores_sandbox_assigned',
  'v_cores_sandbox_reassigned',
  'vpcs_assigned',
  'vpcs_reassigned',
  'vpns_assigned',
  'vpns_reassigned',
  'worker_clouds_assigned',
  'worker_clouds_reassigned',
  'worker_logging_override_enabled',
  'session_timeout',
  'ip_allowlist_enabled',
  'security_statement',
  'subscription_category',
  'subscription_type',
  'subscription_expiration',
  'subscription_justification',
  'audit_retention_period_days',
  'created_at',
  'updated_at',
  'deleted_at'
] as const

export const FIELD_KEYS: (keyof TargetBusinessGroupRow)[] = [
  'targetOrgId',
  'id',
  'businessGroupUuid',
  'kqBusinessGroupUuid',
  'dataSourceObject',
  'dataSource',
  'name',
  'domain',
  'orgType',
  'ownerId',
  'gdotId',
  'clientId',
  'idproviderId',
  'idpEnabled',
  'isFederated',
  'isMaster',
  'isRoot',
  'isAutomaticAdminPromotionExempt',
  'mfaRequired',
  'defaultAccessManagementUi',
  'createEnvironments',
  'createSubOrgs',
  'environmentIds',
  'parentOrganizationIds',
  'subOrganizationIds',
  'tenantOrganizationIds',
  'anypointSecurityEdgePoliciesEnabled',
  'anypointSecurityTokenizationEnabled',
  'apiGovernanceDomainDomain',
  'apiGovernanceApisPerMonth',
  'apiGovernanceEnabled',
  'apiManagerAmt',
  'apiManagerGovernanceEnabled',
  'apiManagerSandboxAmt',
  'apiMonitoringSchedules',
  'apiQueryC360Enabled',
  'apiQueryEnabled',
  'apiQueryProductSku',
  'apiQueryProduction',
  'apiQuerySandbox',
  'appViz',
  'cloudhub1Enabled',
  'cloudhubType',
  'designCenterApi',
  'designCenterMozart',
  'flowDesignerAutomapping',
  'globalDeployment',
  'highAvailabilityClustering',
  'hybridAutoDiscoverProperties',
  'hybridInsight',
  'hybridEnabled',
  'kpiDashboardEnabled',
  'loadBalancerAssigned',
  'loadBalancerReassigned',
  'managedGatewayLargeAssigned',
  'managedGatewayLargeReassigned',
  'managedGatewaySmallAssigned',
  'managedGatewaySmallReassigned',
  'messagingAssigned',
  'monitoringCenterProductSku',
  'mqAdvancedFeaturesEnabled',
  'mqMessagesAddOn',
  'mqMessagesBase',
  'mqRequestsAddOn',
  'mqRequestsBase',
  'networkConnectionsAssigned',
  'networkConnectionsReassigned',
  'objectStoreKeysAddOn',
  'objectStoreKeysBase',
  'objectStoreRequestUnitsAddOn',
  'objectStoreRequestUnitsBase',
  'partnersProductionAssigned',
  'partnersSandboxAssigned',
  'pcf',
  'rpaActive',
  'rpaComposerVersion',
  'rpaEnabled',
  'runtimeFabricCloudEnabled',
  'runtimeFabric',
  'staticIpsAssigned',
  'staticIpsReassigned',
  'telemetryExporterEnabled',
  'tradingPartnersProductionAssigned',
  'tradingPartnersSandboxAssigned',
  'usageBasedPricingLimitsCpuBase',
  'usageBasedPricingLimitsCpuExtra',
  'usageBasedPricingLimitsMemoryBase',
  'usageBasedPricingLimitsMemoryExtra',
  'usageBasedPricingEnabled',
  'usageBasedPricingFlows',
  'usageBasedPricingMessages',
  'usageBasedPricingThroughput',
  'vCoresDesignAssigned',
  'vCoresDesignReassigned',
  'vCoresProductionAssigned',
  'vCoresProductionReassigned',
  'vCoresSandboxAssigned',
  'vCoresSandboxReassigned',
  'vpcsAssigned',
  'vpcsReassigned',
  'vpnsAssigned',
  'vpnsReassigned',
  'workerCloudsAssigned',
  'workerCloudsReassigned',
  'workerLoggingOverrideEnabled',
  'sessionTimeout',
  'ipAllowlistEnabled',
  'securityStatement',
  'subscriptionCategory',
  'subscriptionType',
  'subscriptionExpiration',
  'subscriptionJustification',
  'auditRetentionPeriodDays',
  'createdAt',
  'updatedAt',
  'deletedAt'
]

const UPDATE_COLUMNS = COLUMNS.slice(2)

const SQL = `INSERT INTO target_business_groups (${COLUMNS.join(', ')})
  VALUES (${COLUMNS.map(() => '?').join(', ')})
  ON CONFLICT (target_org_id, id) DO UPDATE SET
  ${UPDATE_COLUMNS.map((column) => `${column} = excluded.${column}`).join(', ')}`

const JSON_FIELD_KEYS = new Set<keyof TargetBusinessGroupRow>([
  'environmentIds',
  'parentOrganizationIds',
  'subOrganizationIds',
  'tenantOrganizationIds',
  'apiMonitoringSchedules'
])

export async function upsertTargetBusinessGroup(row: TargetBusinessGroupRow): Promise<void> {
  const params = FIELD_KEYS.map((key) =>
    JSON_FIELD_KEYS.has(key) ? jsonParam(row[key]) : (row[key] as string | number | boolean | Date | null) ?? null
  )
  await execute(SQL, params)
}
