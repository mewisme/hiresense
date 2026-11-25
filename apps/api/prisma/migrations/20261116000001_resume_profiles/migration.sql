BEGIN;

-- The structured CV profile (schema profile-1) is produced by a NEW immutable
-- parser pipeline identity. resume-parser-v2.1 stays active and untouched. A
-- missing source configuration or a code collision aborts the whole migration.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.ai_pipeline_versions
    WHERE code = 'resume-parser-v2.1' AND pipeline_type = 'RESUME_PARSER'
  ) THEN
    RAISE EXCEPTION 'Source pipeline resume-parser-v2.1 is required';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.ai_pipeline_versions
    WHERE code = 'resume-parser-v3.0'
  ) THEN
    RAISE EXCEPTION 'Pipeline resume-parser-v3.0 already exists';
  END IF;
END
$$;

INSERT INTO public.ai_pipeline_versions (
  code,
  pipeline_type,
  semantic_version,
  config,
  is_active
)
SELECT
  'resume-parser-v3.0',
  'RESUME_PARSER',
  '3.0.0',
  config,
  true
FROM public.ai_pipeline_versions
WHERE code = 'resume-parser-v2.1'
  AND pipeline_type = 'RESUME_PARSER';

-- Normalized columns on the relational matching index. All nullable, no
-- backfill: historical runs keep NULL.
ALTER TABLE public.resume_experiences
  ADD COLUMN raw_date_range text,
  ADD COLUMN start_date_precision text,
  ADD COLUMN end_date_precision text,
  ADD COLUMN employment_type text,
  ADD CONSTRAINT resume_experiences_start_precision_chk
    CHECK (
      start_date_precision IS NULL
      OR start_date_precision IN ('YEAR', 'MONTH', 'DAY')
    ),
  ADD CONSTRAINT resume_experiences_end_precision_chk
    CHECK (
      end_date_precision IS NULL
      OR end_date_precision IN ('YEAR', 'MONTH', 'DAY')
    ),
  ADD CONSTRAINT resume_experiences_employment_type_chk
    CHECK (
      employment_type IS NULL
      OR employment_type IN (
        'FULL_TIME',
        'PART_TIME',
        'CONTRACT',
        'FREELANCE',
        'INTERNSHIP',
        'VOLUNTEER',
        'OTHER'
      )
    );

ALTER TABLE public.resume_educations
  ADD COLUMN raw_date_range text,
  ADD COLUMN start_date_precision text,
  ADD COLUMN end_date_precision text,
  ADD COLUMN degree_level text,
  ADD CONSTRAINT resume_educations_start_precision_chk
    CHECK (
      start_date_precision IS NULL
      OR start_date_precision IN ('YEAR', 'MONTH', 'DAY')
    ),
  ADD CONSTRAINT resume_educations_end_precision_chk
    CHECK (
      end_date_precision IS NULL
      OR end_date_precision IN ('YEAR', 'MONTH', 'DAY')
    ),
  ADD CONSTRAINT resume_educations_degree_level_chk
    CHECK (
      degree_level IS NULL
      OR degree_level IN (
        'HIGH_SCHOOL',
        'ASSOCIATE',
        'BACHELOR',
        'MASTER',
        'DOCTORATE'
      )
    );

