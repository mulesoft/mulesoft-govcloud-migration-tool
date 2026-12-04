-- Copyright (c) 2026, Salesforce, Inc.
-- SPDX-License-Identifier: Apache-2.0
-- For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0

-- Schema version 3. The Exchange tab no longer lists API groups (category
-- 'api-group'): API Manager migrates them, and creating the group instance
-- there creates its Exchange asset. Drop what earlier syncs and waves kept for
-- them, so old waves don't plan them as blocked. API Manager's own API groups
-- (module 'api_manager', category 'api_group') are not touched. A follow-up's
-- history goes with it (ON DELETE CASCADE).
DELETE FROM catalog_objects WHERE module = 'exchange' AND category = 'api-group';
DELETE FROM migration_selection WHERE module = 'exchange' AND category = 'api-group';
DELETE FROM migration_follow_up WHERE module = 'exchange' AND category = 'api-group';
DELETE FROM object_migration_mapping WHERE (module = 'exchange' OR phase = 'exchange') AND category = 'api-group';
