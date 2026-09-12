CREATE TABLE "audit_events" (
  "id" UUID NOT NULL DEFAULT uuidv7(),
  "actor_user_id" UUID,
  "action" VARCHAR(128) NOT NULL,
  "entity_type" VARCHAR(64),
  "entity_id" VARCHAR(128),
  "request_id" VARCHAR(128),
  "metadata" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "audit_events_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "audit_events_actor_user_id_fk"
    FOREIGN KEY ("actor_user_id") REFERENCES "users"("id")
    ON DELETE SET NULL ON UPDATE NO ACTION
);

CREATE INDEX "audit_events_actor_created_idx"
  ON "audit_events" ("actor_user_id", "created_at" DESC);

CREATE INDEX "audit_events_action_created_idx"
  ON "audit_events" ("action", "created_at" DESC);

CREATE INDEX "audit_events_entity_created_idx"
  ON "audit_events" ("entity_type", "entity_id", "created_at" DESC);

CREATE INDEX "audit_events_request_id_idx"
  ON "audit_events" ("request_id");
