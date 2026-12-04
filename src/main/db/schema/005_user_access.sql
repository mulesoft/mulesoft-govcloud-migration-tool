-- Copyright (c) 2026, Salesforce, Inc.
-- SPDX-License-Identifier: Apache-2.0
-- For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0

-- Schema version 5. A source user's identity provider profiles, teams and role
-- groups, as the Users sync read them (USER_ONBOARDING_PLAN.md P1). Written by
-- reconcile; read by the "users not in target" CSV. NULL until the next sync.
ALTER TABLE users ADD COLUMN access_json TEXT CHECK (access_json IS NULL OR json_valid(access_json));
