-- Copyright (c) 2026, Salesforce, Inc.
-- SPDX-License-Identifier: Apache-2.0
-- For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0

-- Migration Application schema
-- Generated to persist Anypoint control-plane objects for source/target migration tracking.
-- Column names mirror the DET_* DLM source queries with the `__c` suffix stripped.
--
-- Schema version 1 (SQLITE_MIGRATION_PLAN.md §4). Applied once by migrate.ts;
-- never edit after release — add 002_*.sql instead (§5.2).
-- Types: TEXT, INTEGER (booleans are 0/1), REAL; JSON is TEXT checked with
-- json_valid; times are UTC ISO-8601 text from Date.toISOString(). STRICT
-- tables reject a wrongly typed value instead of storing it.
-- Names typed by people or used to match across orgs are COLLATE NOCASE (§4.3).

-- ---------------------------------------------------------------------------
-- business_groups  (from DET_API_Portal_Anypoint_Organization__dlm)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS business_groups (
    id TEXT NOT NULL PRIMARY KEY,
    business_group_uuid TEXT,
    KQ_business_group_uuid TEXT,
    data_source_object TEXT,
    data_source TEXT,
    name TEXT COLLATE NOCASE,
    domain TEXT,
    org_type TEXT,
    owner_id TEXT,
    gdot_id TEXT,
    client_id TEXT,
    idprovider_id TEXT,
    idp_enabled INTEGER,
    is_federated INTEGER,
    is_master INTEGER,
    is_root INTEGER,
    is_automatic_admin_promotion_exempt INTEGER,
    mfa_required TEXT,
    default_access_management_ui TEXT,
    create_environments INTEGER,
    create_sub_orgs INTEGER,
    environment_ids TEXT CHECK (environment_ids IS NULL OR json_valid(environment_ids)),
    parent_organization_ids TEXT CHECK (parent_organization_ids IS NULL OR json_valid(parent_organization_ids)),
    sub_organization_ids TEXT CHECK (sub_organization_ids IS NULL OR json_valid(sub_organization_ids)),
    tenant_organization_ids TEXT CHECK (tenant_organization_ids IS NULL OR json_valid(tenant_organization_ids)),

    -- Feature entitlements / flags
    anypoint_security_edge_policies_enabled INTEGER,
    anypoint_security_tokenization_enabled INTEGER,
    api_governance_domain_domain TEXT,
    api_governance_apis_per_month INTEGER,
    api_governance_enabled INTEGER,
    api_manager_amt REAL,
    api_manager_governance_enabled INTEGER,
    api_manager_sandbox_amt REAL,
    api_monitoring_schedules TEXT CHECK (api_monitoring_schedules IS NULL OR json_valid(api_monitoring_schedules)),
    api_query_c360_enabled INTEGER,
    api_query_enabled INTEGER,
    api_query_product_sku TEXT,
    api_query_production INTEGER,
    api_query_sandbox INTEGER,
    app_viz INTEGER,
    cloudhub1_enabled INTEGER,
    cloudhub_type TEXT,
    design_center_api INTEGER,
    design_center_mozart INTEGER,
    flow_designer_automapping INTEGER,
    global_deployment INTEGER,
    high_availability_clustering INTEGER,
    hybrid_auto_discover_properties INTEGER,
    hybrid_insight INTEGER,
    hybrid_enabled INTEGER,
    kpi_dashboard_enabled INTEGER,
    load_balancer_assigned REAL,
    load_balancer_reassigned REAL,
    managed_gateway_large_assigned REAL,
    managed_gateway_large_reassigned REAL,
    managed_gateway_small_assigned REAL,
    managed_gateway_small_reassigned REAL,
    messaging_assigned REAL,
    monitoring_center_product_sku TEXT,
    mq_advanced_features_enabled INTEGER,
    mq_messages_add_on REAL,
    mq_messages_base REAL,
    mq_requests_add_on REAL,
    mq_requests_base REAL,
    network_connections_assigned REAL,
    network_connections_reassigned REAL,
    object_store_keys_add_on REAL,
    object_store_keys_base REAL,
    object_store_request_units_add_on REAL,
    object_store_request_units_base REAL,
    partners_production_assigned REAL,
    partners_sandbox_assigned REAL,
    pcf INTEGER,
    rpa_active INTEGER,
    rpa_composer_version TEXT,
    rpa_enabled INTEGER,
    runtime_fabric_cloud_enabled INTEGER,
    runtime_fabric INTEGER,
    static_ips_assigned REAL,
    static_ips_reassigned REAL,
    telemetry_exporter_enabled INTEGER,
    trading_partners_production_assigned REAL,
    trading_partners_sandbox_assigned REAL,
    usage_based_pricing_limits_cpu_base REAL,
    usage_based_pricing_limits_cpu_extra REAL,
    usage_based_pricing_limits_memory_base REAL,
    usage_based_pricing_limits_memory_extra REAL,
    usage_based_pricing_enabled INTEGER,
    usage_based_pricing_flows REAL,
    usage_based_pricing_messages REAL,
    usage_based_pricing_throughput REAL,
    v_cores_design_assigned REAL,
    v_cores_design_reassigned REAL,
    v_cores_production_assigned REAL,
    v_cores_production_reassigned REAL,
    v_cores_sandbox_assigned REAL,
    v_cores_sandbox_reassigned REAL,
    vpcs_assigned REAL,
    vpcs_reassigned REAL,
    vpns_assigned REAL,
    vpns_reassigned REAL,
    worker_clouds_assigned REAL,
    worker_clouds_reassigned REAL,
    worker_logging_override_enabled INTEGER,

    -- Org-level detail not covered by entitlements (from getOrgDetails.json
    -- root/properties fields + getLogRetensionDetails.json)
    session_timeout INTEGER,
    ip_allowlist_enabled INTEGER,
    security_statement INTEGER,
    subscription_category TEXT,
    subscription_type TEXT,
    subscription_expiration TEXT,
    subscription_justification TEXT,
    audit_retention_period_days INTEGER,

    created_at TEXT,
    updated_at TEXT,
    deleted_at TEXT
) STRICT;
CREATE INDEX IF NOT EXISTS idx_business_groups_owner ON business_groups (owner_id);

-- ---------------------------------------------------------------------------
-- environments  (from DET_APIPortal_Environment__dlm)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS environments (
    id TEXT NOT NULL PRIMARY KEY,
    environment_uuid TEXT,
    KQ_environment_uuid TEXT,
    data_source_object TEXT,
    data_source TEXT,
    name TEXT,
    type TEXT,
    arc_namespace TEXT,
    client_id TEXT,
    is_production INTEGER,
    organization_id TEXT NOT NULL,

    CONSTRAINT fk_environments_org
        FOREIGN KEY (organization_id) REFERENCES business_groups (id)
        ON DELETE CASCADE
) STRICT;
CREATE INDEX IF NOT EXISTS idx_environments_org ON environments (organization_id);

-- ---------------------------------------------------------------------------
-- role_groups  (getOrgGroupRoles.json — the custom-role/permission catalog;
-- distinct from team_roles, which is team<->role *grants*, not the catalog)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS role_groups (
    role_group_id TEXT NOT NULL PRIMARY KEY,
    org_id TEXT NOT NULL,
    name TEXT COLLATE NOCASE,
    description TEXT,
    editable INTEGER,
    user_count INTEGER,
    created_at TEXT,
    updated_at TEXT,

    CONSTRAINT fk_role_groups_org
        FOREIGN KEY (org_id) REFERENCES business_groups (id)
        ON DELETE CASCADE
) STRICT;
CREATE INDEX IF NOT EXISTS idx_role_groups_org ON role_groups (org_id);

-- ---------------------------------------------------------------------------
-- role_group_external_mappings  (role_groups[].external_names — the
-- Federation Group Mapping: which external IdP group maps to this role group)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS role_group_external_mappings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    role_group_id TEXT NOT NULL,
    external_group_name TEXT NOT NULL COLLATE NOCASE,
    provider_id TEXT NOT NULL,

    CONSTRAINT fk_role_group_external_mappings_role_group
        FOREIGN KEY (role_group_id) REFERENCES role_groups (role_group_id)
        ON DELETE CASCADE
) STRICT;
CREATE UNIQUE INDEX IF NOT EXISTS uq_role_group_external_mappings ON role_group_external_mappings (role_group_id, external_group_name, provider_id);
CREATE INDEX IF NOT EXISTS idx_role_group_external_mappings_role_group ON role_group_external_mappings (role_group_id);
CREATE INDEX IF NOT EXISTS idx_role_group_external_mappings_provider ON role_group_external_mappings (provider_id);

