-- Additive cutover only: no historical notifications, views or confirmations.
ALTER TABLE users ADD COLUMN notification_locale varchar(2) NOT NULL DEFAULT 'vi',
  ADD CONSTRAINT users_notification_locale_chk CHECK (notification_locale IN ('vi','en'));
ALTER TABLE auth_sessions ADD CONSTRAINT auth_sessions_id_user_uq UNIQUE (id,user_id);
ALTER TABLE interviews
  ADD COLUMN schedule_revision integer NOT NULL DEFAULT 1,
  ADD COLUMN candidate_confirmed_revision integer,
  ADD COLUMN candidate_confirmed_at timestamptz(6),
  ADD CONSTRAINT interviews_revision_chk CHECK (schedule_revision >= 1),
  ADD CONSTRAINT interviews_confirmation_chk CHECK (
    (candidate_confirmed_revision IS NULL AND candidate_confirmed_at IS NULL) OR
    (candidate_confirmed_revision IS NOT NULL AND candidate_confirmed_at IS NOT NULL AND candidate_confirmed_revision = schedule_revision)
  );
ALTER TABLE interview_events
  ADD COLUMN public_id varchar(12) NOT NULL DEFAULT generate_public_id(),
  ADD COLUMN schedule_revision integer,
  ADD CONSTRAINT interview_events_public_id_uq UNIQUE (public_id),
  ADD CONSTRAINT interview_events_revision_chk CHECK (schedule_revision IS NULL OR schedule_revision >= 1);
ALTER TABLE interview_events DROP CONSTRAINT interview_events_type_chk;
ALTER TABLE interview_events ADD CONSTRAINT interview_events_type_chk CHECK (event_type IN ('SCHEDULED','RESCHEDULED','CANCELLED','CONFIRMED')),
  ADD CONSTRAINT interview_events_confirmed_revision_chk CHECK (event_type <> 'CONFIRMED' OR schedule_revision IS NOT NULL);
DROP INDEX application_stage_history_application_created_idx;
CREATE INDEX application_stage_history_application_created_idx ON application_stage_history (application_id,created_at DESC,id DESC);

CREATE TABLE application_views (
  application_id bigint NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  first_viewed_at timestamptz(6) NOT NULL DEFAULT now(),
  last_viewed_at timestamptz(6) NOT NULL DEFAULT now(),
  PRIMARY KEY (application_id,user_id)
);
CREATE INDEX application_views_user_viewed_idx ON application_views (user_id,last_viewed_at DESC);

CREATE TABLE notification_events (
  id bigserial PRIMARY KEY,
  public_id varchar(12) NOT NULL DEFAULT generate_public_id(),
  event_key varchar(256) NOT NULL,
  type varchar(64) NOT NULL,
  actor_user_id bigint REFERENCES users(id) ON DELETE SET NULL,
  company_id bigint REFERENCES companies(id) ON DELETE SET NULL,
  job_id bigint REFERENCES jobs(id) ON DELETE SET NULL,
  application_id bigint REFERENCES applications(id) ON DELETE SET NULL,
  interview_id bigint REFERENCES interviews(id) ON DELETE SET NULL,
  role_request_id bigint REFERENCES role_requests(id) ON DELETE SET NULL,
  payload jsonb NOT NULL,
  created_at timestamptz(6) NOT NULL DEFAULT now(),
  status varchar(16) NOT NULL DEFAULT 'PENDING',
  attempts integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz(6) NOT NULL DEFAULT now(),
  claim_token uuid,
  heartbeat_at timestamptz(6),
  last_error_code varchar(128),
  CONSTRAINT notification_events_public_id_uq UNIQUE (public_id),
  CONSTRAINT notification_events_event_key_uq UNIQUE (event_key),
  CONSTRAINT notification_events_type_chk CHECK (type IN ('APPLICATION_SUBMITTED','APPLICATION_WITHDRAWN','APPLICATION_STAGE_CHANGED','INTERVIEW_CREATED','INTERVIEW_RESCHEDULED','INTERVIEW_CANCELLED','INTERVIEW_CONFIRMED','PROCESSING_FAILED','RECRUITER_ACCESS_REQUESTED','RECRUITER_ACCESS_DECIDED','COMPANY_OWNER_CHANGED')),
  CONSTRAINT notification_events_status_chk CHECK (status IN ('PENDING','PROCESSING','SUCCEEDED','FAILED')),
  CONSTRAINT notification_events_attempts_chk CHECK (attempts >= 0),
  CONSTRAINT notification_events_claim_chk CHECK (
    (status = 'PROCESSING' AND claim_token IS NOT NULL AND heartbeat_at IS NOT NULL) OR
    (status <> 'PROCESSING' AND claim_token IS NULL AND heartbeat_at IS NULL)
  )
);
CREATE INDEX notification_events_due_idx ON notification_events (status,next_attempt_at,id);
CREATE INDEX notification_events_heartbeat_idx ON notification_events (status,heartbeat_at);

