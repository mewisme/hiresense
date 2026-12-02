BEGIN;

-- Additive only: workers that predate claim fencing keep working on these
-- tables (the columns are nullable and no constraint depends on them).
-- Drain/stop old workers before the new binary processes runs.
ALTER TABLE public.resume_parse_runs
  ADD COLUMN claim_token uuid,
  ADD COLUMN heartbeat_at timestamptz(6);

ALTER TABLE public.job_intelligence_runs
  ADD COLUMN claim_token uuid,
  ADD COLUMN heartbeat_at timestamptz(6);

CREATE INDEX resume_parse_runs_status_heartbeat_idx
  ON public.resume_parse_runs (status, heartbeat_at);

CREATE INDEX job_intelligence_runs_status_heartbeat_idx
  ON public.job_intelligence_runs (status, heartbeat_at);

COMMIT;
