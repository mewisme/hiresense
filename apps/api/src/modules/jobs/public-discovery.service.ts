import { Injectable } from '@nestjs/common';
import type { PublicJobsQueryDto } from './dto/public-jobs-query.dto';
import { PublicDiscoveryRepository } from './repositories/public-discovery.repository';

const FACETS_CACHE_TTL_MS = 300_000;
const FACETS_CACHE_MAX_KEYS = 256;

const FILTER_FIELDS = [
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

function isPresent(value: unknown): boolean {
  return value !== undefined && value !== null && value !== '';
}

/**
 * Canonical cache key: the JSON of the present filters in declaration order.
 * Array filters are de-duplicated and sorted so equal sets share one entry.
 */
export function facetsCacheKey(query: PublicJobsQueryDto | undefined): string {
  const entries: Array<[string, string | string[]]> = [];
  const source = (query ?? {}) as unknown as Record<string, unknown>;
  for (const field of FILTER_FIELDS) {
    const value = source[field];
    if (Array.isArray(value)) {
      const items = [
        ...new Set(value.filter(isPresent).map((item) => String(item))),
      ].sort();
      if (items.length > 0) entries.push([field, items]);
    } else if (isPresent(value)) {
      entries.push([field, String(value)]);
    }
  }
  return JSON.stringify(entries);
}

@Injectable()
export class PublicDiscoveryService {
  private readonly cache = new Map<
    string,
    { expiresAt: number; value: unknown }
  >();

  constructor(private readonly repository: PublicDiscoveryRepository) {}

  private readCache(key: string, now: number): unknown {
    for (const [cachedKey, entry] of this.cache) {
      if (entry.expiresAt <= now) this.cache.delete(cachedKey);
    }
    const cached = this.cache.get(key);
    if (!cached) return undefined;
    this.cache.delete(key);
    this.cache.set(key, cached);
    return cached.value;
  }

  private writeCache(key: string, value: unknown, now: number): void {
    this.cache.delete(key);
    for (const [cachedKey, entry] of this.cache) {
      if (entry.expiresAt <= now) this.cache.delete(cachedKey);
    }
    while (this.cache.size >= FACETS_CACHE_MAX_KEYS) {
      const oldest = this.cache.keys().next();
      if (oldest.done) break;
      this.cache.delete(oldest.value);
    }
    this.cache.set(key, { expiresAt: now + FACETS_CACHE_TTL_MS, value });
  }

  async getJobFacets(query?: PublicJobsQueryDto) {
    // Free-text searches are unbounded in variety: never cache them, so unique
    // q values cannot churn the LRU or grow memory.
    const cacheable = !query?.q;
    const key = facetsCacheKey(query);
    if (cacheable) {
      const hit = this.readCache(key, Date.now());
      if (hit !== undefined) return hit;
    }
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
    if (cacheable) this.writeCache(key, value, Date.now());
    return value;
  }
}
