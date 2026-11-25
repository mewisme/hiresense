BEGIN;

-- Original logo URL from the market source; served as a fallback until a copy is stored in
-- file storage (logo_file_object_id).
ALTER TABLE public.companies
  ADD COLUMN logo_source_url text,
  ADD CONSTRAINT companies_logo_source_url_chk CHECK (logo_source_url IS NULL OR logo_source_url ~ '^https://');

COMMIT;
