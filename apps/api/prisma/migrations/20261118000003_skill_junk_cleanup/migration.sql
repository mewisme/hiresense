BEGIN;

-- Cleanup of crawl-extracted "skills" that are not skills.
--   * one skill is a PostGIS requirement phrased as a sentence: renamed;
--   * three are translations/long forms of existing canonical skills: merged;
--   * four are experience statements ("kinh nghiệm ...") or role descriptions:
--     removed together with their job links (the job text keeps the detail).
-- Rows are matched by normalized_name so every environment converges.

UPDATE public.skills
SET name = 'PostGIS', normalized_name = 'postgis'
WHERE normalized_name = 'làm việc với các hệ quản trị cơ sở dữ liệu không gian (postgis)'
  AND NOT EXISTS (SELECT 1 FROM public.skills WHERE normalized_name = 'postgis')
  AND NOT EXISTS (SELECT 1 FROM public.skill_aliases WHERE normalized_alias = 'postgis');

CREATE TEMP TABLE junk_merge (child_name text NOT NULL, canonical_name text NOT NULL) ON COMMIT DROP;
INSERT INTO junk_merge VALUES
  ('giao tiếp tiếng anh (hoặc ngôn ngữ khác tùy theo thị trường xuất khẩu)', 'giao tiếp tiếng anh'),
  ('thành thạo tiếng anh (hoặc ngôn ngữ khác tùy theo thị trường)', 'tiếng anh'),
  ('sử dụng thành thạo các phần mềm soạn thảo văn bản và bảng tính cơ bản', 'tin học văn phòng');

CREATE TEMP TABLE junk_pair ON COMMIT DROP AS
SELECT c.id AS child_id, t.id AS canonical_id
FROM junk_merge m
JOIN public.skills c ON c.normalized_name = m.child_name AND c.canonical_skill_id IS NULL
JOIN public.skills t ON t.normalized_name = m.canonical_name AND t.canonical_skill_id IS NULL;

CREATE TEMP TABLE junk_delete ON COMMIT DROP AS
SELECT id FROM public.skills
WHERE canonical_skill_id IS NULL
  AND normalized_name IN (
    'kinh nghiệm làm việc tại các công ty du học hoặc các tổ chức giáo dục',
    'kinh nghiệm làm việc trong ngành thực phẩm suất ăn công nghiệp',
    'kinh nghiệm làm việc tại đơn vị thi công dự án vốn nước ngoài',
    'kinh nghiệm giới thiệu hoặc kinh doanh sản phẩm công nghệ sinh học – y tế'
  );

-- Historical match results are never rewritten silently.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM public.match_skill_results r
    JOIN public.job_version_skills j ON j.id = r.job_version_skill_id
    WHERE j.skill_id IN (SELECT child_id FROM junk_pair UNION SELECT id FROM junk_delete)
  ) OR EXISTS (
    SELECT 1
    FROM public.match_skill_results r
    JOIN public.resume_skills s ON s.id = r.resume_skill_id
    WHERE s.skill_id IN (SELECT child_id FROM junk_pair UNION SELECT id FROM junk_delete)
  ) THEN
    RAISE EXCEPTION 'Junk skills are referenced by match results; review manually';
  END IF;
END;
$$;

-- Merge: drop the variant's link when the version already has the canonical
-- skill (keeping the stronger requirement), otherwise move it.
UPDATE public.job_version_skills k
SET importance = GREATEST(k.importance, v.importance),
    is_required = k.is_required OR v.is_required,
    weight = GREATEST(k.weight, v.weight),
    min_experience_months = GREATEST(k.min_experience_months, v.min_experience_months)
FROM public.job_version_skills v
JOIN junk_pair p ON p.child_id = v.skill_id
WHERE k.job_version_id = v.job_version_id AND k.skill_id = p.canonical_id;

DELETE FROM public.job_version_skills v
USING junk_pair p
WHERE v.skill_id = p.child_id
  AND EXISTS (
    SELECT 1 FROM public.job_version_skills k
    WHERE k.job_version_id = v.job_version_id AND k.skill_id = p.canonical_id
  );

UPDATE public.job_version_skills v
SET skill_id = p.canonical_id
FROM junk_pair p
WHERE v.skill_id = p.child_id;

DELETE FROM public.resume_skills s
USING junk_pair p
WHERE s.skill_id = p.child_id
  AND EXISTS (
    SELECT 1 FROM public.resume_skills k
    WHERE k.parse_run_id = s.parse_run_id AND k.skill_id = p.canonical_id
  );

UPDATE public.resume_skills s
SET skill_id = p.canonical_id
FROM junk_pair p
WHERE s.skill_id = p.child_id;

UPDATE public.skills s
SET canonical_skill_id = p.canonical_id, is_active = false
FROM junk_pair p
WHERE s.id = p.child_id;

-- Removal.
DELETE FROM public.job_version_skills WHERE skill_id IN (SELECT id FROM junk_delete);
DELETE FROM public.resume_skills WHERE skill_id IN (SELECT id FROM junk_delete);
DELETE FROM public.skills WHERE id IN (SELECT id FROM junk_delete);

COMMIT;
