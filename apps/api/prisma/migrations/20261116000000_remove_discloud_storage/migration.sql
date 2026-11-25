BEGIN;

-- The DisCloud storage provider is removed. Every row derived from a file
-- stored through it (seed data) is deleted, children before parents, and the
-- Discord chunk bookkeeping tables are dropped. Rows of any other provider are
-- never touched, and no statement here relies on CASCADE shortcuts beyond the
-- ON DELETE CASCADE foreign keys that already exist in the schema.
CREATE TEMP TABLE _dc_files ON COMMIT DROP AS
SELECT id
FROM public.file_objects
WHERE upper(storage_provider) = 'DISCLOUD';

CREATE TEMP TABLE _dc_versions ON COMMIT DROP AS
SELECT id, resume_id
FROM public.resume_versions
WHERE file_object_id IN (SELECT id FROM _dc_files);

CREATE TEMP TABLE _dc_runs ON COMMIT DROP AS
SELECT id
FROM public.resume_parse_runs
WHERE resume_version_id IN (SELECT id FROM _dc_versions);

CREATE TEMP TABLE _dc_apps ON COMMIT DROP AS
SELECT id
FROM public.applications
WHERE resume_version_id IN (SELECT id FROM _dc_versions);

UPDATE public.users
SET avatar_file_object_id = NULL,
    avatar_url = NULL
WHERE avatar_file_object_id IN (SELECT id FROM _dc_files);

-- Recommendation items cascade from their run.
DELETE FROM public.candidate_job_recommendation_runs
WHERE resume_version_id IN (SELECT id FROM _dc_versions)
   OR resume_parse_run_id IN (SELECT id FROM _dc_runs);

UPDATE public.applications
SET current_match_run_id = NULL
WHERE id IN (SELECT id FROM _dc_apps)
   OR current_match_run_id IN (
     SELECT id
     FROM public.application_match_runs
     WHERE resume_parse_run_id IN (SELECT id FROM _dc_runs)
   );

-- Skill results and score components cascade from the match run.
DELETE FROM public.application_match_runs
WHERE resume_parse_run_id IN (SELECT id FROM _dc_runs)
   OR application_id IN (SELECT id FROM _dc_apps);

-- Stage history, interviews and views cascade; notification events SET NULL.
DELETE FROM public.applications
WHERE id IN (SELECT id FROM _dc_apps);

UPDATE public.resumes
SET current_version_id = NULL
WHERE id IN (SELECT resume_id FROM _dc_versions);

-- Skills, experiences, educations and embeddings cascade from the parse run.
DELETE FROM public.resume_parse_runs
WHERE id IN (SELECT id FROM _dc_runs);

DELETE FROM public.resume_versions
WHERE id IN (SELECT id FROM _dc_versions);

DELETE FROM public.resumes r
WHERE r.id IN (SELECT resume_id FROM _dc_versions)
  AND NOT EXISTS (
    SELECT 1 FROM public.resume_versions v WHERE v.resume_id = r.id
  );

DELETE FROM public.file_objects
WHERE id IN (SELECT id FROM _dc_files);

DROP TABLE public.discord_file_parts;
DROP TABLE public.discord_storage_chunks;

COMMIT;