-- ---------------------------------------------------------------------------
-- role_group_role_assignments  (GET .../rolegroups/{id}/roles — the actual
-- permissions/roles a role group grants, one row per role x org x environment
-- context, same context_params-scoped-grant shape as team_roles. This is what
-- requires the per-role-group iterative call: getRoleGroupsInOrg only lists
-- role groups, not what each one actually grants.)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS role_group_role_assignments (
    role_group_assignment_id TEXT NOT NULL PRIMARY KEY,
    role_group_id TEXT NOT NULL,
    role_id TEXT NOT NULL,
    org_id TEXT NOT NULL,
    environment_id TEXT,
    name TEXT,
    description TEXT,
    internal INTEGER,
    created_at TEXT,

    CONSTRAINT fk_role_group_role_assignments_role_group
        FOREIGN KEY (role_group_id) REFERENCES role_groups (role_group_id)
        ON DELETE CASCADE
) STRICT;
CREATE INDEX IF NOT EXISTS idx_role_group_role_assignments_role_group ON role_group_role_assignments (role_group_id);
CREATE INDEX IF NOT EXISTS idx_role_group_role_assignments_role ON role_group_role_assignments (role_id);

-- ---------------------------------------------------------------------------
-- role_group_limits  (GET .../cs/organizations/{org}/rolegroups/{id}/limits —
-- per-role-group capacity snapshot, e.g. permissions-per-custom-role. Same
-- pattern as org_limits but scoped to the role group rather than the org.)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS role_group_limits (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    role_group_id TEXT NOT NULL,
    limit_id TEXT NOT NULL,
    name TEXT,
    limit_value INTEGER,
    used_value INTEGER,
    captured_at TEXT NOT NULL,

    CONSTRAINT fk_role_group_limits_role_group
        FOREIGN KEY (role_group_id) REFERENCES role_groups (role_group_id)
        ON DELETE CASCADE
) STRICT;
CREATE UNIQUE INDEX IF NOT EXISTS uq_role_group_limits ON role_group_limits (role_group_id, limit_id, captured_at);
CREATE INDEX IF NOT EXISTS idx_role_group_limits_role_group ON role_group_limits (role_group_id);

-- ---------------------------------------------------------------------------
-- role_group_members  (GET .../rolegroups/{id}/users — direct user
-- assignments to a role group; distinct from role_group_external_mappings,
-- which is IdP-group-based assignment, not direct. role_groups.user_count is
-- a denormalized count of this table's rows per role group.)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS role_group_members (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    role_group_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    username TEXT,
    first_name TEXT,
    last_name TEXT,
    email TEXT COLLATE NOCASE,
    organization_id TEXT,
    enabled INTEGER,
    type TEXT,
    context_params TEXT CHECK (context_params IS NULL OR json_valid(context_params)),
    user_role_group_id TEXT,

    CONSTRAINT fk_role_group_members_role_group
        FOREIGN KEY (role_group_id) REFERENCES role_groups (role_group_id)
        ON DELETE CASCADE
) STRICT;
CREATE UNIQUE INDEX IF NOT EXISTS uq_role_group_members ON role_group_members (role_group_id, user_id);
CREATE INDEX IF NOT EXISTS idx_role_group_members_role_group ON role_group_members (role_group_id);
CREATE INDEX IF NOT EXISTS idx_role_group_members_user ON role_group_members (user_id);

-- ---------------------------------------------------------------------------
-- org_limits  (getOrglimits.json — capacity snapshot; needed to compare
-- source vs. target org headroom per Requirement #7)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS org_limits (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    org_id TEXT NOT NULL,
    limit_id TEXT NOT NULL,
    name TEXT,
    limit_value INTEGER,
    used_value INTEGER,
    captured_at TEXT NOT NULL,

    CONSTRAINT fk_org_limits_org
        FOREIGN KEY (org_id) REFERENCES business_groups (id)
        ON DELETE CASCADE
) STRICT;
CREATE UNIQUE INDEX IF NOT EXISTS uq_org_limits ON org_limits (org_id, limit_id, captured_at);
CREATE INDEX IF NOT EXISTS idx_org_limits_org ON org_limits (org_id);

-- ---------------------------------------------------------------------------
-- cloudhub_org_config  (getRootOrgWithoutId.json — CH1-specific org config +
-- usage snapshot; source of the worker/region data Requirement #5's
-- CH1->CH2 transformation engine needs)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS cloudhub_org_config (
    org_id TEXT NOT NULL PRIMARY KEY,
    cloudhub_org_id TEXT,
    default_region TEXT,
    global_deployment_enabled INTEGER,
    max_production_workers REAL,
    max_sandbox_workers REAL,
    max_standard_connectors INTEGER,
    max_premium_connectors INTEGER,
    max_static_ips INTEGER,
    max_deployment_groups INTEGER,
    api_fabric INTEGER,
    secure_data_gateway INTEGER,
    direct_vpn INTEGER,
    download_applications_enabled INTEGER,
    persistent_queues_encryption_enabled INTEGER,
    os_v1_disabled INTEGER,
    deployment_group_enabled INTEGER,
    logging_custom_log4j_enabled INTEGER,
    multitenancy_enabled INTEGER,
    worker_types TEXT CHECK (worker_types IS NULL OR json_valid(worker_types)),
    "usage" TEXT CHECK ("usage" IS NULL OR json_valid("usage")),
    captured_at TEXT NOT NULL,

    CONSTRAINT fk_cloudhub_org_config_org
        FOREIGN KEY (org_id) REFERENCES business_groups (id)
        ON DELETE CASCADE
) STRICT;

-- ---------------------------------------------------------------------------
-- exchange_assets  (from DET_API_Portal_Anypoint_Exchang_C353__dlm)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS exchange_assets (
    id TEXT NOT NULL PRIMARY KEY,
    asset_uuid TEXT,
    KQ_asset_uuid TEXT,
    data_source_object TEXT,
    data_source TEXT,
    asset_id TEXT,
    group_id TEXT,
    name TEXT,
    description TEXT,
    type TEXT,
    asset_api_type TEXT,
    asset_platform TEXT,
    business_domain TEXT,
    status TEXT,
    rating REAL,
    number_of_rates INTEGER,
    api_version TEXT,
    minor_version TEXT,
    min_mule_version TEXT,
    version_group TEXT,
    original_format TEXT,
    original_format_version TEXT,
    is_public INTEGER,
    is_snapshot INTEGER,
    is_mozart_template INTEGER,
    contact_name TEXT,
    contact_email TEXT,
    icon TEXT,
    asset_url TEXT,
    external_file_url TEXT,
    application_state TEXT,

    all_versions TEXT CHECK (all_versions IS NULL OR json_valid(all_versions)),
    categories TEXT CHECK (categories IS NULL OR json_valid(categories)),
    labels TEXT CHECK (labels IS NULL OR json_valid(labels)),
    dependencies TEXT CHECK (dependencies IS NULL OR json_valid(dependencies)),
    permissions TEXT CHECK (permissions IS NULL OR json_valid(permissions)),
    instances_ids TEXT CHECK (instances_ids IS NULL OR json_valid(instances_ids)),
    custom_fields TEXT CHECK (custom_fields IS NULL OR json_valid(custom_fields)),
    m3_connector_metadata_feat_id TEXT,
    m3_connector_metadata_full_ver TEXT,

    organization_id TEXT,
    organization_domain TEXT,
    organization_name TEXT,
    organization_is_master INTEGER,
    organization_is_root INTEGER,
    organization_is_mulesoft_organization INTEGER,
    organization_parent_organization_ids TEXT CHECK (organization_parent_organization_ids IS NULL OR json_valid(organization_parent_organization_ids)),
    organization_sub_organization_ids TEXT CHECK (organization_sub_organization_ids IS NULL OR json_valid(organization_sub_organization_ids)),
    organization_tenant_organization_ids TEXT CHECK (organization_tenant_organization_ids IS NULL OR json_valid(organization_tenant_organization_ids)),

    created_by_id TEXT,
    created_by_username TEXT,
    created_by_first_name TEXT,
    created_by_last_name TEXT,

    created_at TEXT,
    created_date TEXT,
    modified_at TEXT,
    updated_date TEXT
) STRICT;
CREATE INDEX IF NOT EXISTS idx_exchange_assets_org ON exchange_assets (organization_id);

