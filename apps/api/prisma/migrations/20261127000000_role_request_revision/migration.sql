BEGIN;

ALTER TABLE public.role_requests
    ADD COLUMN revision integer NOT NULL DEFAULT 1;

COMMIT;
