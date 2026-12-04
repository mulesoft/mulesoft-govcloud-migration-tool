-- Copyright (c) 2026, Salesforce, Inc.
-- SPDX-License-Identifier: Apache-2.0
-- For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0

-- Schema version 2 (SQLITE_MIGRATION_PLAN.md §7.1, S-4 perf pass).
-- A log is read in time order: the viewer's pages and the export's keyset
-- pages (ORDER BY ts, id over part-1 rows). Without this index each page
-- sorted the whole log. The reads bound ts from below by the log's start
-- (logRuns.ts), so older logs aren't walked; log_run_id and level are in the
-- index so the counts and the level filter don't read the table.
CREATE INDEX IF NOT EXISTS idx_log_entry_time ON migration_log_entry (ts, id, log_run_id, level) WHERE part = 1;
