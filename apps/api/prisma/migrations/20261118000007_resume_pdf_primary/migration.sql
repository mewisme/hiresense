BEGIN;

-- Remote resume extraction now sends the uploaded PDF and grounds quotes with
-- whitespace-tolerant source mapping. That changes parser semantics, so it runs
-- under a NEW immutable pipeline identity. Source rows and historical runs are
-- never updated or retargeted; nothing is reparsed here. A missing source or a
-- code collision aborts the whole migration.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.ai_pipeline_versions
    WHERE code = 'resume-parser-v4.0' AND pipeline_type = 'RESUME_PARSER'
  ) THEN
    RAISE EXCEPTION 'Source pipeline resume-parser-v4.0 is required';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.ai_pipeline_versions
    WHERE code = 'resume-parser-v4.1'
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
  'resume-parser-v4.1',
  'RESUME_PARSER',
  '4.1.0',
  config || jsonb_build_object(
    'resumeInputFormat', 'pdf',
    'resumePromptVersion', 'resume-api-document-v4',
    'resumeGroundingVersion', 'pdf-whitespace-v1'
  ),
  true
FROM public.ai_pipeline_versions
WHERE code = 'resume-parser-v4.0'
  AND pipeline_type = 'RESUME_PARSER';

COMMIT;