-- ---------------------------------------------------------------------------
-- connected_apps  (column set from live Anypoint Connected Apps API response;
-- client_secret is never persisted, matching the project's no-plaintext-secret rule)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS connected_apps (
    client_id TEXT NOT NULL PRIMARY KEY,
    client_name TEXT,
    org_id TEXT NOT NULL,
    owner_org_id TEXT,
    owner_user_id TEXT,
    enabled INTEGER,
    audience TEXT,
    grant_types TEXT CHECK (grant_types IS NULL OR json_valid(grant_types)),
    scopes TEXT CHECK (scopes IS NULL OR json_valid(scopes)),
    redirect_uris TEXT CHECK (redirect_uris IS NULL OR json_valid(redirect_uris)),
    public_keys TEXT CHECK (public_keys IS NULL OR json_valid(public_keys)),
    client_uri TEXT,
    policy_uri TEXT,
    tos_uri TEXT,
    arc_namespace TEXT,
    idprovider_id TEXT,
    tenant_relationship_id TEXT,
    pkce_enforcement TEXT,
    is_dynamic INTEGER,
    skip_user_consent INTEGER,
    generate_iss_claim_without_token INTEGER,
    usage_internal INTEGER,
    usage_external INTEGER,
    cert_expiry TEXT,
    last_token_issued_at TEXT,
    client_secret_updated_at TEXT,
    created_at TEXT,
    updated_at TEXT,

    CONSTRAINT fk_connected_apps_org
        FOREIGN KEY (org_id) REFERENCES business_groups (id)
        ON DELETE CASCADE
) STRICT;
CREATE INDEX IF NOT EXISTS idx_connected_apps_org ON connected_apps (org_id);

-- ---------------------------------------------------------------------------
-- connected_app_scopes  (one row per scope grant: app x scope x org x environment;
-- from GET .../connectedApplications/{client_id}/scopes — not persisted on connected_apps
-- itself because a single app can hold hundreds of these, scoped per org/environment)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS connected_app_scopes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    client_id TEXT NOT NULL,
    scope TEXT NOT NULL,
    org_id TEXT NOT NULL DEFAULT '',
    environment_id TEXT NOT NULL DEFAULT '',

    CONSTRAINT fk_connected_app_scopes_client
        FOREIGN KEY (client_id) REFERENCES connected_apps (client_id)
        ON DELETE CASCADE
) STRICT;
CREATE UNIQUE INDEX IF NOT EXISTS uq_connected_app_scopes ON connected_app_scopes (client_id, scope, org_id, environment_id);
CREATE INDEX IF NOT EXISTS idx_connected_app_scopes_client ON connected_app_scopes (client_id);

-- ---------------------------------------------------------------------------
-- users  (column set from GET .../users/{user_id}, the single-item endpoint —
-- richer than the /members list endpoint; entitlements for any org a user
-- belongs to are looked up via business_groups, not duplicated here)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS users (
    id TEXT NOT NULL PRIMARY KEY,
    organization_id TEXT NOT NULL,
    username TEXT,
    first_name TEXT,
    last_name TEXT,
    email TEXT COLLATE NOCASE,
    phone_number TEXT,
    idprovider_id TEXT,
    enabled INTEGER,
    deleted INTEGER,
    type TEXT,
    is_federated INTEGER,
    mfa_verification_excluded INTEGER,
    mfa_verifiers_configured TEXT,
    ip_allowlist_excluded INTEGER,
    gdou_id TEXT,
    disabled_reason TEXT,
    view_setup INTEGER,
    last_login TEXT,
    previous_last_login TEXT,
    last_sso_permission_check TEXT,
    email_verified_at TEXT,
    password_updated_at TEXT,
    organization_preferences TEXT CHECK (organization_preferences IS NULL OR json_valid(organization_preferences)),
    properties TEXT CHECK (properties IS NULL OR json_valid(properties)),
    created_at TEXT,
    updated_at TEXT,

    CONSTRAINT fk_users_org
        FOREIGN KEY (organization_id) REFERENCES business_groups (id)
        ON DELETE CASCADE
) STRICT;
CREATE INDEX IF NOT EXISTS idx_users_org ON users (organization_id);

-- ---------------------------------------------------------------------------
-- user_organizations  (member/contributor org memberships from
-- memberOfOrganizations / contributorOfOrganizations on GET .../users/{user_id};
-- a user can belong to multiple orgs across the tree, which the org-scoped
-- /members list endpoint alone doesn't reveal)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS user_organizations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL,
    organization_id TEXT NOT NULL,
    relationship_type TEXT NOT NULL,

    CONSTRAINT fk_user_organizations_user
        FOREIGN KEY (user_id) REFERENCES users (id)
        ON DELETE CASCADE
) STRICT;
CREATE UNIQUE INDEX IF NOT EXISTS uq_user_organizations ON user_organizations (user_id, organization_id, relationship_type);
CREATE INDEX IF NOT EXISTS idx_user_organizations_user ON user_organizations (user_id);

-- ---------------------------------------------------------------------------
-- user_roles  (direct user x product x role x org x environment grants, from
-- GET .../cs/organizations/{org}/users/{user_id}/roles — the direct-grant
-- analog of team_roles/role_group_role_assignments, bypassing role groups
-- entirely. The sample org returned zero rows for this endpoint, so this
-- shape is inferred from the identical grouping pattern used by the team/
-- role-group roles endpoints, not confirmed against populated data.)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS user_roles (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL,
    product_id TEXT NOT NULL,
    role_id TEXT NOT NULL,
    role_name TEXT,
    org_id TEXT NOT NULL DEFAULT '',
    environment_id TEXT NOT NULL DEFAULT '',

    CONSTRAINT fk_user_roles_user
        FOREIGN KEY (user_id) REFERENCES users (id)
        ON DELETE CASCADE
) STRICT;
CREATE UNIQUE INDEX IF NOT EXISTS uq_user_roles ON user_roles (user_id, product_id, role_id, org_id, environment_id);
CREATE INDEX IF NOT EXISTS idx_user_roles_user ON user_roles (user_id);

-- ---------------------------------------------------------------------------
-- user_identity_provider_profiles  (federated login profile per (user,
-- provider) pair, from GET .../users/{user_id}/identityProviderProfiles —
-- same shape as the profiles[] array embedded in the org-scoped users list.
-- provider_id is the IdP's UUID; not FK-constrained — identity providers
-- are configured manually in the target and are not part of the migration.)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS user_identity_provider_profiles (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL,
    provider_id TEXT NOT NULL,
    provider_name TEXT,
    idp_user_id TEXT,
    idp_user_name TEXT,
    is_federated INTEGER,
    is_initial INTEGER,
    last_login_at TEXT,

    CONSTRAINT fk_user_idp_profiles_user
        FOREIGN KEY (user_id) REFERENCES users (id)
        ON DELETE CASCADE
) STRICT;
CREATE UNIQUE INDEX IF NOT EXISTS uq_user_idp_profiles ON user_identity_provider_profiles (user_id, provider_id);
CREATE INDEX IF NOT EXISTS idx_user_idp_profiles_user ON user_identity_provider_profiles (user_id);
CREATE INDEX IF NOT EXISTS idx_user_idp_profiles_provider ON user_identity_provider_profiles (provider_id);

-- ---------------------------------------------------------------------------
-- user_limits  (GET .../cs/organizations/{org}/users/{user_id}/limits —
-- per-user capacity snapshot, e.g. permissions-per-user, roleGroups-per-user.
-- Same repeated-snapshot pattern as team_limits/role_group_limits/
-- org_limits.)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS user_limits (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL,
    limit_id TEXT NOT NULL,
    name TEXT,
    limit_value INTEGER,
    used_value INTEGER,
    captured_at TEXT NOT NULL,

    CONSTRAINT fk_user_limits_user
        FOREIGN KEY (user_id) REFERENCES users (id)
        ON DELETE CASCADE
) STRICT;
CREATE UNIQUE INDEX IF NOT EXISTS uq_user_limits ON user_limits (user_id, limit_id, captured_at);
CREATE INDEX IF NOT EXISTS idx_user_limits_user ON user_limits (user_id);

-- ---------------------------------------------------------------------------
-- teams  (from GET .../teams — hierarchy exposed via ancestor_team_ids.
-- org_id is expected to always be a root org (business_groups.is_root = true)
-- — unlike role_groups, teams are not created at the sub-org level; a team's
-- reach into sub-orgs happens via team_roles.org_id grants, not via team_id
-- scoping. caller_membership_type/caller_capabilities are the exporting
-- service account's OWN grant on this team, not a team attribute — kept so
-- automation can check "can I actually manage this team" before acting.)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS teams (
    team_id TEXT NOT NULL PRIMARY KEY,
    org_id TEXT NOT NULL,
    team_name TEXT,
    team_type TEXT,
    ancestor_team_ids TEXT CHECK (ancestor_team_ids IS NULL OR json_valid(ancestor_team_ids)),
    arc_namespace TEXT,
    caller_membership_type TEXT,
    caller_capabilities TEXT CHECK (caller_capabilities IS NULL OR json_valid(caller_capabilities)),
    created_at TEXT,
    updated_at TEXT,

    CONSTRAINT fk_teams_org
        FOREIGN KEY (org_id) REFERENCES business_groups (id)
        ON DELETE CASCADE
) STRICT;
CREATE INDEX IF NOT EXISTS idx_teams_org ON teams (org_id);

