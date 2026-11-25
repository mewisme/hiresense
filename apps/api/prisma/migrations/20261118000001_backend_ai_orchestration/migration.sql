BEGIN;

-- AI orchestration moves from the Python service into the backend/worker, so
-- resume parsing and job intelligence run under NEW immutable pipeline
-- identities. Source rows and historical runs are never updated or retargeted;
-- nothing is reparsed or rescored here. A missing source configuration or a
-- code collision aborts the whole migration.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.ai_pipeline_versions
    WHERE code = 'resume-parser-v3.0' AND pipeline_type = 'RESUME_PARSER'
  ) THEN
    RAISE EXCEPTION 'Source pipeline resume-parser-v3.0 is required';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.ai_pipeline_versions
    WHERE code = 'job-intelligence-v1.1' AND pipeline_type = 'JOB_PARSER'
  ) THEN
    RAISE EXCEPTION 'Source pipeline job-intelligence-v1.1 is required';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.ai_pipeline_versions
    WHERE code IN ('resume-parser-v4.0', 'job-intelligence-v2.0')
  ) THEN
    RAISE EXCEPTION 'Target pipeline code already exists';
  END IF;
END
$$;

INSERT INTO public.ai_pipeline_versions (
  code,
  pipeline_type,
  semantic_version,
  config,
  is_active
)
SELECT
  'resume-parser-v4.0',
  'RESUME_PARSER',
  '4.0.0',
  config || jsonb_build_object('processingEngine', 'backend-ts-v1'),
  true
FROM public.ai_pipeline_versions
WHERE code = 'resume-parser-v3.0'
  AND pipeline_type = 'RESUME_PARSER';

INSERT INTO public.ai_pipeline_versions (
  code,
  pipeline_type,
  semantic_version,
  config,
  is_active
)
SELECT
  'job-intelligence-v2.0',
  'JOB_PARSER',
  '2.0.0',
  config || jsonb_build_object('processingEngine', 'backend-ts-v1'),
  true
FROM public.ai_pipeline_versions
WHERE code = 'job-intelligence-v1.1'
  AND pipeline_type = 'JOB_PARSER';

COMMIT;
