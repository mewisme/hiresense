-- Public ids expected by schema.prisma but missing from the baseline
-- tables (spec alignment part 2). Mirrors the baseline convention:
-- varchar(12) DEFAULT public.generate_public_id() NOT NULL + unique index.
ALTER TABLE "company_memberships" ADD COLUMN IF NOT EXISTS "public_id" VARCHAR(12);
UPDATE "company_memberships" SET "public_id" = public.generate_public_id() WHERE "public_id" IS NULL;
ALTER TABLE "company_memberships" ALTER COLUMN "public_id" SET DEFAULT public.generate_public_id();
ALTER TABLE "company_memberships" ALTER COLUMN "public_id" SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "company_memberships_public_id_uq" ON "company_memberships"("public_id");

ALTER TABLE "job_version_locations" ADD COLUMN IF NOT EXISTS "public_id" VARCHAR(12);
UPDATE "job_version_locations" SET "public_id" = public.generate_public_id() WHERE "public_id" IS NULL;
ALTER TABLE "job_version_locations" ALTER COLUMN "public_id" SET DEFAULT public.generate_public_id();
ALTER TABLE "job_version_locations" ALTER COLUMN "public_id" SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "job_version_locations_public_id_uq" ON "job_version_locations"("public_id");

ALTER TABLE "job_version_skills" ADD COLUMN IF NOT EXISTS "public_id" VARCHAR(12);
UPDATE "job_version_skills" SET "public_id" = public.generate_public_id() WHERE "public_id" IS NULL;
ALTER TABLE "job_version_skills" ALTER COLUMN "public_id" SET DEFAULT public.generate_public_id();
ALTER TABLE "job_version_skills" ALTER COLUMN "public_id" SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "job_version_skills_public_id_uq" ON "job_version_skills"("public_id");

ALTER TABLE "application_stage_history" ADD COLUMN IF NOT EXISTS "public_id" VARCHAR(12);
UPDATE "application_stage_history" SET "public_id" = public.generate_public_id() WHERE "public_id" IS NULL;
ALTER TABLE "application_stage_history" ALTER COLUMN "public_id" SET DEFAULT public.generate_public_id();
ALTER TABLE "application_stage_history" ALTER COLUMN "public_id" SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "application_stage_history_public_id_uq" ON "application_stage_history"("public_id");

-- Pin the embedding dimension (model outputDimension=1024) so the HNSW
-- index below can build: pgvector requires vector(N) with known dims.
ALTER TABLE "embedding_records" ALTER COLUMN "embedding" TYPE vector(1024) USING "embedding"::vector(1024);

-- Spec Alignment Wave 3 (part 1): async matching idempotency + vectors.

-- ApplicationMatchRun idempotency key for async enqueue dedupe.
ALTER TABLE "application_match_runs" ADD COLUMN IF NOT EXISTS "idempotency_key" VARCHAR(255);
CREATE UNIQUE INDEX IF NOT EXISTS "application_match_runs_idempotency_uq" ON "application_match_runs"("idempotency_key");

-- pgvector ANN index. HNSW preferred; fallback ivfflat (lists=100) when
-- pgvector < 0.5 lacks HNSW. Check: SELECT extversion FROM pg_extension WHERE extname='vector';
CREATE INDEX IF NOT EXISTS "embedding_records_embedding_idx" ON "embedding_records" USING hnsw ("embedding" vector_cosine_ops);

-- Embedding provenance: which pipeline version produced each vector.
ALTER TABLE "embedding_records" ADD COLUMN IF NOT EXISTS "pipeline_version_id" BIGINT;
ALTER TABLE "embedding_records"
  ADD CONSTRAINT "embedding_records_pipeline_version_id_fk"
  FOREIGN KEY ("pipeline_version_id")
  REFERENCES "ai_pipeline_versions"("id")
  ON DELETE SET NULL ON UPDATE NO ACTION;

-- Candidate opt-out (null = eligible).
ALTER TABLE "candidate_profiles" ADD COLUMN IF NOT EXISTS "recommendations_opt_out" BOOLEAN;
CREATE INDEX IF NOT EXISTS "embedding_records_pipeline_version_idx" ON "embedding_records"("pipeline_version_id");
