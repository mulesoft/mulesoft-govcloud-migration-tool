-- Copyright (c) 2026, Salesforce, Inc.
-- SPDX-License-Identifier: Apache-2.0
-- For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0

-- An Execute step's full account (StepDetails), shown in its drawer: what it added, what it left to do and why.
ALTER TABLE migration_run_item ADD COLUMN details_json TEXT CHECK (details_json IS NULL OR json_valid(details_json));
