BEGIN;

ALTER TABLE public.application_match_runs
  ADD COLUMN claim_token uuid,
  ADD COLUMN heartbeat_at timestamptz(6);

CREATE INDEX application_match_runs_status_heartbeat_idx
  ON public.application_match_runs (status, heartbeat_at);

DROP INDEX IF EXISTS public.applications_job_version_job_uq;

UPDATE public.application_match_runs
SET idempotency_key = 'application-match-v2:'
    || application_id::text || ':' || job_version_id::text || ':'
    || resume_parse_run_id::text || ':' || pipeline_version_id::text
WHERE idempotency_key IS NOT NULL;

UPDATE public.users
SET avatar_url = '/api/account/avatar?v=' || md5(avatar_file_object_id::text)
WHERE avatar_file_object_id IS NOT NULL;

COMMIT;
