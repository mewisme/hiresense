import type { Prisma } from '../../generated/prisma/client';

/** Dictionary category of interpersonal/behavioural traits (not hard skills). */
export const SOFT_SKILL_CATEGORY_CODE = 'SOFT_SKILL';

/**
 * Restricts a skill relation to hard (measurable) skills. Soft skills belong in
 * `job_versions.soft_skills`; the only `job_version_skills` rows of that kind
 * left are those a stored, immutable match result still references.
 */
export const HARD_SKILL_WHERE = {
  OR: [
    { categoryId: null },
    { category: { code: { not: SOFT_SKILL_CATEGORY_CODE } } },
  ],
} satisfies Prisma.SkillWhereInput;

/** `where` for `JobVersionSkill` lists: hard skills only. */
export const HARD_JOB_VERSION_SKILL_WHERE = {
  skill: HARD_SKILL_WHERE,
} satisfies Prisma.JobVersionSkillWhereInput;
