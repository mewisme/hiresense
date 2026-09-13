import { Injectable } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma/client';
import { PrismaService } from '../../../infrastructure/database/prisma.service';

interface NamedFacetRow {
  id: string;
  name: string;
  count: bigint;
}

interface LocationFacetRow {
  name: string;
  countryCode: string | null;
  count: bigint;
}

interface ValueFacetRow {
  value: string;
  count: bigint;
}

@Injectable()
export class PublicDiscoveryRepository {
  constructor(private readonly prisma: PrismaService) {}

  async getJobFacets(now: Date) {
    const baseFrom = Prisma.sql`
      FROM jobs j
      JOIN companies c ON c.id = j.company_id
      JOIN job_versions jv ON jv.id = j.current_published_version_id AND jv.job_id = j.id
    `;
    const publicWhere = Prisma.sql`
      WHERE j.status = 'PUBLISHED'
        AND j.deleted_at IS NULL
        AND c.status = 'ACTIVE'
        AND c.deleted_at IS NULL
        AND jv.version_status = 'PUBLISHED'
        AND jv.published_at IS NOT NULL
        AND (jv.application_deadline IS NULL OR jv.application_deadline > ${now})
    `;
    const [industries, locations, employmentTypes, workplaceTypes, skills] =
      await Promise.all([
        this.prisma.$queryRaw<NamedFacetRow[]>(Prisma.sql`
        SELECT i.public_id AS id, i.name, COUNT(DISTINCT j.id)::bigint AS count
        ${baseFrom}
        JOIN company_industries ci ON ci.company_id = c.id
        JOIN industries i ON i.id = ci.industry_id AND i.is_active = TRUE
        ${publicWhere}
        GROUP BY i.id, i.public_id, i.name
        ORDER BY count DESC, i.name ASC
        LIMIT 50
      `),
        this.prisma.$queryRaw<LocationFacetRow[]>(Prisma.sql`
        SELECT COALESCE(NULLIF(jvl.city, ''), NULLIF(jvl.region, ''), jvl.display_name) AS name,
               jvl.country_code AS "countryCode", COUNT(DISTINCT j.id)::bigint AS count
        ${baseFrom}
        JOIN job_version_locations jvl ON jvl.job_version_id = jv.id
        ${publicWhere}
        GROUP BY COALESCE(NULLIF(jvl.city, ''), NULLIF(jvl.region, ''), jvl.display_name), jvl.country_code
        ORDER BY count DESC, name ASC
        LIMIT 50
      `),
        this.prisma.$queryRaw<ValueFacetRow[]>(Prisma.sql`
        SELECT jv.employment_type AS value, COUNT(DISTINCT j.id)::bigint AS count
        ${baseFrom}
        ${publicWhere}
        AND jv.employment_type IS NOT NULL
        GROUP BY jv.employment_type
        ORDER BY count DESC, value ASC
      `),
        this.prisma.$queryRaw<ValueFacetRow[]>(Prisma.sql`
        SELECT jv.workplace_type AS value, COUNT(DISTINCT j.id)::bigint AS count
        ${baseFrom}
        ${publicWhere}
        AND jv.workplace_type IS NOT NULL
        GROUP BY jv.workplace_type
        ORDER BY count DESC, value ASC
      `),
        this.prisma.$queryRaw<NamedFacetRow[]>(Prisma.sql`
        SELECT s.public_id AS id, s.name, COUNT(DISTINCT j.id)::bigint AS count
        ${baseFrom}
        JOIN job_version_skills jvs ON jvs.job_version_id = jv.id
        JOIN skills s ON s.id = jvs.skill_id AND s.is_active = TRUE
        ${publicWhere}
        GROUP BY s.id, s.public_id, s.name
        ORDER BY count DESC, s.name ASC
        LIMIT 40
      `),
      ]);
    return { industries, locations, employmentTypes, workplaceTypes, skills };
  }
}
