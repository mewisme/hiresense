BEGIN;

-- Resume.name stays the effective display name. A custom name always wins;
-- otherwise the model-suggested name of the current version; otherwise a
-- filename-derived temporary name (resolved by the application).
ALTER TABLE public.resumes
  ADD COLUMN suggested_name varchar(120),
  -- Existing rows are backfilled as custom: whether a historical name was typed
  -- by the user cannot be known, so none of them is ever renamed automatically.
  ADD COLUMN name_is_custom boolean NOT NULL DEFAULT true;

ALTER TABLE public.resumes
  ALTER COLUMN name_is_custom SET DEFAULT false;

-- The parser now asks the model for a CV label (resume-api-document-v5), which
-- changes the extraction contract, so it runs under a NEW immutable pipeline
-- identity. Historical pipelines and runs are not touched and nothing is
-- reparsed. A missing source or a code collision aborts the migration.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.ai_pipeline_versions
    WHERE code = 'resume-parser-v4.1' AND pipeline_type = 'RESUME_PARSER'
  ) THEN
    RAISE EXCEPTION 'Source pipeline resume-parser-v4.1 is required';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.ai_pipeline_versions
    WHERE code = 'resume-parser-v4.2'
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
  'resume-parser-v4.2',
  'RESUME_PARSER',
  '4.2.0',
  config || jsonb_build_object(
    'resumePromptVersion', 'resume-api-document-v5',
    'resumeNamingVersion', 'cv-title-v1'
  ),
  true
FROM public.ai_pipeline_versions
WHERE code = 'resume-parser-v4.1'
  AND pipeline_type = 'RESUME_PARSER';

COMMIT;