-- Pointer to the immutable profile object stored in file storage. One profile
-- per parse run; the composite FK binds it to the run's resume version.
CREATE TABLE public.resume_parse_profiles (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  public_id varchar(12) NOT NULL DEFAULT public.generate_public_id(),
  parse_run_id bigint NOT NULL,
  resume_version_id bigint NOT NULL,
  profile_file_object_id bigint NOT NULL,
  schema_version text NOT NULL,
  sha256 varchar(64) NOT NULL,
  size_bytes bigint NOT NULL,
  created_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT resume_parse_profiles_public_id_uq UNIQUE (public_id),
  CONSTRAINT resume_parse_profiles_parse_run_uq UNIQUE (parse_run_id),
  CONSTRAINT resume_parse_profiles_file_object_uq
    UNIQUE (profile_file_object_id),
  CONSTRAINT resume_parse_profiles_public_id_chk
    CHECK (public_id ~ '^[A-Za-z0-9_-]{12}$'),
  CONSTRAINT resume_parse_profiles_schema_version_chk
    CHECK (schema_version ~ '^profile-[0-9]+$'),
  CONSTRAINT resume_parse_profiles_sha256_chk
    CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  CONSTRAINT resume_parse_profiles_size_chk CHECK (size_bytes > 0),
  CONSTRAINT resume_parse_profiles_file_object_fk
    FOREIGN KEY (profile_file_object_id)
    REFERENCES public.file_objects (id)
    ON DELETE RESTRICT ON UPDATE NO ACTION,
  CONSTRAINT resume_parse_profiles_resume_version_fk
    FOREIGN KEY (resume_version_id)
    REFERENCES public.resume_versions (id)
    ON DELETE RESTRICT ON UPDATE NO ACTION,
  CONSTRAINT resume_parse_profiles_run_version_fk
    FOREIGN KEY (parse_run_id, resume_version_id)
    REFERENCES public.resume_parse_runs (id, resume_version_id)
    ON DELETE CASCADE ON UPDATE NO ACTION
);

CREATE INDEX resume_parse_profiles_version_created_idx
  ON public.resume_parse_profiles (resume_version_id, created_at DESC);

-- Append-only candidate corrections of a profile; each is its own immutable
-- stored object, ordered by seq per profile.
CREATE TABLE public.resume_profile_corrections (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  public_id varchar(12) NOT NULL DEFAULT public.generate_public_id(),
  profile_id bigint NOT NULL,
  seq integer NOT NULL,
  file_object_id bigint NOT NULL,
  sha256 varchar(64) NOT NULL,
  size_bytes bigint NOT NULL,
  author_user_id bigint NOT NULL,
  created_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT resume_profile_corrections_public_id_uq UNIQUE (public_id),
  CONSTRAINT resume_profile_corrections_file_object_uq UNIQUE (file_object_id),
  CONSTRAINT resume_profile_corrections_profile_seq_uq
    UNIQUE (profile_id, seq),
  CONSTRAINT resume_profile_corrections_public_id_chk
    CHECK (public_id ~ '^[A-Za-z0-9_-]{12}$'),
  CONSTRAINT resume_profile_corrections_seq_chk CHECK (seq >= 1),
  CONSTRAINT resume_profile_corrections_sha256_chk
    CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  CONSTRAINT resume_profile_corrections_size_chk CHECK (size_bytes > 0),
  CONSTRAINT resume_profile_corrections_profile_fk
    FOREIGN KEY (profile_id)
    REFERENCES public.resume_parse_profiles (id)
    ON DELETE CASCADE ON UPDATE NO ACTION,
  CONSTRAINT resume_profile_corrections_file_object_fk
    FOREIGN KEY (file_object_id)
    REFERENCES public.file_objects (id)
    ON DELETE RESTRICT ON UPDATE NO ACTION,
  CONSTRAINT resume_profile_corrections_author_fk
    FOREIGN KEY (author_user_id)
    REFERENCES public.users (id)
    ON DELETE RESTRICT ON UPDATE NO ACTION
);

CREATE INDEX resume_profile_corrections_author_idx
  ON public.resume_profile_corrections (author_user_id);

-- Applications pin the parse run recruiters see. NULL = not pinned yet; no
-- backfill.
ALTER TABLE public.applications
  ADD COLUMN resume_parse_run_id bigint;

ALTER TABLE public.applications
  ADD CONSTRAINT applications_resume_parse_run_version_fk
  FOREIGN KEY (resume_parse_run_id, resume_version_id)
  REFERENCES public.resume_parse_runs (id, resume_version_id)
  ON DELETE NO ACTION ON UPDATE NO ACTION;

CREATE INDEX applications_resume_parse_run_idx
  ON public.applications (resume_parse_run_id);

COMMIT;
