BEGIN;

-- Multi-line job fields become line lists: one non-empty trimmed line per
-- element, empty array = absent. description stays text.
-- ALTER COLUMN TYPE ... USING cannot contain subqueries, so lines are split on
-- newlines (with surrounding whitespace) and empty elements removed via
-- array_remove.
ALTER TABLE public.job_versions
  ALTER COLUMN requirements DROP DEFAULT,
  ALTER COLUMN benefits DROP DEFAULT,
  ALTER COLUMN working_time DROP DEFAULT,
  ALTER COLUMN how_to_apply DROP DEFAULT;

ALTER TABLE public.job_versions
  ALTER COLUMN requirements TYPE text[] USING (
    CASE WHEN requirements IS NULL THEN '{}'::text[]
    ELSE array_remove(
      regexp_split_to_array(btrim(requirements, E' \t\r\n'), E'\\s*\n\\s*'),
      ''
    ) END
  ),
  ALTER COLUMN benefits TYPE text[] USING (
    CASE WHEN benefits IS NULL THEN '{}'::text[]
    ELSE array_remove(
      regexp_split_to_array(btrim(benefits, E' \t\r\n'), E'\\s*\n\\s*'),
      ''
    ) END
  ),
  ALTER COLUMN working_time TYPE text[] USING (
    CASE WHEN working_time IS NULL THEN '{}'::text[]
    ELSE array_remove(
      regexp_split_to_array(btrim(working_time, E' \t\r\n'), E'\\s*\n\\s*'),
      ''
    ) END
  ),
  ALTER COLUMN how_to_apply TYPE text[] USING (
    CASE WHEN how_to_apply IS NULL THEN '{}'::text[]
    ELSE array_remove(
      regexp_split_to_array(btrim(how_to_apply, E' \t\r\n'), E'\\s*\n\\s*'),
      ''
    ) END
  );

ALTER TABLE public.job_versions
  ALTER COLUMN requirements SET DEFAULT '{}',
  ALTER COLUMN requirements SET NOT NULL,
  ALTER COLUMN benefits SET DEFAULT '{}',
  ALTER COLUMN benefits SET NOT NULL,
  ALTER COLUMN working_time SET DEFAULT '{}',
  ALTER COLUMN working_time SET NOT NULL,
  ALTER COLUMN how_to_apply SET DEFAULT '{}',
  ALTER COLUMN how_to_apply SET NOT NULL;

COMMIT;