-- ---------------------------------------------------------------------------
-- team_limits  (GET .../teams/{team_id}/limits — per-team capacity snapshot,
-- e.g. permissions-per-team, external-group-mappings-per-team. Same repeated-
-- snapshot pattern as role_group_limits/org_limits.)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS team_limits (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    team_id TEXT NOT NULL,
    limit_id TEXT NOT NULL,
    name TEXT,
    limit_value INTEGER,
    used_value INTEGER,
    captured_at TEXT NOT NULL,

    CONSTRAINT fk_team_limits_team
        FOREIGN KEY (team_id) REFERENCES teams (team_id)
        ON DELETE CASCADE
) STRICT;
CREATE UNIQUE INDEX IF NOT EXISTS uq_team_limits ON team_limits (team_id, limit_id, captured_at);
CREATE INDEX IF NOT EXISTS idx_team_limits_team ON team_limits (team_id);

-- ---------------------------------------------------------------------------
-- team_roles  (one row per role grant: team x product x role x org x
-- environment; from GET .../teams/{team_id}/roles. The API groups grants by
-- (org, environment) with a role_ids[] array per product_id — flattened here
-- to one row per role_id. org_id is NOT confined to the team's own org: a
-- root-org team routinely holds grants scoped to sub-orgs/environments
-- elsewhere in the tree, which is how a root-org-only team still manages
-- resources deeper in the hierarchy.)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS team_roles (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    team_id TEXT NOT NULL,
    product_id TEXT NOT NULL,
    role_id TEXT NOT NULL,
    role_name TEXT,
    org_id TEXT NOT NULL DEFAULT '',
    environment_id TEXT NOT NULL DEFAULT '',

    CONSTRAINT fk_team_roles_team
        FOREIGN KEY (team_id) REFERENCES teams (team_id)
        ON DELETE CASCADE
) STRICT;
CREATE UNIQUE INDEX IF NOT EXISTS uq_team_roles ON team_roles (team_id, product_id, role_id, org_id, environment_id);
CREATE INDEX IF NOT EXISTS idx_team_roles_team ON team_roles (team_id);

-- ---------------------------------------------------------------------------
-- team_members  (direct child edges — sub-teams and users — from the
-- undocumented GET .../teams/{team_id}/members endpoint; distinct from
-- ancestor_team_ids, which only carries the upward chain, not direct children.
-- first_name/last_name/email/idprovider_id are only populated when
-- identity_type = 'user' — the API returns them via displayUserDetails=true
-- and they don't apply to sub-team members.)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS team_members (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    team_id TEXT NOT NULL,
    identity_type TEXT NOT NULL COLLATE NOCASE,
    identity_id TEXT NOT NULL,
    identity_name TEXT,
    membership_type TEXT,
    is_assigned_via_external_groups INTEGER,
    first_name TEXT,
    last_name TEXT,
    email TEXT COLLATE NOCASE,
    email_verification_status TEXT,
    idprovider_id TEXT,
    created_at TEXT,
    updated_at TEXT,

    CONSTRAINT fk_team_members_team
        FOREIGN KEY (team_id) REFERENCES teams (team_id)
        ON DELETE CASCADE
) STRICT;
CREATE UNIQUE INDEX IF NOT EXISTS uq_team_members ON team_members (team_id, identity_type, identity_id);
CREATE INDEX IF NOT EXISTS idx_team_members_team ON team_members (team_id);

-- ---------------------------------------------------------------------------
-- sync_runs  (audit trail — one row per export/migration run, per object type)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS sync_runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    object_type TEXT NOT NULL,
    org_role TEXT NOT NULL,
    organization_id TEXT,
    status TEXT NOT NULL,
    record_count INTEGER DEFAULT 0,
    error_message TEXT,
    started_at TEXT NOT NULL,
    completed_at TEXT
) STRICT;
CREATE INDEX IF NOT EXISTS idx_sync_runs_object_type ON sync_runs (object_type);
CREATE INDEX IF NOT EXISTS idx_sync_runs_org ON sync_runs (organization_id);

-- ---------------------------------------------------------------------------
-- org_migration_mapping  (correlates a source org row to its target org row
-- and tracks migration status — Requirement #10 state tracking/resumability)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS org_migration_mapping (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    source_org_id TEXT NOT NULL,
    target_org_id TEXT NOT NULL,
    phase TEXT,
    migration_status TEXT NOT NULL DEFAULT 'pending',
    started_at TEXT,
    completed_at TEXT,

    CONSTRAINT fk_org_migration_mapping_source
        FOREIGN KEY (source_org_id) REFERENCES business_groups (id)
        ON DELETE CASCADE,
    CONSTRAINT fk_org_migration_mapping_target
        FOREIGN KEY (target_org_id) REFERENCES business_groups (id)
        ON DELETE CASCADE
) STRICT;
CREATE UNIQUE INDEX IF NOT EXISTS uq_org_migration_mapping ON org_migration_mapping (source_org_id, target_org_id);
CREATE INDEX IF NOT EXISTS idx_org_migration_mapping_source ON org_migration_mapping (source_org_id);
CREATE INDEX IF NOT EXISTS idx_org_migration_mapping_target ON org_migration_mapping (target_org_id);

-- ---------------------------------------------------------------------------
-- migration_phase_status  (RECONCILIATION_PLAN.md RP-1 — one row per
-- (source_org_id, target_org_id, phase); read by the phase dashboard on
-- every login to show locked/ready/in-progress/reconciled/needs-rerun)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS migration_phase_status (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    source_org_id TEXT NOT NULL,
    target_org_id TEXT NOT NULL,
    phase TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'not_started',
    started_at TEXT,
    completed_at TEXT,
    last_reconciled_at TEXT
) STRICT;
CREATE UNIQUE INDEX IF NOT EXISTS uq_migration_phase_status ON migration_phase_status (source_org_id, target_org_id, phase);
CREATE INDEX IF NOT EXISTS idx_migration_phase_status_source ON migration_phase_status (source_org_id);
CREATE INDEX IF NOT EXISTS idx_migration_phase_status_target ON migration_phase_status (target_org_id);

-- ---------------------------------------------------------------------------
-- migration_category_status  (RECONCILIATION_PLAN.md RP-1 — one row per
-- (source_org_id, target_org_id, phase, category); matched_count rolls up
-- exists+created+invited+differs_acknowledged (all "resolved" states);
-- differs_count is unacknowledged `differs` only — this is what blocks
-- migration_phase_status from reaching `reconciled` until the user Ignores
-- the diff or the underlying value is fixed)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS migration_category_status (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    source_org_id TEXT NOT NULL,
    target_org_id TEXT NOT NULL,
    phase TEXT NOT NULL,
    category TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'not_started',
    source_count INTEGER DEFAULT 0,
    target_count INTEGER DEFAULT 0,
    matched_count INTEGER DEFAULT 0,
    created_count INTEGER DEFAULT 0,
    failed_count INTEGER DEFAULT 0,
    pending_count INTEGER DEFAULT 0,
    differs_count INTEGER DEFAULT 0,
    last_sync_run_id INTEGER,
    last_reconciled_at TEXT,

    CONSTRAINT fk_migration_category_status_sync_run
        FOREIGN KEY (last_sync_run_id) REFERENCES sync_runs (id)
        ON DELETE SET NULL
) STRICT;
CREATE UNIQUE INDEX IF NOT EXISTS uq_migration_category_status ON migration_category_status (source_org_id, target_org_id, phase, category);
CREATE INDEX IF NOT EXISTS idx_migration_category_status_source ON migration_category_status (source_org_id);
CREATE INDEX IF NOT EXISTS idx_migration_category_status_target ON migration_category_status (target_org_id);

