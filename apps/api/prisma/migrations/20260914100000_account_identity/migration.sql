ALTER TABLE "users"
ADD COLUMN "avatar_file_object_id" BIGINT,
ADD COLUMN "avatar_url" TEXT;

CREATE TABLE "role_requests" (
  "id" BIGSERIAL NOT NULL,
  "public_id" VARCHAR(12) NOT NULL DEFAULT generate_public_id(),
  "user_id" BIGINT NOT NULL,
  "role_code" VARCHAR(32) NOT NULL,
  "status" VARCHAR(32) NOT NULL DEFAULT 'PENDING',
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "role_requests_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "role_requests_public_id_uq" ON "role_requests"("public_id");
CREATE INDEX "role_requests_user_status_idx" ON "role_requests"("user_id", "status");
CREATE UNIQUE INDEX "role_requests_pending_role_uq" ON "role_requests"("user_id", "role_code") WHERE "status" = 'PENDING';

ALTER TABLE "users"
ADD CONSTRAINT "users_avatar_file_object_id_fk"
FOREIGN KEY ("avatar_file_object_id") REFERENCES "file_objects"("id") ON DELETE SET NULL ON UPDATE NO ACTION;

ALTER TABLE "role_requests"
ADD CONSTRAINT "role_requests_user_id_fk"
FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

UPDATE "users"
SET "email_verified_at" = CURRENT_TIMESTAMP
WHERE "status" = 'ACTIVE' AND "email_verified_at" IS NULL;
