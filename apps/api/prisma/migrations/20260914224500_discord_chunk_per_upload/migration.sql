DROP INDEX IF EXISTS "discord_storage_chunks_channel_sha256_uq";

ALTER TABLE "discord_storage_chunks"
DROP COLUMN IF EXISTS "attachment_url";
