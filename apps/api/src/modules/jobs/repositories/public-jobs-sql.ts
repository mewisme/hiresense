import { Prisma } from '../../../generated/prisma/client';

export interface JobFacetsFilters {
  q?: string;
  companyId?: string;
  industryId?: string[];
  locationId?: string;
  employmentType?: string;
  workplaceType?: string;
  skillId?: string[];
  experienceMinMonths?: number;
  experienceMaxMonths?: number;
  salaryCurrency?: string;
  salaryMin?: number;
}

export type FacetDimension =
  'industryId' | 'locationId' | 'employmentType' | 'workplaceType' | 'skillId';

/** Aliases: j = jobs, c = companies, jv = current published job version. */
export const publicJobsFromSql = Prisma.sql`
  FROM jobs j
  JOIN companies c ON c.id = j.company_id
  JOIN job_versions jv ON jv.id = j.current_published_version_id AND jv.job_id = j.id
`;

function filterConditions(
  filters: JobFacetsFilters,
  exclude: FacetDimension | null,
): Prisma.Sql[] {
  const conditions: Prisma.Sql[] = [];
  if (filters.q) {
    const pattern = `%${filters.q.replace(/[\\%_]/g, '\\$&')}%`;
    conditions.push(
      Prisma.sql`(
        jv.title ILIKE ${pattern}
        OR jv.summary ILIKE ${pattern}
        OR jv.description ILIKE ${pattern}
        OR c.name ILIKE ${pattern}
      )`,
    );
  }
  if (filters.companyId) {
    conditions.push(Prisma.sql`c.public_id = ${filters.companyId}`);
  }
  if (
    filters.industryId &&
    filters.industryId.length > 0 &&
    exclude !== 'industryId'
  ) {
    conditions.push(
      Prisma.sql`EXISTS (
        SELECT 1 FROM company_industries ci
        JOIN industries i ON i.id = ci.industry_id AND i.is_active = TRUE
        WHERE ci.company_id = c.id AND i.public_id IN (${Prisma.join(filters.industryId)})
      )`,
    );
  }
  if (filters.locationId && exclude !== 'locationId') {
    conditions.push(
      Prisma.sql`EXISTS (
        SELECT 1 FROM job_version_locations jvl
        JOIN locations l ON l.id IN (jvl.province_id, jvl.ward_id)
        WHERE jvl.job_version_id = jv.id AND l.public_id = ${filters.locationId}
      )`,
    );
  }
  if (filters.employmentType && exclude !== 'employmentType') {
    conditions.push(Prisma.sql`jv.employment_type = ${filters.employmentType}`);
  }
  if (filters.workplaceType && exclude !== 'workplaceType') {
    conditions.push(Prisma.sql`jv.workplace_type = ${filters.workplaceType}`);
  }
  if (filters.skillId && filters.skillId.length > 0 && exclude !== 'skillId') {
    conditions.push(
      Prisma.sql`EXISTS (
        SELECT 1 FROM job_version_skills jvs
        JOIN skills s ON s.id = jvs.skill_id
        WHERE jvs.job_version_id = jv.id AND (
          s.public_id IN (${Prisma.join(filters.skillId)})
          OR EXISTS (
            SELECT 1 FROM skills v
            WHERE v.canonical_skill_id = s.id
              AND v.public_id IN (${Prisma.join(filters.skillId)})
          )
        )
      )`,
    );
  }
  if (filters.experienceMinMonths !== undefined) {
    conditions.push(
      Prisma.sql`jv.experience_min_months >= ${filters.experienceMinMonths}`,
    );
  }
  if (filters.experienceMaxMonths !== undefined) {
    conditions.push(
      Prisma.sql`jv.experience_min_months <= ${filters.experienceMaxMonths}`,
    );
  }
  if (filters.salaryCurrency) {
    conditions.push(Prisma.sql`jv.salary_currency = ${filters.salaryCurrency}`);
  }
  if (filters.salaryMin !== undefined) {
    conditions.push(Prisma.sql`jv.salary_min >= ${filters.salaryMin}`);
  }
  return conditions;
}

export function publicJobsWhereSql(
  now: Date,
  filters: JobFacetsFilters,
  exclude: FacetDimension | null,
) {
  const extra = filterConditions(filters, exclude);
  const extraSql =
    extra.length > 0
      ? Prisma.sql`AND ${Prisma.join(extra, ' AND ')}`
      : Prisma.sql``;
  return Prisma.sql`
    WHERE j.status = 'PUBLISHED'
      AND j.deleted_at IS NULL
      AND c.status = 'ACTIVE'
      AND c.deleted_at IS NULL
      AND jv.version_status = 'PUBLISHED'
      AND jv.published_at IS NOT NULL
      AND (jv.application_deadline IS NULL OR jv.application_deadline > ${now})
      ${extraSql}
  `;
}
