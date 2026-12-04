-- An Execute step's full account (StepDetails), shown in its drawer: what it added, what it left to do and why.
ALTER TABLE migration_run_item ADD COLUMN details_json TEXT CHECK (details_json IS NULL OR json_valid(details_json));
