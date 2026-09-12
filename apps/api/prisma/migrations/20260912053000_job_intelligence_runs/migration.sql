CREATE TABLE "job_intelligence_runs" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "job_version_id" UUID NOT NULL,
    "pipeline_version_id" UUID NOT NULL,
    "requested_by_user_id" UUID NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "source_snapshot" JSONB NOT NULL,
    "source_hash" VARCHAR(64) NOT NULL,
    "dictionary_hash" VARCHAR(64) NOT NULL,
    "raw_output" JSONB,
    "detected_language" TEXT,
    "warnings" JSONB,
    "started_at" TIMESTAMPTZ(6),
    "completed_at" TIMESTAMPTZ(6),
    "error_code" TEXT,
    "error_message" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "job_intelligence_runs_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "job_intelligence_runs_version_created_idx"
  ON "job_intelligence_runs"("job_version_id", "created_at" DESC);

CREATE INDEX "job_intelligence_runs_pipeline_created_idx"
  ON "job_intelligence_runs"("pipeline_version_id", "created_at" DESC);

ALTER TABLE "job_intelligence_runs"
  ADD CONSTRAINT "job_intelligence_runs_job_version_id_fk"
    FOREIGN KEY ("job_version_id") REFERENCES "job_versions"("id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "job_intelligence_runs_pipeline_version_id_fk"
    FOREIGN KEY ("pipeline_version_id") REFERENCES "ai_pipeline_versions"("id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "job_intelligence_runs_requested_by_user_id_fk"
    FOREIGN KEY ("requested_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "job_intelligence_runs_status_chk" CHECK (
    status IN ('PENDING', 'PROCESSING', 'SUCCEEDED', 'FAILED')
  ),
  ADD CONSTRAINT "job_intelligence_runs_source_hash_chk" CHECK (
    source_hash ~ '^[0-9a-f]{64}$'
  ),
  ADD CONSTRAINT "job_intelligence_runs_dictionary_hash_chk" CHECK (
    dictionary_hash ~ '^[0-9a-f]{64}$'
  ),
  ADD CONSTRAINT "job_intelligence_runs_time_chk" CHECK (
    completed_at IS NULL OR started_at IS NULL OR completed_at >= started_at
  );

INSERT INTO ai_pipeline_versions (code, pipeline_type, semantic_version, config, is_active)
SELECT
  'job-intelligence-v1.0',
  'JOB_PARSER',
  '1.0.0',
  jsonb_build_object(
    'phase', 'product',
    'responseVersion', '1',
    'components', jsonb_build_array('language_detection', 'skill_dictionary', 'experience', 'education', 'text_requirements'),
    'skillAliases', COALESCE(config -> 'skillAliases', '{}'::jsonb)
  ),
  true
FROM ai_pipeline_versions
WHERE code = 'resume-parser-v2.0'
ON CONFLICT (code) DO UPDATE SET
  semantic_version = EXCLUDED.semantic_version,
  config = EXCLUDED.config,
  is_active = EXCLUDED.is_active;
