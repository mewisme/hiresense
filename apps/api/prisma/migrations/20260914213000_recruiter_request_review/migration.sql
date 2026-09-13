ALTER TABLE "role_requests"
  ADD COLUMN "reviewed_by_user_id" BIGINT,
  ADD COLUMN "reviewed_at" TIMESTAMPTZ(6),
  ADD COLUMN "decision_reason" VARCHAR(500),
  ADD COLUMN "company_id" BIGINT;

ALTER TABLE "role_requests"
  ADD CONSTRAINT "role_requests_reviewed_by_user_id_fk"
  FOREIGN KEY ("reviewed_by_user_id") REFERENCES "users"("id")
  ON DELETE SET NULL ON UPDATE NO ACTION;

ALTER TABLE "role_requests"
  ADD CONSTRAINT "role_requests_company_id_fk"
  FOREIGN KEY ("company_id") REFERENCES "companies"("id")
  ON DELETE SET NULL ON UPDATE NO ACTION;

CREATE INDEX "role_requests_role_status_created_idx"
  ON "role_requests"("role_code", "status", "created_at" DESC);

CREATE INDEX "role_requests_reviewer_reviewed_idx"
  ON "role_requests"("reviewed_by_user_id", "reviewed_at" DESC);

CREATE INDEX "role_requests_company_id_idx"
  ON "role_requests"("company_id");
