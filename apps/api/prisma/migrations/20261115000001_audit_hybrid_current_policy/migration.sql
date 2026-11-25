BEGIN;

-- Only the hybrid pipeline may be an application's current match result.
-- Applications currently pointing to a baseline/semantic run are moved to the
-- newest compatible successful hybrid run (same pinned job version and latest
-- successful parse), or to NULL when none exists. History is preserved.
UPDATE public.applications AS a
SET current_match_run_id = (
  SELECT r.id
  FROM public.application_match_runs AS r
  JOIN public.ai_pipeline_versions AS p ON p.id = r.pipeline_version_id
  WHERE r.application_id = a.id
    AND r.status = 'SUCCEEDED'
    AND p.code = 'matching-hybrid-v2'
    AND p.pipeline_type = 'MATCHING'
    AND p.is_active
    AND r.job_version_id = a.job_version_id
    AND r.resume_parse_run_id = (
      SELECT rp.id
      FROM public.resume_parse_runs AS rp
      WHERE rp.resume_version_id = a.resume_version_id
        AND rp.status = 'SUCCEEDED'
      ORDER BY rp.created_at DESC, rp.id DESC
      LIMIT 1
    )
  ORDER BY r.created_at DESC, r.id DESC
  LIMIT 1
)
WHERE a.current_match_run_id IN (
  SELECT cr.id
  FROM public.application_match_runs AS cr
  JOIN public.ai_pipeline_versions AS cp ON cp.id = cr.pipeline_version_id
  WHERE cp.code <> 'matching-hybrid-v2'
);

COMMIT;
