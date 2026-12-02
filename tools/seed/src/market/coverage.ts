import { PrismaPg } from '@prisma/adapter-pg';

import { resolveDatabaseUrl } from '../../../../apps/api/src/config/database.config.js';
import { Prisma, PrismaClient } from '../../../../apps/api/src/generated/prisma/client.js';
import { SOURCE } from './schema.js';

interface Metric {
  name: string;
  predicate: string;
}

const JOB_FROM = `
  FROM public.job_sources js
  JOIN public.jobs j ON j.id = js.job_id
  JOIN public.job_versions v ON v.id = j.current_published_version_id
  WHERE js.source = '${SOURCE}'`;

const JOB_METRICS: Metric[] = [
  { name: 'employment_type', predicate: 'v.employment_type IS NOT NULL' },
  { name: 'workplace_type', predicate: 'v.workplace_type IS NOT NULL' },
  { name: 'education_min_degree', predicate: 'v.education_min_degree IS NOT NULL' },
  { name: 'seniority_level', predicate: 'v.seniority_level IS NOT NULL' },
  { name: 'openings', predicate: 'v.openings IS NOT NULL' },
  { name: 'gender_requirement', predicate: 'v.gender_requirement IS NOT NULL' },
  { name: 'salary_min', predicate: 'v.salary_min IS NOT NULL' },
  { name: 'salary_negotiable=true', predicate: 'v.salary_negotiable' },
  { name: 'experience_min_months', predicate: 'v.experience_min_months IS NOT NULL' },
  { name: 'working_time', predicate: 'cardinality(v.working_time) > 0' },
  { name: 'how_to_apply', predicate: 'cardinality(v.how_to_apply) > 0' },
  {
    name: 'has_category',
    predicate:
      'EXISTS (SELECT 1 FROM public.job_version_categories x WHERE x.job_version_id = v.id)',
  },
  {
    name: 'has_industry',
    predicate:
      'EXISTS (SELECT 1 FROM public.job_version_industries x WHERE x.job_version_id = v.id)',
  },
  {
    name: 'has_benefit_tag',
    predicate:
      'EXISTS (SELECT 1 FROM public.job_version_benefit_tags x WHERE x.job_version_id = v.id)',
  },
  {
    name: 'has_skill',
    predicate: 'EXISTS (SELECT 1 FROM public.job_version_skills x WHERE x.job_version_id = v.id)',
  },
  {
    name: 'has_location_region',
    predicate:
      'EXISTS (SELECT 1 FROM public.job_version_locations x WHERE x.job_version_id = v.id AND x.region IS NOT NULL)',
  },
];

const COMPANY_FROM = `
  FROM public.company_sources cs
  JOIN public.companies c ON c.id = cs.company_id
  WHERE cs.source = '${SOURCE}'`;

const COMPANY_METRICS: Metric[] = [
  { name: 'description', predicate: "c.description IS NOT NULL AND c.description <> ''" },
  { name: 'website_url', predicate: 'c.website_url IS NOT NULL' },
  { name: 'headquarters_address', predicate: 'c.headquarters_address IS NOT NULL' },
  { name: 'company_size_min', predicate: 'c.company_size_min IS NOT NULL' },
  { name: 'logo_file_object_id', predicate: 'c.logo_file_object_id IS NOT NULL' },
  { name: 'cover_file_object_id', predicate: 'c.cover_file_object_id IS NOT NULL' },
  {
    name: 'has_industry',
    predicate: 'EXISTS (SELECT 1 FROM public.company_industries x WHERE x.company_id = c.id)',
  },
];

export interface CoverageEntry {
  count: number;
  percent: number;
}

export interface CoverageReport {
  jobs: { total: number; fields: Record<string, CoverageEntry> };
  companies: { total: number; fields: Record<string, CoverageEntry> };
}

async function measure(
  prisma: PrismaClient,
  from: string,
  metrics: Metric[],
): Promise<{ total: number; fields: Record<string, CoverageEntry> }> {
  const columns = metrics
    .map((metric, index) => `count(*) FILTER (WHERE ${metric.predicate}) AS m${index}`)
    .join(', ');
  const [row] = await prisma.$queryRaw<Array<Record<string, bigint>>>(
    Prisma.raw(`SELECT count(*) AS total, ${columns} ${from}`),
  );
  const total = Number(row?.total ?? 0);
  const fields: Record<string, CoverageEntry> = {};
  metrics.forEach((metric, index) => {
    const count = Number(row?.[`m${index}`] ?? 0);
    fields[metric.name] = {
      count,
      percent: total === 0 ? 0 : Math.round((count / total) * 10_000) / 100,
    };
  });
  return { total, fields };
}

/** Per-field fill rate of the imported `topcv` jobs (current published version) and companies. */
export async function runCoverage(): Promise<CoverageReport> {
  const connectionString = resolveDatabaseUrl();
  if (!connectionString) {
    throw new Error('DATABASE_URL or BACKEND_DATABASE_* connection variables are required');
  }
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  try {
    return {
      jobs: await measure(prisma, JOB_FROM, JOB_METRICS),
      companies: await measure(prisma, COMPANY_FROM, COMPANY_METRICS),
    };
  } finally {
    await prisma.$disconnect();
  }
}
