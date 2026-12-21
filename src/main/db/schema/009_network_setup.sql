-- Copyright (c) 2026, Salesforce, Inc.
-- SPDX-License-Identifier: Apache-2.0
-- For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0

-- Schema version 9 (NETWORK_GUIDED_SETUP_PLAN.md §3). Network Configurations' Set up: one row per wave, network object
-- and step. inputs_json holds the target values typed in (a space name, a CIDR block; never secrets), result_json the
-- last Check (NetworkCheckResult). status: open, done (the Check matched) or moved_on (a comment saved instead).
CREATE TABLE IF NOT EXISTS network_setup_step (
    wave_id INTEGER NOT NULL,
    object_key TEXT NOT NULL,
    step TEXT NOT NULL,
    inputs_json TEXT NOT NULL CHECK (json_valid(inputs_json)),
    status TEXT NOT NULL CHECK (status IN ('open', 'done', 'moved_on')),
    result_json TEXT CHECK (result_json IS NULL OR json_valid(result_json)),
    comment TEXT,
    checked_at TEXT,
    updated_by TEXT NOT NULL,
    updated_at TEXT NOT NULL,

    PRIMARY KEY (wave_id, object_key, step),
    CONSTRAINT fk_network_setup_wave
        FOREIGN KEY (wave_id) REFERENCES migration_wave (id)
        ON DELETE CASCADE
) STRICT;
