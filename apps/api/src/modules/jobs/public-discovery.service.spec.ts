import { describe, expect, it, jest } from '@jest/globals';
import { PublicDiscoveryService } from './public-discovery.service';
import { PublicDiscoveryRepository } from './repositories/public-discovery.repository';

describe('PublicDiscoveryService', () => {
  it('maps bounded aggregate rows to JSON-safe facet counts', async () => {
    const getJobFacets = jest
      .fn<PublicDiscoveryRepository['getJobFacets']>()
      .mockResolvedValue({
        industries: [{ id: '01K50IND0001', name: 'Software', count: 120n }],
        locations: [{ name: 'Hanoi', countryCode: 'VN', count: 80n }],
        employmentTypes: [{ value: 'FULL_TIME', count: 100n }],
        workplaceTypes: [{ value: 'HYBRID', count: 40n }],
        skills: [{ id: '01K50SKL0001', name: 'TypeScript', count: 60n }],
      });
    const service = new PublicDiscoveryService({
      getJobFacets,
    } as unknown as PublicDiscoveryRepository);
    await expect(service.getJobFacets()).resolves.toEqual({
      industries: [{ id: '01K50IND0001', name: 'Software', count: 120 }],
      locations: [{ name: 'Hanoi', countryCode: 'VN', count: 80 }],
      employmentTypes: [{ value: 'FULL_TIME', count: 100 }],
      workplaceTypes: [{ value: 'HYBRID', count: 40 }],
      skills: [{ id: '01K50SKL0001', name: 'TypeScript', count: 60 }],
    });
    expect(getJobFacets).toHaveBeenCalledWith(expect.any(Date));
  });
});
