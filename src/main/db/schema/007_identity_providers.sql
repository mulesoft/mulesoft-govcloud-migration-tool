-- Copyright (c) 2026, Salesforce, Inc.
-- SPDX-License-Identifier: Apache-2.0
-- For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0

-- Schema version 7 (USER_ONBOARDING_PLAN.md P3). Each org's identity providers as the Users sync read them, and the
-- links between a source and a target provider set by hand on Discover. Providers with the same name are linked
-- without a row in identity_provider_link; a row there always wins. target_provider_id NULL = "Not in target".
CREATE TABLE IF NOT EXISTS identity_providers (
    org_role TEXT NOT NULL CHECK (org_role IN ('source', 'target')),
    org_id TEXT NOT NULL,
    provider_id TEXT NOT NULL,
    name TEXT NOT NULL COLLATE NOCASE,
    type TEXT,
    synced_at TEXT NOT NULL,

    PRIMARY KEY (org_role, org_id, provider_id)
) STRICT;

CREATE TABLE IF NOT EXISTS identity_provider_link (
    source_org_id TEXT NOT NULL,
    target_org_id TEXT NOT NULL,
    source_provider_id TEXT NOT NULL,
    source_provider_name TEXT NOT NULL,
    target_provider_id TEXT,
    target_provider_name TEXT,
    linked_by TEXT NOT NULL,
    linked_at TEXT NOT NULL,

    PRIMARY KEY (source_org_id, target_org_id, source_provider_id)
) STRICT;
