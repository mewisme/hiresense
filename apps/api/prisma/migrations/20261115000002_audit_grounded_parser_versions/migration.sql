BEGIN;

-- Grounded resume intelligence and boundary-aware job parsing change parser
-- behavior, so they run under NEW immutable pipeline identities. Historical
-- runs keep their original pipeline rows and results; nothing is retargeted,
-- upserted or backfilled. A missing source configuration or a code collision
-- aborts the whole migration instead of mutating an existing row.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.ai_pipeline_versions
    WHERE code = 'resume-parser-v2.0' AND pipeline_type = 'RESUME_PARSER'
  ) THEN
    RAISE EXCEPTION 'Source pipeline resume-parser-v2.0 is required';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.ai_pipeline_versions
    WHERE code = 'job-intelligence-v1.0' AND pipeline_type = 'JOB_PARSER'
  ) THEN
    RAISE EXCEPTION 'Source pipeline job-intelligence-v1.0 is required';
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
  'resume-parser-v2.1',
  'RESUME_PARSER',
  '2.1.0',
  config,
  true
FROM public.ai_pipeline_versions
WHERE code = 'resume-parser-v2.0'
  AND pipeline_type = 'RESUME_PARSER';

INSERT INTO public.ai_pipeline_versions (
  code,
  pipeline_type,
  semantic_version,
  config,
  is_active
)
SELECT
  'job-intelligence-v1.1',
  'JOB_PARSER',
  '1.1.0',
  config,
  true
FROM public.ai_pipeline_versions
WHERE code = 'job-intelligence-v1.0'
  AND pipeline_type = 'JOB_PARSER';

COMMIT;