-- ---------------------------------------------------------------------------
-- object_migration_mapping  (RECONCILIATION_PLAN.md RP-1 — per-object
-- source<->target correlation AND the generic source<->target id/name
-- lookup: category is the "type", source_object_id/target_object_id are the
-- id pair, source_object_name/target_object_name are the name pair. Any
-- cross-referencing field (e.g. team_roles.org_id, connected_app_scopes.
-- environment_id) resolves source->target by querying this table filtered
-- by the referenced category — no separate mapping table needed.
-- No FK on source_object_id/target_object_id: the referenced table varies
-- by category (business_groups.id, teams.team_id, users.id, ...), so this
-- is deliberately polymorphic rather than FK-constrained to one table.
-- acknowledged_at is set only when the user clicks Ignore on a `differs`
-- row (reconcile_status -> differs_acknowledged) — manual confirmation that
-- a gap is expected org-config/subscription variance, not a migration gap.)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS object_migration_mapping (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    source_org_id TEXT NOT NULL,
    target_org_id TEXT NOT NULL,
    phase TEXT NOT NULL,
    category TEXT NOT NULL,
    -- Exchange ids are 'groupId/assetId'.
    source_object_id TEXT NOT NULL,
    source_object_name TEXT,
    match_key TEXT,
    target_object_id TEXT,
    target_object_name TEXT,
    reconcile_status TEXT NOT NULL DEFAULT 'pending',
    detail TEXT,
    acknowledged_at TEXT,
    last_reconciled_at TEXT,
    -- MIGRATION_WORKSPACE_PLAN.md §6.3 (W-2).
    module TEXT,
    source_bg_id TEXT,
    source_env_id TEXT,
    diff_json TEXT CHECK (diff_json IS NULL OR json_valid(diff_json)),
    last_run_id INTEGER,
    updated_by TEXT,
    ack_reason TEXT
) STRICT;
CREATE UNIQUE INDEX IF NOT EXISTS uq_object_migration_mapping ON object_migration_mapping (source_org_id, target_org_id, category, source_object_id);
CREATE INDEX IF NOT EXISTS idx_object_migration_mapping_target ON object_migration_mapping (target_org_id, category, target_object_id);
CREATE INDEX IF NOT EXISTS idx_object_migration_mapping_scope ON object_migration_mapping (source_org_id, target_org_id, module, category, source_bg_id, source_env_id);

-- ---------------------------------------------------------------------------
-- target_business_groups  (RECONCILIATION_PLAN.md RP-1 — target-org mirror
-- of business_groups, same columns, composite-keyed by (target_org_id, id)
-- since object_migration_mapping scopes every target snapshot to the
-- source<->target org pairing it was reconciled under. Business Groups'
-- confirmation-field set is intentionally broad (see
-- ACCESS_MANAGEMENT_RECONCILIATION_FIELDS.md), so this mirrors the full
-- entitlements/capacity/org-detail column set, not just header fields.)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS target_business_groups (
    target_org_id TEXT NOT NULL,
    id TEXT NOT NULL,
    business_group_uuid TEXT,
    KQ_business_group_uuid TEXT,
    data_source_object TEXT,
    data_source TEXT,
    name TEXT COLLATE NOCASE,
    domain TEXT,
    org_type TEXT,
    owner_id TEXT,
    gdot_id TEXT,
    client_id TEXT,
    idprovider_id TEXT,
    idp_enabled INTEGER,
    is_federated INTEGER,
    is_master INTEGER,
    is_root INTEGER,
    is_automatic_admin_promotion_exempt INTEGER,
    mfa_required TEXT,
    default_access_management_ui TEXT,
    create_environments INTEGER,
    create_sub_orgs INTEGER,
    environment_ids TEXT CHECK (environment_ids IS NULL OR json_valid(environment_ids)),
    parent_organization_ids TEXT CHECK (parent_organization_ids IS NULL OR json_valid(parent_organization_ids)),
    sub_organization_ids TEXT CHECK (sub_organization_ids IS NULL OR json_valid(sub_organization_ids)),
    tenant_organization_ids TEXT CHECK (tenant_organization_ids IS NULL OR json_valid(tenant_organization_ids)),

    anypoint_security_edge_policies_enabled INTEGER,
    anypoint_security_tokenization_enabled INTEGER,
    api_governance_domain_domain TEXT,
    api_governance_apis_per_month INTEGER,
    api_governance_enabled INTEGER,
    api_manager_amt REAL,
    api_manager_governance_enabled INTEGER,
    api_manager_sandbox_amt REAL,
    api_monitoring_schedules TEXT CHECK (api_monitoring_schedules IS NULL OR json_valid(api_monitoring_schedules)),
    api_query_c360_enabled INTEGER,
    api_query_enabled INTEGER,
    api_query_product_sku TEXT,
    api_query_production INTEGER,
    api_query_sandbox INTEGER,
    app_viz INTEGER,
    cloudhub1_enabled INTEGER,
    cloudhub_type TEXT,
    design_center_api INTEGER,
    design_center_mozart INTEGER,
    flow_designer_automapping INTEGER,
    global_deployment INTEGER,
    high_availability_clustering INTEGER,
    hybrid_auto_discover_properties INTEGER,
    hybrid_insight INTEGER,
    hybrid_enabled INTEGER,
    kpi_dashboard_enabled INTEGER,
    load_balancer_assigned REAL,
    load_balancer_reassigned REAL,
    managed_gateway_large_assigned REAL,
    managed_gateway_large_reassigned REAL,
    managed_gateway_small_assigned REAL,
    managed_gateway_small_reassigned REAL,
    messaging_assigned REAL,
    monitoring_center_product_sku TEXT,
    mq_advanced_features_enabled INTEGER,
    mq_messages_add_on REAL,
    mq_messages_base REAL,
    mq_requests_add_on REAL,
    mq_requests_base REAL,
    network_connections_assigned REAL,
    network_connections_reassigned REAL,
    object_store_keys_add_on REAL,
    object_store_keys_base REAL,
    object_store_request_units_add_on REAL,
    object_store_request_units_base REAL,
    partners_production_assigned REAL,
    partners_sandbox_assigned REAL,
    pcf INTEGER,
    rpa_active INTEGER,
    rpa_composer_version TEXT,
    rpa_enabled INTEGER,
    runtime_fabric_cloud_enabled INTEGER,
    runtime_fabric INTEGER,
    static_ips_assigned REAL,
    static_ips_reassigned REAL,
    telemetry_exporter_enabled INTEGER,
    trading_partners_production_assigned REAL,
    trading_partners_sandbox_assigned REAL,
    usage_based_pricing_limits_cpu_base REAL,
    usage_based_pricing_limits_cpu_extra REAL,
    usage_based_pricing_limits_memory_base REAL,
    usage_based_pricing_limits_memory_extra REAL,
    usage_based_pricing_enabled INTEGER,
    usage_based_pricing_flows REAL,
    usage_based_pricing_messages REAL,
    usage_based_pricing_throughput REAL,
    v_cores_design_assigned REAL,
    v_cores_design_reassigned REAL,
    v_cores_production_assigned REAL,
    v_cores_production_reassigned REAL,
    v_cores_sandbox_assigned REAL,
    v_cores_sandbox_reassigned REAL,
    vpcs_assigned REAL,
    vpcs_reassigned REAL,
    vpns_assigned REAL,
    vpns_reassigned REAL,
    worker_clouds_assigned REAL,
    worker_clouds_reassigned REAL,
    worker_logging_override_enabled INTEGER,

    session_timeout INTEGER,
    ip_allowlist_enabled INTEGER,
    security_statement INTEGER,
    subscription_category TEXT,
    subscription_type TEXT,
    subscription_expiration TEXT,
    subscription_justification TEXT,
    audit_retention_period_days INTEGER,

    created_at TEXT,
    updated_at TEXT,
    deleted_at TEXT,

    PRIMARY KEY (target_org_id, id)
) STRICT;
CREATE INDEX IF NOT EXISTS idx_target_business_groups_name ON target_business_groups (name);

-- ---------------------------------------------------------------------------
-- target_environments  (RECONCILIATION_PLAN.md RP-1 — target-org mirror of
-- environments, header columns only)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS target_environments (
    target_org_id TEXT NOT NULL,
    id TEXT NOT NULL,
    environment_uuid TEXT,
    KQ_environment_uuid TEXT,
    data_source_object TEXT,
    data_source TEXT,
    name TEXT,
    type TEXT,
    arc_namespace TEXT,
    client_id TEXT,
    is_production INTEGER,
    organization_id TEXT NOT NULL,

    PRIMARY KEY (target_org_id, id),
    CONSTRAINT fk_target_environments_org
        FOREIGN KEY (target_org_id, organization_id) REFERENCES target_business_groups (target_org_id, id)
        ON DELETE CASCADE
) STRICT;
CREATE INDEX IF NOT EXISTS idx_target_environments_org ON target_environments (target_org_id, organization_id);

-- ---------------------------------------------------------------------------
-- target_teams  (RECONCILIATION_PLAN.md RP-1 — target-org mirror of teams,
-- header columns only; target_team_roles/target_team_members deferred, see
-- RECONCILIATION_PLAN.md open items)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS target_teams (
    target_org_id TEXT NOT NULL,
    team_id TEXT NOT NULL,
    org_id TEXT NOT NULL,
    team_name TEXT,
    team_type TEXT,
    ancestor_team_ids TEXT CHECK (ancestor_team_ids IS NULL OR json_valid(ancestor_team_ids)),
    arc_namespace TEXT,
    caller_membership_type TEXT,
    caller_capabilities TEXT CHECK (caller_capabilities IS NULL OR json_valid(caller_capabilities)),
    created_at TEXT,
    updated_at TEXT,

    PRIMARY KEY (target_org_id, team_id),
    CONSTRAINT fk_target_teams_org
        FOREIGN KEY (target_org_id, org_id) REFERENCES target_business_groups (target_org_id, id)
        ON DELETE CASCADE
) STRICT;
CREATE INDEX IF NOT EXISTS idx_target_teams_org ON target_teams (target_org_id, org_id);