CREATE TABLE notifications (
  id bigserial PRIMARY KEY,
  public_id varchar(12) NOT NULL DEFAULT generate_public_id(),
  event_id bigint NOT NULL REFERENCES notification_events(id) ON DELETE CASCADE,
  user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  workspace varchar(16) NOT NULL,
  read_at timestamptz(6),
  created_at timestamptz(6) NOT NULL DEFAULT now(),
  CONSTRAINT notifications_public_id_uq UNIQUE (public_id),
  CONSTRAINT notifications_event_user_workspace_uq UNIQUE (event_id,user_id,workspace),
  CONSTRAINT notifications_workspace_chk CHECK (workspace IN ('candidate','recruiter','admin'))
);
CREATE INDEX notifications_user_workspace_created_idx ON notifications (user_id,workspace,created_at DESC,id DESC);
CREATE INDEX notifications_unread_idx ON notifications (user_id,workspace,created_at DESC) WHERE read_at IS NULL;

CREATE TABLE notification_preferences (
  id bigserial PRIMARY KEY,
  user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  workspace varchar(16) NOT NULL,
  scope_key varchar(32) NOT NULL,
  company_id bigint REFERENCES companies(id) ON DELETE CASCADE,
  job_id bigint REFERENCES jobs(id) ON DELETE CASCADE,
  push_enabled boolean,
  email_enabled boolean,
  follow boolean,
  operations_enabled boolean NOT NULL DEFAULT false,
  updated_at timestamptz(6) NOT NULL DEFAULT now(),
  CONSTRAINT notification_preferences_user_workspace_scope_uq UNIQUE (user_id,workspace,scope_key),
  CONSTRAINT notification_preferences_workspace_chk CHECK (workspace IN ('candidate','recruiter','admin')),
  CONSTRAINT notification_preferences_scope_chk CHECK (
    (scope_key = 'GLOBAL' AND company_id IS NULL AND job_id IS NULL) OR
    (scope_key ~ '^COMPANY/[A-Za-z0-9]{12}$' AND company_id IS NOT NULL AND job_id IS NULL) OR
    (scope_key ~ '^JOB/[A-Za-z0-9]{12}$' AND company_id IS NULL AND job_id IS NOT NULL)
  ),
  CONSTRAINT notification_preferences_operations_scope_chk CHECK (NOT operations_enabled OR (workspace = 'admin' AND scope_key = 'GLOBAL')),
  CONSTRAINT notification_preferences_follow_scope_chk CHECK (follow IS NULL OR (workspace = 'recruiter' AND scope_key <> 'GLOBAL'))
);

