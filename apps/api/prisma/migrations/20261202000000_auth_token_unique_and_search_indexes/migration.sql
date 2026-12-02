BEGIN;

-- 1. auth_tokens (token_type, token_hash) must be unique: every token lookup is by hash.
--    Only duplicates that are already unusable (consumed or expired) are removed, keeping
--    the best row per pair (usable first, then newest). A duplicate that is still usable
--    aborts the migration so an operator can decide which token survives.
WITH ranked AS (
  SELECT
    id,
    (consumed_at IS NOT NULL OR expires_at <= NOW()) AS unusable,
    ROW_NUMBER() OVER (
      PARTITION BY token_type, token_hash
      ORDER BY (consumed_at IS NULL AND expires_at > NOW()) DESC, id DESC
    ) AS keep_rank
  FROM public.auth_tokens
)
DELETE FROM public.auth_tokens
WHERE id IN (SELECT id FROM ranked WHERE keep_rank > 1 AND unusable);

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.auth_tokens
    GROUP BY token_type, token_hash
    HAVING COUNT(*) > 1
  ) THEN
    RAISE EXCEPTION
      'auth_tokens has duplicate usable (token_type, token_hash) rows; resolve them manually before migrating';
  END IF;
END $$;

CREATE UNIQUE INDEX auth_tokens_type_hash_uq
  ON public.auth_tokens (token_type, token_hash);

-- 2. Foreign-key columns of applications that deletes/joins hit without a supporting index.
--    Plain (blocking) CREATE INDEX is deliberate: the migration runs in one transaction
--    and the table is small enough that the write lock is brief.
CREATE INDEX IF NOT EXISTS applications_job_version_id_idx
  ON public.applications (job_version_id);
CREATE INDEX IF NOT EXISTS applications_resume_version_id_idx
  ON public.applications (resume_version_id);
CREATE INDEX IF NOT EXISTS applications_current_match_run_id_idx
  ON public.applications (current_match_run_id);
CREATE INDEX IF NOT EXISTS applications_current_stage_id_idx
  ON public.applications (current_stage_id);

-- 3. Public job search matches q against summary and description with ILIKE '%q%'
--    (public-jobs-sql.ts, job-versions.repository.ts); trigram indexes keep recall
--    without sequential scans. title already has job_versions_title_trgm_idx.
CREATE INDEX IF NOT EXISTS job_versions_summary_trgm_idx
  ON public.job_versions USING gin (summary public.gin_trgm_ops);
CREATE INDEX IF NOT EXISTS job_versions_description_trgm_idx
  ON public.job_versions USING gin (description public.gin_trgm_ops);

COMMIT;
