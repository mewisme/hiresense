CREATE TABLE "interviews" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "application_id" UUID NOT NULL,
    "scheduled_by_user_id" UUID NOT NULL,
    "interviewer_user_id" UUID NOT NULL,
    "starts_at" TIMESTAMPTZ(6) NOT NULL,
    "ends_at" TIMESTAMPTZ(6) NOT NULL,
    "timezone" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'SCHEDULED',
    "cancelled_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "interviews_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "interviews_time_order_chk" CHECK ("starts_at" < "ends_at"),
    CONSTRAINT "interviews_status_chk" CHECK ("status" IN ('SCHEDULED', 'CANCELLED'))
);

CREATE TABLE "interview_events" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "interview_id" UUID NOT NULL,
    "actor_user_id" UUID NOT NULL,
    "event_type" TEXT NOT NULL,
    "starts_at" TIMESTAMPTZ(6),
    "ends_at" TIMESTAMPTZ(6),
    "timezone" TEXT,
    "note" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "interview_events_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "interview_events_type_chk" CHECK ("event_type" IN ('SCHEDULED', 'RESCHEDULED', 'CANCELLED'))
);

CREATE INDEX "interviews_application_starts_idx" ON "interviews"("application_id", "starts_at");
CREATE INDEX "interviews_interviewer_starts_idx" ON "interviews"("interviewer_user_id", "starts_at");
CREATE INDEX "interview_events_interview_created_idx" ON "interview_events"("interview_id", "created_at");

ALTER TABLE "interviews"
    ADD CONSTRAINT "interviews_application_id_fk" FOREIGN KEY ("application_id") REFERENCES "applications"("id") ON DELETE CASCADE ON UPDATE NO ACTION,
    ADD CONSTRAINT "interviews_scheduled_by_user_id_fk" FOREIGN KEY ("scheduled_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE NO ACTION,
    ADD CONSTRAINT "interviews_interviewer_user_id_fk" FOREIGN KEY ("interviewer_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

ALTER TABLE "interview_events"
    ADD CONSTRAINT "interview_events_interview_id_fk" FOREIGN KEY ("interview_id") REFERENCES "interviews"("id") ON DELETE CASCADE ON UPDATE NO ACTION,
    ADD CONSTRAINT "interview_events_actor_user_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;
