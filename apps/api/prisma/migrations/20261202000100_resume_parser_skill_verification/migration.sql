BEGIN;

-- Recognized resume skills are now checked against their source excerpt by a
-- System One verifier (skill-claim-v1) and unsupported claims are dropped. That
-- changes the parser output contract, so it runs under a NEW immutable pipeline
-- identity. Historical pipelines and runs are not touched and nothing is
-- reparsed. A missing source or a code collision aborts the migration.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.ai_pipeline_versions
    WHERE code = 'resume-parser-v4.2' AND pipeline_type = 'RESUME_PARSER'
  ) THEN
    RAISE EXCEPTION 'Source pipeline resume-parser-v4.2 is required';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.ai_pipeline_versions
    WHERE code = 'resume-parser-v4.3'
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
  'resume-parser-v4.3',
  'RESUME_PARSER',
  '4.3.0',
  config || jsonb_build_object('skillVerificationVersion', 'skill-claim-v1'),
  true
FROM public.ai_pipeline_versions
WHERE code = 'resume-parser-v4.2'
  AND pipeline_type = 'RESUME_PARSER';

COMMIT;
