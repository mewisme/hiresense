-- CreateTable
CREATE TABLE "embedding_records" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "identity_hash" CHAR(64) NOT NULL,
    "source_type" VARCHAR(32) NOT NULL,
    "resume_parse_run_id" UUID,
    "job_version_id" UUID,
    "source_key" VARCHAR(255) NOT NULL,
    "granularity" VARCHAR(64) NOT NULL,
    "source_hash" CHAR(64) NOT NULL,
    "task" VARCHAR(32) NOT NULL,
    "provider" VARCHAR(128) NOT NULL,
    "model" VARCHAR(255) NOT NULL,
    "revision" VARCHAR(128) NOT NULL,
    "device" VARCHAR(32) NOT NULL,
    "dtype" VARCHAR(32) NOT NULL,
    "dimension" INTEGER NOT NULL,
    "max_length" INTEGER NOT NULL,
    "normalized" BOOLEAN NOT NULL,
    "config_hash" CHAR(64) NOT NULL,
    "embedding" vector NOT NULL,
    "superseded_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "embedding_records_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "embedding_records_identity_hash_uq" ON "embedding_records"("identity_hash");

-- CreateIndex
CREATE INDEX "embedding_records_resume_current_idx" ON "embedding_records"("resume_parse_run_id", "superseded_at");

-- CreateIndex
CREATE INDEX "embedding_records_job_current_idx" ON "embedding_records"("job_version_id", "superseded_at");

-- CreateIndex
CREATE INDEX "embedding_records_profile_idx" ON "embedding_records"("provider", "model", "revision", "config_hash", "task");

-- CreateIndex
CREATE UNIQUE INDEX "embedding_records_resume_source_current_uq" ON "embedding_records"("resume_parse_run_id", "source_key", "task", "provider", "model", "revision") WHERE ((superseded_at IS NULL) AND (resume_parse_run_id IS NOT NULL));

-- CreateIndex
CREATE UNIQUE INDEX "embedding_records_job_source_current_uq" ON "embedding_records"("job_version_id", "source_key", "task", "provider", "model", "revision") WHERE ((superseded_at IS NULL) AND (job_version_id IS NOT NULL));

-- AddForeignKey
ALTER TABLE "embedding_records" ADD CONSTRAINT "embedding_records_resume_parse_run_id_fk" FOREIGN KEY ("resume_parse_run_id") REFERENCES "resume_parse_runs"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "embedding_records" ADD CONSTRAINT "embedding_records_job_version_id_fk" FOREIGN KEY ("job_version_id") REFERENCES "job_versions"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

ALTER TABLE "embedding_records"
  ADD CONSTRAINT "embedding_records_owner_chk" CHECK (
    (source_type = 'RESUME_PARSE_RUN' AND resume_parse_run_id IS NOT NULL AND job_version_id IS NULL)
    OR (source_type = 'JOB_VERSION' AND job_version_id IS NOT NULL AND resume_parse_run_id IS NULL)
  ),
  ADD CONSTRAINT "embedding_records_identity_hash_chk" CHECK (identity_hash ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT "embedding_records_source_hash_chk" CHECK (source_hash ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT "embedding_records_config_hash_chk" CHECK (config_hash ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT "embedding_records_task_chk" CHECK (task IN ('generic', 'retrieval_query', 'retrieval_document')),
  ADD CONSTRAINT "embedding_records_source_key_chk" CHECK (btrim(source_key) <> ''),
  ADD CONSTRAINT "embedding_records_granularity_chk" CHECK (btrim(granularity) <> ''),
  ADD CONSTRAINT "embedding_records_dimension_chk" CHECK (dimension > 0 AND vector_dims(embedding) = dimension),
  ADD CONSTRAINT "embedding_records_max_length_chk" CHECK (max_length > 0);
