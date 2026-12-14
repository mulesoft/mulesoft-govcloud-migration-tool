-- Copyright (c) 2026, Salesforce, Inc.
-- SPDX-License-Identifier: Apache-2.0
-- For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0

-- Schema version 8 (USER_ONBOARDING_PLAN.md P4). A target user's identity provider profiles, teams and role groups,
-- as the Users sync read them (same shape as users.access_json), for matching on email + identity provider.
ALTER TABLE target_users ADD COLUMN access_json TEXT CHECK (access_json IS NULL OR json_valid(access_json));

-- A user mapping's match as the last Users sync worked it out (UserMatchInfo): the source user's identity providers,
-- the target users with the same email, the one matched and how. NULL for other categories.
ALTER TABLE object_migration_mapping ADD COLUMN match_json TEXT CHECK (match_json IS NULL OR json_valid(match_json));

-- The target user chosen by hand on Discover for a source user. It wins over the automatic match on every sync, until
-- cleared or the target user is gone. target_user_id NULL = "None of these". One target user per source user.
CREATE TABLE IF NOT EXISTS user_target_pick (
    source_org_id TEXT NOT NULL,
    target_org_id TEXT NOT NULL,
    source_user_id TEXT NOT NULL,
    target_user_id TEXT,
    target_username TEXT,
    picked_by TEXT NOT NULL,
    picked_at TEXT NOT NULL,

    PRIMARY KEY (source_org_id, target_org_id, source_user_id)
) STRICT;
CREATE UNIQUE INDEX IF NOT EXISTS uq_user_target_pick_target
    ON user_target_pick (source_org_id, target_org_id, target_user_id) WHERE target_user_id IS NOT NULL;
