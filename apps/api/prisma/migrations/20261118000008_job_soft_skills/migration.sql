-- Soft skills (giao tiếp, chủ động, tinh thần trách nhiệm, ...) are not
-- measurable requirements. They used to live in job_version_skills next to
-- hard skills and, being extracted from the requirements section, were almost
-- always flagged is_required. Give them their own column on the job version and
-- move the existing rows there.
ALTER TABLE job_versions
  ADD COLUMN IF NOT EXISTS soft_skills text[] NOT NULL DEFAULT '{}';

-- Redistribute: one display label per soft skill, most important first.
WITH soft AS (
  SELECT
    jvs.job_version_id,
    s.name,
    MAX(jvs.importance) AS importance,
    BOOL_OR(jvs.is_required) AS is_required
  FROM job_version_skills jvs
  JOIN skills s ON s.id = jvs.skill_id
  JOIN skill_categories c ON c.id = s.category_id
  WHERE c.code = 'SOFT_SKILL'
  GROUP BY jvs.job_version_id, s.name
),
agg AS (
  SELECT
    job_version_id,
    array_agg(name ORDER BY is_required DESC, importance DESC, name) AS names
  FROM soft
  GROUP BY job_version_id
)
UPDATE job_versions jv
SET soft_skills = agg.names
FROM agg
WHERE jv.id = agg.job_version_id
  AND jv.soft_skills = '{}';

-- Remove the moved rows. Rows that a stored match result still points at are
-- kept: match runs are immutable history (ON DELETE RESTRICT). Application code
-- ignores SOFT_SKILL rows in job_version_skills for any new work.
DELETE FROM job_version_skills jvs
USING skills s, skill_categories c
WHERE s.id = jvs.skill_id
  AND c.id = s.category_id
  AND c.code = 'SOFT_SKILL'
  AND NOT EXISTS (
    SELECT 1 FROM match_skill_results m WHERE m.job_version_skill_id = jvs.id
  );
