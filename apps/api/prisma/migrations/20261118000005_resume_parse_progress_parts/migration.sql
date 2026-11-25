-- Which AI analysis parts of a CV have finished while the run is PROCESSING.
-- Cosmetic (product progress UI); only meaningful together with progress_stage.
ALTER TABLE resume_parse_runs
  ADD COLUMN IF NOT EXISTS progress_parts text[] NOT NULL DEFAULT '{}';

ALTER TABLE resume_parse_runs
  DROP CONSTRAINT IF EXISTS resume_parse_runs_progress_parts_chk;

ALTER TABLE resume_parse_runs
  ADD CONSTRAINT resume_parse_runs_progress_parts_chk CHECK (
    progress_parts <@ ARRAY['STRUCTURE', 'EXPERIENCE', 'SKILLS', 'PROFILE', 'EXTRA']::text[]
  );