-- ---------------------------------------------------------------------------
-- target_users  (RECONCILIATION_PLAN.md RP-1 — target-org mirror of users,
-- header columns only; target_user_roles/target_user_idp_profiles deferred)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS target_users (
    target_org_id TEXT NOT NULL,
    id TEXT NOT NULL,
    organization_id TEXT NOT NULL,
    username TEXT,
    first_name TEXT,
    last_name TEXT,
    email TEXT COLLATE NOCASE,
    phone_number TEXT,
    idprovider_id TEXT,
    enabled INTEGER,
    deleted INTEGER,
    type TEXT,
    is_federated INTEGER,
    mfa_verification_excluded INTEGER,
    mfa_verifiers_configured TEXT,
    ip_allowlist_excluded INTEGER,
    gdou_id TEXT,
    disabled_reason TEXT,
    view_setup INTEGER,
    last_login TEXT,
    previous_last_login TEXT,
    last_sso_permission_check TEXT,
    email_verified_at TEXT,
    password_updated_at TEXT,
    organization_preferences TEXT CHECK (organization_preferences IS NULL OR json_valid(organization_preferences)),
    properties TEXT CHECK (properties IS NULL OR json_valid(properties)),
    created_at TEXT,
    updated_at TEXT,

    PRIMARY KEY (target_org_id, id),
    CONSTRAINT fk_target_users_org
        FOREIGN KEY (target_org_id, organization_id) REFERENCES target_business_groups (target_org_id, id)
        ON DELETE CASCADE
) STRICT;
CREATE INDEX IF NOT EXISTS idx_target_users_org ON target_users (target_org_id, organization_id);
CREATE INDEX IF NOT EXISTS idx_target_users_email ON target_users (email);

-- ---------------------------------------------------------------------------
-- target_connected_apps  (RECONCILIATION_PLAN.md RP-1 — target-org mirror of
-- connected_apps, header columns only; target_connected_app_scopes deferred.
-- client_secret is never captured, same as the source table.)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS target_connected_apps (
    target_org_id TEXT NOT NULL,
    client_id TEXT NOT NULL,
    client_name TEXT,
    org_id TEXT NOT NULL,
    owner_org_id TEXT,
    owner_user_id TEXT,
    enabled INTEGER,
    audience TEXT,
    grant_types TEXT CHECK (grant_types IS NULL OR json_valid(grant_types)),
    scopes TEXT CHECK (scopes IS NULL OR json_valid(scopes)),
    redirect_uris TEXT CHECK (redirect_uris IS NULL OR json_valid(redirect_uris)),
    public_keys TEXT CHECK (public_keys IS NULL OR json_valid(public_keys)),
    client_uri TEXT,
    policy_uri TEXT,
    tos_uri TEXT,
    arc_namespace TEXT,
    idprovider_id TEXT,
    tenant_relationship_id TEXT,
    pkce_enforcement TEXT,
    is_dynamic INTEGER,
    skip_user_consent INTEGER,
    generate_iss_claim_without_token INTEGER,
    usage_internal INTEGER,
    usage_external INTEGER,
    cert_expiry TEXT,
    last_token_issued_at TEXT,
    client_secret_updated_at TEXT,
    created_at TEXT,
    updated_at TEXT,

    PRIMARY KEY (target_org_id, client_id),
    CONSTRAINT fk_target_connected_apps_org
        FOREIGN KEY (target_org_id, org_id) REFERENCES target_business_groups (target_org_id, id)
        ON DELETE CASCADE
) STRICT;
CREATE INDEX IF NOT EXISTS idx_target_connected_apps_org ON target_connected_apps (target_org_id, org_id);

-- ---------------------------------------------------------------------------
-- target_role_groups  (RECONCILIATION_PLAN.md RP-1 — target-org mirror of
-- role_groups, header columns only; report-only category, no target write
-- path today)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS target_role_groups (
    target_org_id TEXT NOT NULL,
    role_group_id TEXT NOT NULL,
    org_id TEXT NOT NULL,
    name TEXT COLLATE NOCASE,
    description TEXT,
    editable INTEGER,
    user_count INTEGER,
    created_at TEXT,
    updated_at TEXT,

    PRIMARY KEY (target_org_id, role_group_id),
    CONSTRAINT fk_target_role_groups_org
        FOREIGN KEY (target_org_id, org_id) REFERENCES target_business_groups (target_org_id, id)
        ON DELETE CASCADE
) STRICT;
CREATE INDEX IF NOT EXISTS idx_target_role_groups_org ON target_role_groups (target_org_id, org_id);

-- ---------------------------------------------------------------------------
-- trusted_domains  (API Console trusted domains — GET
-- /apiconsoleproxy/trusted-domains/api/organizations/{orgId}/domains, a bare
-- array scoped to the root org; source 'AUTOMATIC' | 'MANUAL')
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS trusted_domains (
    id TEXT NOT NULL PRIMARY KEY,
    org_id TEXT NOT NULL,
    name TEXT COLLATE NOCASE,
    user_id TEXT,
    source TEXT,
    trusted INTEGER,
    read_only INTEGER,
    created_date TEXT,

    CONSTRAINT fk_trusted_domains_org
        FOREIGN KEY (org_id) REFERENCES business_groups (id)
        ON DELETE CASCADE
) STRICT;
CREATE INDEX IF NOT EXISTS idx_trusted_domains_org ON trusted_domains (org_id);

-- ---------------------------------------------------------------------------
-- target_trusted_domains  (target-org mirror of trusted_domains)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS target_trusted_domains (
    target_org_id TEXT NOT NULL,
    id TEXT NOT NULL,
    org_id TEXT NOT NULL,
    name TEXT COLLATE NOCASE,
    user_id TEXT,
    source TEXT,
    trusted INTEGER,
    read_only INTEGER,
    created_date TEXT,

    PRIMARY KEY (target_org_id, id),
    CONSTRAINT fk_target_trusted_domains_org
        FOREIGN KEY (target_org_id, org_id) REFERENCES target_business_groups (target_org_id, id)
        ON DELETE CASCADE
) STRICT;
CREATE INDEX IF NOT EXISTS idx_target_trusted_domains_org ON target_trusted_domains (target_org_id, org_id);

-- ---------------------------------------------------------------------------
-- runtime_app_artifacts  (Mule application JARs downloaded from the source
-- org's Runtime Manager / CloudHub 2.0, plus the static analysis derived from
-- them). The JAR itself lives on disk under the app data dir, named by its
-- SHA-256 — only metadata and the analysis JSON are stored here, so large
-- JARs never bloat the database file.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS runtime_app_artifacts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    source_org_id TEXT NOT NULL,
    env_id TEXT NOT NULL,
    platform TEXT NOT NULL,
    app_id TEXT NOT NULL,
    app_name TEXT,
    artifact_filename TEXT,
    runtime_version TEXT,
    sha256 TEXT NOT NULL,
    size_bytes INTEGER NOT NULL,
    storage_path TEXT NOT NULL,
    analysis TEXT CHECK (analysis IS NULL OR json_valid(analysis)),
    downloaded_at TEXT NOT NULL
) STRICT;
CREATE UNIQUE INDEX IF NOT EXISTS uq_runtime_app ON runtime_app_artifacts (source_org_id, env_id, platform, app_id);
CREATE INDEX IF NOT EXISTS idx_runtime_app_sha ON runtime_app_artifacts (sha256);

-- ---------------------------------------------------------------------------
-- catalog_objects  (MIGRATION_WORKSPACE_PLAN.md §6.3 — generic snapshot of
-- either org, read by the catalog service instead of calling REST again).
-- org_id is the root org of that side. module 'structure' holds the cheap
-- BG/env tree (category business_group / environment). No secrets, ever.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS catalog_objects (
    org_role TEXT NOT NULL,
    org_id TEXT NOT NULL,
    module TEXT NOT NULL,
    category TEXT NOT NULL,
    object_id TEXT NOT NULL,
    bg_id TEXT,
    env_id TEXT,
    parent_object_id TEXT,
    name TEXT COLLATE NOCASE,
    natural_key TEXT,
    summary_json TEXT CHECK (summary_json IS NULL OR json_valid(summary_json)),
    payload_json TEXT CHECK (payload_json IS NULL OR json_valid(payload_json)),
    fetched_at TEXT NOT NULL,

    PRIMARY KEY (org_role, org_id, module, category, object_id)
) STRICT;
CREATE INDEX IF NOT EXISTS idx_catalog_scope ON catalog_objects (org_role, org_id, module, category, bg_id, env_id);
CREATE INDEX IF NOT EXISTS idx_catalog_name ON catalog_objects (org_role, org_id, module, category, name);

