ALTER TABLE resume_parse_runs
  ADD COLUMN IF NOT EXISTS progress_stage text,
  ADD COLUMN IF NOT EXISTS progress_percent smallint;

ALTER TABLE resume_parse_runs
  DROP CONSTRAINT IF EXISTS resume_parse_runs_progress_chk;

ALTER TABLE resume_parse_runs
  ADD CONSTRAINT resume_parse_runs_progress_chk CHECK (
    (progress_stage IS NULL AND progress_percent IS NULL)
    OR (
      progress_stage IN ('READING', 'ANALYZING', 'SAVING')
      AND progress_percent BETWEEN 0 AND 100
    )
  );
