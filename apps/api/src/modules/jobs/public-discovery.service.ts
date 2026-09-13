import { Injectable } from '@nestjs/common';
import { PublicDiscoveryRepository } from './repositories/public-discovery.repository';

@Injectable()
export class PublicDiscoveryService {
  constructor(private readonly repository: PublicDiscoveryRepository) {}

  async getJobFacets() {
    const result = await this.repository.getJobFacets(new Date());
    return {
      industries: result.industries.map((item) => ({
        id: item.id,
        name: item.name,
        count: Number(item.count),
      })),
      locations: result.locations.map((item) => ({
        name: item.name,
        countryCode: item.countryCode,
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
  }
}
