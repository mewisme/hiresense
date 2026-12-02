import { describe, expect, it, jest } from '@jest/globals';
import {
  PublicDiscoveryService,
  facetsCacheKey,
} from './public-discovery.service';
import { PublicDiscoveryRepository } from './repositories/public-discovery.repository';
import type { PublicJobsQueryDto } from './dto/public-jobs-query.dto';

describe('PublicDiscoveryService', () => {
  it('maps bounded aggregate rows to JSON-safe facet counts', async () => {
    const getJobFacets = jest
      .fn<PublicDiscoveryRepository['getJobFacets']>()
      .mockResolvedValue({
        industries: [{ id: '01K50IND0001', name: 'Software', count: 120n }],
        locations: [{ id: '01K50LOC0001', name: 'Hanoi', count: 80n }],
        employmentTypes: [{ value: 'FULL_TIME', count: 100n }],
        workplaceTypes: [{ value: 'HYBRID', count: 40n }],
        skills: [{ id: '01K50SKL0001', name: 'TypeScript', count: 60n }],
      });
    const service = new PublicDiscoveryService({
      getJobFacets,
    } as unknown as PublicDiscoveryRepository);
    await expect(service.getJobFacets()).resolves.toEqual({
      industries: [{ id: '01K50IND0001', name: 'Software', count: 120 }],
      locations: [{ id: '01K50LOC0001', name: 'Hanoi', count: 80 }],
      employmentTypes: [{ value: 'FULL_TIME', count: 100 }],
      workplaceTypes: [{ value: 'HYBRID', count: 40 }],
      skills: [{ id: '01K50SKL0001', name: 'TypeScript', count: 60 }],
    });
    expect(getJobFacets).toHaveBeenCalledWith(expect.any(Date), {});
  });

  it('caches facet results by filter key and forwards cross-filter query', async () => {
    const getJobFacets = jest
      .fn<PublicDiscoveryRepository['getJobFacets']>()
      .mockResolvedValue({
        industries: [{ id: 'Industry0001', name: 'Tech', count: 10n }],
        locations: [],
        employmentTypes: [],
        workplaceTypes: [],
        skills: [],
      });
    const service = new PublicDiscoveryService({
      getJobFacets,
    } as unknown as PublicDiscoveryRepository);
    const query = { workplaceType: 'REMOTE' } as unknown as PublicJobsQueryDto;
    await service.getJobFacets(query);
    await service.getJobFacets(query);
    expect(getJobFacets).toHaveBeenCalledTimes(1);
    expect(getJobFacets).toHaveBeenCalledWith(
      expect.any(Date),
      expect.objectContaining({ workplaceType: 'REMOTE' }),
    );
    await service.getJobFacets({
      workplaceType: 'ONSITE',
    } as unknown as PublicJobsQueryDto);
    expect(getJobFacets).toHaveBeenCalledTimes(2);
  });

  describe('cache key', () => {
    const key = (query: Record<string, unknown>) =>
      facetsCacheKey(query as unknown as PublicJobsQueryDto);

    it('distinguishes filters and ignores empty values', () => {
      expect(key({})).toBe(key({ q: '', salaryMin: undefined }));
      expect(key({ q: 'a&skillId=b' })).not.toBe(key({ q: 'a', skillId: 'b' }));
      expect(key({ q: 'x' })).not.toBe(key({ companyId: 'x' }));
    });

    it('reuses arrays with the same set regardless of order or duplicates', () => {
      expect(key({ industryId: ['b', 'a', 'a'] })).toBe(
        key({ industryId: ['a', 'b'] }),
      );
      expect(key({ industryId: ['a'] })).not.toBe(
        key({ industryId: ['a', 'b'] }),
      );
    });
  });

  describe('cache lifecycle', () => {
    const rows = {
      industries: [],
      locations: [],
      employmentTypes: [],
      workplaceTypes: [],
      skills: [],
    };

    it('reloads after the TTL and evicts the least recently used key', async () => {
      jest.useFakeTimers();
      try {
        const getJobFacets = jest
          .fn<PublicDiscoveryRepository['getJobFacets']>()
          .mockResolvedValue(rows);
        const service = new PublicDiscoveryService({
          getJobFacets,
        } as unknown as PublicDiscoveryRepository);
        const q = (value: string) =>
          ({ companyId: value }) as unknown as PublicJobsQueryDto;

        await service.getJobFacets(q('first'));
        jest.advanceTimersByTime(299_000);
        await service.getJobFacets(q('first'));
        expect(getJobFacets).toHaveBeenCalledTimes(1);
        jest.advanceTimersByTime(2_000);
        await service.getJobFacets(q('first'));
        expect(getJobFacets).toHaveBeenCalledTimes(2);

        for (let i = 0; i < 256; i += 1) await service.getJobFacets(q(`k${i}`));
        const size = (service as unknown as { cache: Map<string, unknown> })
          .cache.size;
        expect(size).toBe(256);
        getJobFacets.mockClear();
        await service.getJobFacets(q('first'));
        expect(getJobFacets).toHaveBeenCalledTimes(1);
      } finally {
        jest.useRealTimers();
      }
    });

    it('never caches free-text searches', async () => {
      const getJobFacets = jest
        .fn<PublicDiscoveryRepository['getJobFacets']>()
        .mockResolvedValue(rows);
      const service = new PublicDiscoveryService({
        getJobFacets,
      } as unknown as PublicDiscoveryRepository);
      const query = { q: 'backend' } as unknown as PublicJobsQueryDto;

      await service.getJobFacets(query);
      await service.getJobFacets(query);

      expect(getJobFacets).toHaveBeenCalledTimes(2);
      expect(
        (service as unknown as { cache: Map<string, unknown> }).cache.size,
      ).toBe(0);
    });
  });
});
