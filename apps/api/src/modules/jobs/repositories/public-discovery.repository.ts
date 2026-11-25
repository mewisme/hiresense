import { Injectable } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma/client';
import { PrismaService } from '../../../infrastructure/database/prisma.service';
import {
  publicJobsFromSql,
  publicJobsWhereSql,
  type JobFacetsFilters,
} from './public-jobs-sql';

export type { JobFacetsFilters };

interface NamedFacetRow {
  id: string;
  name: string;
  count: bigint;
}

interface ValueFacetRow {
  value: string;
  count: bigint;
}

@Injectable()
export class PublicDiscoveryRepository {
  constructor(private readonly prisma: PrismaService) {}

  async getJobFacets(now: Date, filters: JobFacetsFilters = {}) {
    const baseFrom = publicJobsFromSql;
    const [industries, locations, employmentTypes, workplaceTypes, skills] =
      await Promise.all([
        this.prisma.$queryRaw<NamedFacetRow[]>(Prisma.sql`
        SELECT i.public_id AS id, i.name, COUNT(DISTINCT j.id)::bigint AS count
        ${baseFrom}
        JOIN company_industries ci ON ci.company_id = c.id
        JOIN industries i ON i.id = ci.industry_id AND i.is_active = TRUE
        ${publicJobsWhereSql(now, filters, 'industryId')}
        GROUP BY i.id, i.public_id, i.name
        ORDER BY count DESC, i.name ASC
        LIMIT 50
      `),
        this.prisma.$queryRaw<NamedFacetRow[]>(Prisma.sql`
        SELECT l.public_id AS id, l.name, COUNT(DISTINCT j.id)::bigint AS count
        ${baseFrom}
        JOIN job_version_locations jvl ON jvl.job_version_id = jv.id
        JOIN locations l ON l.id = jvl.province_id AND l.is_deprecated = FALSE
        ${publicJobsWhereSql(now, filters, 'locationId')}
        GROUP BY l.id, l.public_id, l.name
        ORDER BY count DESC, l.name ASC
        LIMIT 100
      `),
        this.prisma.$queryRaw<ValueFacetRow[]>(Prisma.sql`
        SELECT jv.employment_type AS value, COUNT(DISTINCT j.id)::bigint AS count
        ${baseFrom}
        ${publicJobsWhereSql(now, filters, 'employmentType')}
        AND jv.employment_type IS NOT NULL
        GROUP BY jv.employment_type
        ORDER BY count DESC, value ASC
      `),
        this.prisma.$queryRaw<ValueFacetRow[]>(Prisma.sql`
        SELECT jv.workplace_type AS value, COUNT(DISTINCT j.id)::bigint AS count
        ${baseFrom}
        ${publicJobsWhereSql(now, filters, 'workplaceType')}
        AND jv.workplace_type IS NOT NULL
        GROUP BY jv.workplace_type
        ORDER BY count DESC, value ASC
      `),
        this.prisma.$queryRaw<NamedFacetRow[]>(Prisma.sql`
        SELECT s.public_id AS id, s.name, COUNT(DISTINCT j.id)::bigint AS count
        ${baseFrom}
        JOIN job_version_skills jvs ON jvs.job_version_id = jv.id
        JOIN skills s ON s.id = jvs.skill_id AND s.is_active = TRUE
        LEFT JOIN skill_categories sc ON sc.id = s.category_id
        ${publicJobsWhereSql(now, filters, 'skillId')}
        AND (sc.code IS NULL OR sc.code <> 'SOFT_SKILL')
        GROUP BY s.id, s.public_id, s.name
        ORDER BY count DESC, s.name ASC
        LIMIT 40
      `),
      ]);
    return { industries, locations, employmentTypes, workplaceTypes, skills };
  }
}