CREATE TABLE web_push_subscriptions (
  id bigserial PRIMARY KEY,
  public_id varchar(12) NOT NULL DEFAULT generate_public_id(),
  binding_id uuid NOT NULL,
  user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  session_id bigint NOT NULL,
  origin varchar(255) NOT NULL,
  endpoint varchar(2048) NOT NULL,
  endpoint_hash char(64) NOT NULL,
  p256dh varchar(128) NOT NULL,
  auth varchar(64) NOT NULL,
  expires_at timestamptz(6),
  revoked_at timestamptz(6),
  last_seen_at timestamptz(6) NOT NULL DEFAULT now(),
  created_at timestamptz(6) NOT NULL DEFAULT now(),
  updated_at timestamptz(6) NOT NULL DEFAULT now(),
  CONSTRAINT web_push_subscriptions_public_id_uq UNIQUE (public_id),
  CONSTRAINT web_push_subscriptions_endpoint_hash_uq UNIQUE (endpoint_hash),
  CONSTRAINT web_push_subscriptions_id_user_uq UNIQUE (id,user_id),
  CONSTRAINT web_push_subscriptions_session_user_fk FOREIGN KEY (session_id,user_id) REFERENCES auth_sessions(id,user_id) ON DELETE CASCADE,
  CONSTRAINT web_push_subscriptions_hash_chk CHECK (endpoint_hash ~ '^[a-f0-9]{64}$')
);
CREATE INDEX web_push_subscriptions_user_revoked_idx ON web_push_subscriptions (user_id,revoked_at);
CREATE INDEX web_push_subscriptions_session_revoked_idx ON web_push_subscriptions (session_id,revoked_at);

CREATE TABLE notification_deliveries (
  id bigserial PRIMARY KEY,
  public_id varchar(12) NOT NULL DEFAULT generate_public_id(),
  recipient_user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  workspace varchar(16) NOT NULL,
  channel varchar(8) NOT NULL,
  subscription_id bigint,
  delivery_key varchar(256) NOT NULL,
  status varchar(16) NOT NULL DEFAULT 'PENDING',
  available_at timestamptz(6) NOT NULL DEFAULT now(),
  attempts integer NOT NULL DEFAULT 0,
  first_attempt_at timestamptz(6),
  claim_token uuid,
  heartbeat_at timestamptz(6),
  provider_message_id varchar(256),
  provider_accepted_at timestamptz(6),
  last_error_code varchar(128),
  payload jsonb,
  created_at timestamptz(6) NOT NULL DEFAULT now(),
  updated_at timestamptz(6) NOT NULL DEFAULT now(),
  CONSTRAINT notification_deliveries_public_id_uq UNIQUE (public_id),
  CONSTRAINT notification_deliveries_delivery_key_uq UNIQUE (delivery_key),
  CONSTRAINT notification_deliveries_subscription_owner_fk FOREIGN KEY (subscription_id,recipient_user_id) REFERENCES web_push_subscriptions(id,user_id) ON DELETE RESTRICT,
  CONSTRAINT notification_deliveries_workspace_chk CHECK (workspace IN ('candidate','recruiter','admin')),
  CONSTRAINT notification_deliveries_channel_chk CHECK ((channel = 'PUSH' AND subscription_id IS NOT NULL) OR (channel = 'EMAIL' AND subscription_id IS NULL)),
  CONSTRAINT notification_deliveries_status_chk CHECK (status IN ('PENDING','PROCESSING','SUCCEEDED','FAILED','SKIPPED')),
  CONSTRAINT notification_deliveries_attempts_chk CHECK (attempts >= 0),
  CONSTRAINT notification_deliveries_claim_chk CHECK (
    (status = 'PROCESSING' AND claim_token IS NOT NULL AND heartbeat_at IS NOT NULL) OR
    (status <> 'PROCESSING' AND claim_token IS NULL AND heartbeat_at IS NULL)
  )
);
CREATE INDEX notification_deliveries_due_idx ON notification_deliveries (status,available_at,id);
CREATE INDEX notification_deliveries_heartbeat_idx ON notification_deliveries (status,heartbeat_at);
CREATE TABLE notification_delivery_items (
  delivery_id bigint NOT NULL REFERENCES notification_deliveries(id) ON DELETE CASCADE,
  notification_id bigint NOT NULL REFERENCES notifications(id) ON DELETE CASCADE,
  PRIMARY KEY (delivery_id,notification_id)
);
CREATE INDEX notification_delivery_items_notification_idx ON notification_delivery_items (notification_id);
