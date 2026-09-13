ALTER TABLE "role_requests"
ADD COLUMN "request_data" JSONB NOT NULL DEFAULT '{}'::jsonb;
