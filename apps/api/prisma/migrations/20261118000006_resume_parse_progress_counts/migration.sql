-- How many items each finished AI analysis part found (e.g. {"EXPERIENCE": 2}),
-- shown as streaming progress details while the run is PROCESSING. Cosmetic.
ALTER TABLE resume_parse_runs
  ADD COLUMN IF NOT EXISTS progress_counts jsonb NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE resume_parse_runs
  DROP CONSTRAINT IF EXISTS resume_parse_runs_progress_counts_chk;

ALTER TABLE resume_parse_runs
  ADD CONSTRAINT resume_parse_runs_progress_counts_chk CHECK (
    jsonb_typeof(progress_counts) = 'object'
  );
