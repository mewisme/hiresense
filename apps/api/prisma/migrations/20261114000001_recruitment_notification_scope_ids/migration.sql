-- Public IDs use the existing URL-safe base64 alphabet, including '-' and '_'.
ALTER TABLE notification_preferences DROP CONSTRAINT notification_preferences_scope_chk;
ALTER TABLE notification_preferences ADD CONSTRAINT notification_preferences_scope_chk CHECK (
  (scope_key = 'GLOBAL' AND company_id IS NULL AND job_id IS NULL) OR
  (scope_key ~ '^COMPANY/[A-Za-z0-9_-]{12}$' AND company_id IS NOT NULL AND job_id IS NULL) OR
  (scope_key ~ '^JOB/[A-Za-z0-9_-]{12}$' AND company_id IS NULL AND job_id IS NOT NULL)
);
