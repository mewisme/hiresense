ALTER TABLE companies
ADD COLUMN headquarters_address TEXT;

ALTER TABLE job_versions
ADD COLUMN requirements TEXT,
ADD COLUMN application_deadline TIMESTAMPTZ(6);

CREATE TABLE job_version_locations (
  id UUID NOT NULL DEFAULT uuidv7(),
  job_version_id UUID NOT NULL,
  display_name TEXT NOT NULL,
  city TEXT,
  region TEXT,
  country_code CHAR(2),
  ordinal INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT job_version_locations_pkey PRIMARY KEY (id),
  CONSTRAINT job_version_locations_job_version_id_fk FOREIGN KEY (job_version_id) REFERENCES job_versions(id) ON DELETE CASCADE ON UPDATE NO ACTION
);

CREATE UNIQUE INDEX job_version_locations_version_ordinal_uq ON job_version_locations(job_version_id, ordinal);
CREATE INDEX job_version_locations_geo_idx ON job_version_locations(country_code, region, city);
