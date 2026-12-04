-- Copyright (c) 2026, Salesforce, Inc.
-- SPDX-License-Identifier: Apache-2.0
-- For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0

-- Schema version 4. Each follow-up carries the Discover row it shows on (F12):
-- the object's own row ('self'), the object it belongs to ('parent': an API
-- instance's policy, tier or contract; an MQ exchange's binding), or none
-- ('none': run-level follow-ups). Follow-up ids are plan step keys, which
-- differ from Discover's ids. Written by main when the follow-up is raised;
-- rows from earlier versions are filled in at startup (discover_link NULL).
ALTER TABLE migration_follow_up ADD COLUMN discover_category TEXT;
ALTER TABLE migration_follow_up ADD COLUMN discover_object_id TEXT;
ALTER TABLE migration_follow_up ADD COLUMN discover_link TEXT;
CREATE INDEX IF NOT EXISTS idx_migration_follow_up_discover ON migration_follow_up (module, discover_category, discover_object_id);
