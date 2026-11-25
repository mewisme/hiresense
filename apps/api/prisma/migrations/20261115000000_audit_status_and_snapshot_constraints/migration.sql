BEGIN;

ALTER TABLE public.jobs DROP CONSTRAINT jobs_status_chk;
ALTER TABLE public.jobs
  ADD CONSTRAINT jobs_status_chk CHECK (
    status = ANY (ARRAY['DRAFT'::text, 'PUBLISHED'::text, 'PAUSED'::text, 'CLOSED'::text, 'ARCHIVED'::text, 'SUSPENDED'::text])
  );

-- The composite reference is declared in schema.prisma; add it first under a
-- temporary name, validate it against existing rows (invalid rows abort the
-- migration), then replace the single-column foreign key.
ALTER TABLE public.applications
  ADD CONSTRAINT applications_job_version_id_job_fk_new
  FOREIGN KEY (job_version_id, job_id)
  REFERENCES public.job_versions (id, job_id)
  ON DELETE RESTRICT ON UPDATE NO ACTION
  NOT VALID;

ALTER TABLE public.applications
  VALIDATE CONSTRAINT applications_job_version_id_job_fk_new;

ALTER TABLE public.applications DROP CONSTRAINT applications_job_version_id_fk;
ALTER TABLE public.applications
  RENAME CONSTRAINT applications_job_version_id_job_fk_new TO applications_job_version_id_fk;

COMMIT;
