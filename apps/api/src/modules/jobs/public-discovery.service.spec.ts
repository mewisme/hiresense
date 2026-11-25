import { describe, expect, it, jest } from '@jest/globals';
import { PublicDiscoveryService } from './public-discovery.service';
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
});