-- ---------------------------------------------------------------------------
-- catalog_refresh  (§6.4 — when each sync unit was last read live).
-- unit_key: '' for org-wide, a BG id, or 'bgId/envId'.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS catalog_refresh (
    org_role TEXT NOT NULL,
    org_id TEXT NOT NULL,
    module TEXT NOT NULL,
    unit_key TEXT NOT NULL,
    refreshed_at TEXT NOT NULL,
    status TEXT NOT NULL,
    item_count INTEGER,
    error TEXT,

    PRIMARY KEY (org_role, org_id, module, unit_key)
) STRICT;

-- ===========================================================================
-- Migration workspace (MIGRATION_WORKSPACE_PLAN.md §6.3, W-2). Waves, scope,
-- selection, plans and runs live here instead of in React state, so they
-- survive a restart. Actor columns
-- hold the logged-in source username, set in main — never by the renderer.
-- No secrets and no policy config values in any of these tables.
-- ===========================================================================

-- A wave: one named slice of the migration (e.g. "Finance BG — Sandbox").
-- status: open | done | archived. Waves are archived, not deleted, once runs
-- exist (migration_run blocks the cascade).
CREATE TABLE IF NOT EXISTS migration_wave (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    source_org_id TEXT NOT NULL,
    target_org_id TEXT NOT NULL,
    name TEXT NOT NULL COLLATE NOCASE,
    owner TEXT NOT NULL,
    notes TEXT,
    status TEXT NOT NULL DEFAULT 'open',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
) STRICT;
CREATE UNIQUE INDEX IF NOT EXISTS uq_migration_wave_name ON migration_wave (source_org_id, target_org_id, name);
CREATE INDEX IF NOT EXISTS idx_migration_wave_status ON migration_wave (source_org_id, target_org_id, status);

