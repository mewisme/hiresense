BEGIN;

-- Hybrid formula v3 stops counting requirement-less components (experience /
-- education NOT_REQUIRED, exact skills with zero requirement weight) as a free
-- 100 and renormalizes over the remaining components. That changes scoring
-- behavior, so it runs under a NEW immutable pipeline identity
-- (matching-hybrid-v3). Historical v2 runs keep their pipeline row, score and
-- components untouched and stay readable; nothing is rescored or backfilled
-- here. Applications whose current run belongs to v2 are re-analyzed by the
-- existing missing-hybrid-run reconciler. A missing source configuration or a
-- code collision aborts the whole migration instead of mutating a row.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.ai_pipeline_versions
    WHERE code = 'matching-hybrid-v2' AND pipeline_type = 'MATCHING'
  ) THEN
    RAISE EXCEPTION 'Source pipeline matching-hybrid-v2 is required';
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
  'matching-hybrid-v3',
  'MATCHING',
  '3.0.0',
  config || jsonb_build_object(
    'formulaVersion', 'hybrid-weighted-components-v3',
    'notRequiredPolicy', 'exclude-from-overall'
  ),
  true
FROM public.ai_pipeline_versions
WHERE code = 'matching-hybrid-v2'
  AND pipeline_type = 'MATCHING';

UPDATE public.ai_pipeline_versions
SET is_active = false
WHERE code = 'matching-hybrid-v2'
  AND pipeline_type = 'MATCHING';

COMMIT;
