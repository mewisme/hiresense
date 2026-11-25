import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type { PublicJobsQueryDto } from './dto/public-jobs-query.dto';
import { PublicDiscoveryRepository } from './repositories/public-discovery.repository';

const FACETS_CACHE_TTL_MS = 300_000;

function stableKey(query: PublicJobsQueryDto | undefined): string {
  const entries: Array<[string, string]> = [];
  if (!query) return 'facets:v1';
  const fields = [
    'q',
    'companyId',
    'industryId',
    'locationId',
    'employmentType',
    'workplaceType',
    'skillId',
    'experienceMinMonths',
    'experienceMaxMonths',
    'salaryCurrency',
    'salaryMin',
  ] as const;
  for (const field of fields) {
    const value = (query as unknown as Record<string, unknown>)[field];
    if (value !== undefined && value !== null && value !== '')
      entries.push([field, String(value)]);
  }
  if (entries.length === 0) return 'facets:v1';
  const hash = createHash('sha256')
    .update(entries.map(([k, v]) => `${k}=${v}`).join('&'))
    .digest('hex')
    .slice(0, 16);
  return `facets:v1:${hash}`;
}

@Injectable()
export class PublicDiscoveryService {
  private readonly cache = new Map<
    string,
    { expiresAt: number; value: unknown }
  >();

  constructor(private readonly repository: PublicDiscoveryRepository) {}

  async getJobFacets(query?: PublicJobsQueryDto) {
    const key = stableKey(query);
    const now = Date.now();
    const cached = this.cache.get(key);
    if (cached && cached.expiresAt > now) return cached.value;
    const result = await this.repository.getJobFacets(new Date(), {
      q: query?.q,
      companyId: query?.companyId,
      industryId: query?.industryId,
      locationId: query?.locationId,
      employmentType: query?.employmentType,
      workplaceType: query?.workplaceType,
      skillId: query?.skillId,
      experienceMinMonths: query?.experienceMinMonths,
      experienceMaxMonths: query?.experienceMaxMonths,
      salaryCurrency: query?.salaryCurrency,
      salaryMin: query?.salaryMin,
    });
    const value = {
      industries: result.industries.map((item) => ({
        id: item.id,
        name: item.name,
        count: Number(item.count),
      })),
      locations: result.locations.map((item) => ({
        id: item.id,
        name: item.name,
        count: Number(item.count),
      })),
      employmentTypes: result.employmentTypes.map((item) => ({
        value: item.value,
        count: Number(item.count),
      })),
      workplaceTypes: result.workplaceTypes.map((item) => ({
        value: item.value,
        count: Number(item.count),
      })),
      skills: result.skills.map((item) => ({
        id: item.id,
        name: item.name,
        count: Number(item.count),
      })),
    };
    this.cache.set(key, { expiresAt: now + FACETS_CACHE_TTL_MS, value });
    return value;
  }
}