-- What a wave covers. env_id '' = the whole business group (part of the key,
-- so it can't be NULL).
CREATE TABLE IF NOT EXISTS migration_wave_scope (
    wave_id INTEGER NOT NULL,
    bg_id TEXT NOT NULL,
    env_id TEXT NOT NULL DEFAULT '',

    PRIMARY KEY (wave_id, bg_id, env_id),
    CONSTRAINT fk_migration_wave_scope_wave
        FOREIGN KEY (wave_id) REFERENCES migration_wave (id)
        ON DELETE CASCADE
) STRICT;

-- What's ticked in a wave.
CREATE TABLE IF NOT EXISTS migration_selection (
    wave_id INTEGER NOT NULL,
    module TEXT NOT NULL,
    category TEXT NOT NULL,
    source_object_id TEXT NOT NULL,
    selected_by TEXT NOT NULL,
    selected_at TEXT NOT NULL,

    PRIMARY KEY (wave_id, module, category, source_object_id),
    CONSTRAINT fk_migration_selection_wave
        FOREIGN KEY (wave_id) REFERENCES migration_wave (id)
        ON DELETE CASCADE
) STRICT;

-- A saved plan for one module of a wave. signature = hash of the selection
-- and catalog state it was built from, so a stale plan is detectable.
-- status: ready | superseded | executed. Written by main only.
CREATE TABLE IF NOT EXISTS migration_plan (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    wave_id INTEGER NOT NULL,
    module TEXT NOT NULL,
    signature TEXT NOT NULL,
    catalog_version TEXT,
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'ready',

    CONSTRAINT fk_migration_plan_wave
        FOREIGN KEY (wave_id) REFERENCES migration_wave (id)
        ON DELETE CASCADE
) STRICT;
CREATE INDEX IF NOT EXISTS idx_migration_plan_wave ON migration_plan (wave_id, module, created_at);

-- One ordered step of a plan, keyed by (plan_id, seq). parent_seq points at
-- the step this one hangs under (e.g. a policy under its API instance).
-- action: create | update | skip | blocked | manual.
CREATE TABLE IF NOT EXISTS migration_plan_item (
    plan_id INTEGER NOT NULL,
    seq INTEGER NOT NULL,
    category TEXT NOT NULL,
    source_object_id TEXT NOT NULL,
    name TEXT,
    parent_seq INTEGER,
    action TEXT NOT NULL,
    reason TEXT,
    blockers_json TEXT CHECK (blockers_json IS NULL OR json_valid(blockers_json)),
    params_json TEXT CHECK (params_json IS NULL OR json_valid(params_json)),

    PRIMARY KEY (plan_id, seq),
    CONSTRAINT fk_migration_plan_item_plan
        FOREIGN KEY (plan_id) REFERENCES migration_plan (id)
        ON DELETE CASCADE
) STRICT;

-- One Execute run of a plan — audit history, so a plan with runs can't be
-- deleted. status: running | succeeded | partial | failed | stopped (Stop pressed) | aborted.
CREATE TABLE IF NOT EXISTS migration_run (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    plan_id INTEGER NOT NULL,
    started_by TEXT NOT NULL,
    started_at TEXT NOT NULL,
    finished_at TEXT,
    status TEXT NOT NULL DEFAULT 'running',

    CONSTRAINT fk_migration_run_plan
        FOREIGN KEY (plan_id) REFERENCES migration_plan (id)
) STRICT;
CREATE INDEX IF NOT EXISTS idx_migration_run_plan ON migration_run (plan_id, started_at);

-- Outcome of one plan step in one run. status: running | created | updated |
-- invited | skipped | failed.
CREATE TABLE IF NOT EXISTS migration_run_item (
    run_id INTEGER NOT NULL,
    seq INTEGER NOT NULL,
    status TEXT NOT NULL,
    target_object_id TEXT,
    message TEXT,
    started_at TEXT NOT NULL,
    finished_at TEXT,

    PRIMARY KEY (run_id, seq),
    CONSTRAINT fk_migration_run_item_run
        FOREIGN KEY (run_id) REFERENCES migration_run (id)
        ON DELETE CASCADE
) STRICT;

-- Manual work left after a run (reason D1…D11 or 'other').
CREATE TABLE IF NOT EXISTS migration_follow_up (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    wave_id INTEGER NOT NULL,
    module TEXT NOT NULL,
    category TEXT NOT NULL,
    source_object_id TEXT NOT NULL,
    reason TEXT NOT NULL,
    what_to_do TEXT NOT NULL,
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL,
    resolved_by TEXT,
    resolved_at TEXT,
    -- Why the user resolved it (required on Resolve); null when Execute closed it.
    resolution_note TEXT,

    CONSTRAINT fk_migration_follow_up_wave
        FOREIGN KEY (wave_id) REFERENCES migration_wave (id)
        ON DELETE CASCADE
) STRICT;
CREATE UNIQUE INDEX IF NOT EXISTS uq_migration_follow_up ON migration_follow_up (wave_id, module, category, source_object_id, reason);

-- A time-limited lease on one scope of one module, so two Executes can't run
-- the same scope at once (used from W-7). Cleared on startup (§8.3).
-- scope_key: BG id or 'bgId/envId'.
CREATE TABLE IF NOT EXISTS migration_lock (
    source_org_id TEXT NOT NULL,
    module TEXT NOT NULL,
    scope_key TEXT NOT NULL,
    holder TEXT NOT NULL,
    acquired_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,

    PRIMARY KEY (source_org_id, module, scope_key)
) STRICT;

-- ---------------------------------------------------------------------------
-- Run logs (RUN_LOGS_PLAN.md §2.2). One migration_log_run per login session
-- (kind 'session': login and the lines logged outside a run), and one per Sync,
-- Plan or Execute started from the workspace, linked to its login session by
-- session_id. Entries are redacted in main before they are written. Nothing
-- deletes or overwrites these rows.
-- kind: sync | plan | execute | session.
-- status: running | succeeded | partial | failed | stopped (Stop pressed) | aborted.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS migration_log_run (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    wave_id INTEGER,
    session_id INTEGER,
    module TEXT NOT NULL,
    kind TEXT NOT NULL,
    scope_label TEXT,
    run_id INTEGER,
    plan_id INTEGER,
    source_org_id TEXT,
    target_org_id TEXT,
    started_by TEXT NOT NULL,
    started_at TEXT NOT NULL,
    finished_at TEXT,
    status TEXT NOT NULL DEFAULT 'running',
    entry_count INTEGER NOT NULL DEFAULT 0,
    error_count INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE INDEX IF NOT EXISTS idx_log_run_wave ON migration_log_run (wave_id, module, started_at);
CREATE INDEX IF NOT EXISTS idx_log_run_kind ON migration_log_run (kind, started_at);
CREATE INDEX IF NOT EXISTS idx_log_run_run ON migration_log_run (run_id);
CREATE INDEX IF NOT EXISTS idx_log_run_session ON migration_log_run (session_id, started_at);

-- One log line. A message over 8 000 chars (or an error body over 1 000)
-- continues in the next rows: part 2..parts, same ts and step.
CREATE TABLE IF NOT EXISTS migration_log_entry (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    log_run_id INTEGER NOT NULL,
    ts TEXT NOT NULL,
    level TEXT NOT NULL,
    org_label TEXT,
    method TEXT,
    path TEXT,
    http_status INTEGER,
    duration_ms INTEGER,
    retries INTEGER,
    plan_seq INTEGER,
    category TEXT,
    source_object_id TEXT,
    part INTEGER NOT NULL DEFAULT 1,
    parts INTEGER NOT NULL DEFAULT 1,
    message TEXT NOT NULL,

    CONSTRAINT fk_log_entry_run
        FOREIGN KEY (log_run_id) REFERENCES migration_log_run (id)
        ON DELETE CASCADE
) STRICT;
CREATE INDEX IF NOT EXISTS idx_log_entry_run ON migration_log_entry (log_run_id, id);
CREATE INDEX IF NOT EXISTS idx_log_entry_level ON migration_log_entry (log_run_id, level);
CREATE INDEX IF NOT EXISTS idx_log_entry_step ON migration_log_entry (log_run_id, plan_seq);

-- Every change to a follow-up. event: raised | updated | reopened | resolved.
-- run_id: the Execute run that raised or changed it, if any.
CREATE TABLE IF NOT EXISTS migration_follow_up_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    follow_up_id INTEGER NOT NULL,
    run_id INTEGER,
    event TEXT NOT NULL,
    what_to_do TEXT NOT NULL,
    actor TEXT NOT NULL,
    -- The user's reason, for a resolve done by hand.
    note TEXT,
    at TEXT NOT NULL,

    CONSTRAINT fk_follow_up_history
        FOREIGN KEY (follow_up_id) REFERENCES migration_follow_up (id)
        ON DELETE CASCADE
) STRICT;
CREATE INDEX IF NOT EXISTS idx_follow_up_history ON migration_follow_up_history (follow_up_id, at);

-- A wave's destination choices for one module's plan (§9.1 W7-4): the
-- defaults (object_key '') and per-object overrides, e.g. a Runtime Manager
-- app's target name, space, runtime version, size and plain property
-- overrides. Never secrets: protected property values stay in main's memory.
CREATE TABLE IF NOT EXISTS migration_plan_options (
    wave_id INTEGER NOT NULL,
    module TEXT NOT NULL,
    object_key TEXT NOT NULL,
    options_json TEXT NOT NULL CHECK (json_valid(options_json)),
    updated_by TEXT NOT NULL,
    updated_at TEXT NOT NULL,

    PRIMARY KEY (wave_id, module, object_key),
    CONSTRAINT fk_plan_options_wave
        FOREIGN KEY (wave_id) REFERENCES migration_wave (id)
        ON DELETE CASCADE
) STRICT;

-- ---------------------------------------------------------------------------
-- v_catalog  (§6.3) — Access Management's typed tables, both sides, in the
-- catalog_objects shape, plus catalog_objects itself for the other modules
-- (Exchange from W-5; not the 'structure' tree), so the asset table queries
-- one place without the data being copied. org_id is that side's root org: for source rows it is
-- the first of the owning BG's parent_organization_ids (root first), or the
-- BG itself when it is the root. fetched_at is NULL here — freshness comes
-- from catalog_refresh. No secret columns exist to project.
-- JSON columns passed to json_object go through json() so they nest as
-- arrays, not as quoted strings.
-- Recreate this view in any migration that changes one of its 15 tables.
-- ---------------------------------------------------------------------------
DROP VIEW IF EXISTS v_catalog;
CREATE VIEW v_catalog AS
    SELECT 'source' AS org_role,
           COALESCE(b.parent_organization_ids ->> '$[0]', b.id) AS org_id,
           'access_management' AS module,
           'business_groups' AS category,
           b.id AS object_id,
           b.id AS bg_id,
           NULL AS env_id,
           b.parent_organization_ids ->> '$[#-1]' AS parent_object_id,
           b.name AS name,
           lower(b.name) AS natural_key,
           json_object('org_type', b.org_type) AS summary_json,
           NULL AS payload_json, NULL AS fetched_at
      FROM business_groups b
    UNION ALL
    SELECT 'source', COALESCE(b.parent_organization_ids ->> '$[0]', b.id),
           'access_management', 'environments', e.id, e.organization_id, e.id, e.organization_id,
           e.name, lower(e.name), json_object('type', e.type), NULL, NULL
      FROM environments e JOIN business_groups b ON b.id = e.organization_id
    UNION ALL
    SELECT 'source', COALESCE(b.parent_organization_ids ->> '$[0]', b.id),
           'access_management', 'teams', t.team_id, t.org_id, NULL, t.org_id,
           t.team_name, lower(t.team_name), json_object('team_type', t.team_type), NULL, NULL
      FROM teams t JOIN business_groups b ON b.id = t.org_id
    UNION ALL
    SELECT 'source', COALESCE(b.parent_organization_ids ->> '$[0]', b.id),
           'access_management', 'users', u.id, u.organization_id, NULL, u.organization_id,
           u.username, lower(u.email),
           json_object('email', u.email, 'first_name', u.first_name, 'last_name', u.last_name), NULL, NULL
      FROM users u JOIN business_groups b ON b.id = u.organization_id
    UNION ALL
    SELECT 'source', COALESCE(b.parent_organization_ids ->> '$[0]', b.id),
           'access_management', 'connected_apps', c.client_id, c.org_id, NULL, c.org_id,
           c.client_name, lower(c.client_name), json_object('grant_types', json(c.grant_types)), NULL, NULL
      FROM connected_apps c JOIN business_groups b ON b.id = c.org_id
    UNION ALL
    SELECT 'source', COALESCE(b.parent_organization_ids ->> '$[0]', b.id),
           'access_management', 'role_groups', r.role_group_id, r.org_id, NULL, r.org_id,
           r.name, lower(r.name), NULL, NULL, NULL
      FROM role_groups r JOIN business_groups b ON b.id = r.org_id
    UNION ALL
    SELECT 'source', COALESCE(b.parent_organization_ids ->> '$[0]', b.id),
           'access_management', 'trusted_domains', d.id, d.org_id, NULL, d.org_id,
           d.name, lower(d.name), json_object('source', d.source), NULL, NULL
      FROM trusted_domains d JOIN business_groups b ON b.id = d.org_id
    UNION ALL
    SELECT 'target', b.target_org_id, 'access_management', 'business_groups', b.id, b.id, NULL,
           b.parent_organization_ids ->> '$[#-1]',
           b.name, lower(b.name), json_object('org_type', b.org_type), NULL, NULL
      FROM target_business_groups b
    UNION ALL
    SELECT 'target', e.target_org_id, 'access_management', 'environments', e.id, e.organization_id, e.id,
           e.organization_id, e.name, lower(e.name), json_object('type', e.type), NULL, NULL
      FROM target_environments e
    UNION ALL
    SELECT 'target', t.target_org_id, 'access_management', 'teams', t.team_id, t.org_id, NULL, t.org_id,
           t.team_name, lower(t.team_name), json_object('team_type', t.team_type), NULL, NULL
      FROM target_teams t
    UNION ALL
    SELECT 'target', u.target_org_id, 'access_management', 'users', u.id, u.organization_id, NULL,
           u.organization_id, u.username, lower(u.email),
           json_object('email', u.email, 'first_name', u.first_name, 'last_name', u.last_name), NULL, NULL
      FROM target_users u
    UNION ALL
    SELECT 'target', c.target_org_id, 'access_management', 'connected_apps', c.client_id, c.org_id, NULL,
           c.org_id, c.client_name, lower(c.client_name), json_object('grant_types', json(c.grant_types)), NULL, NULL
      FROM target_connected_apps c
    UNION ALL
    SELECT 'target', r.target_org_id, 'access_management', 'role_groups', r.role_group_id, r.org_id, NULL,
           r.org_id, r.name, lower(r.name), NULL, NULL, NULL
      FROM target_role_groups r
    UNION ALL
    SELECT 'target', d.target_org_id, 'access_management', 'trusted_domains', d.id, d.org_id, NULL, d.org_id,
           d.name, lower(d.name), json_object('source', d.source), NULL, NULL
      FROM target_trusted_domains d
    UNION ALL
    SELECT o.org_role, o.org_id, o.module, o.category, o.object_id, o.bg_id, o.env_id, o.parent_object_id,
           o.name, o.natural_key, o.summary_json, o.payload_json, o.fetched_at
      FROM catalog_objects o
     WHERE o.module <> 'structure';
