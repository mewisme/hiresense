import { BadRequestException } from '@nestjs/common';
import type { PrismaService } from '../../infrastructure/database/prisma.service';
import type { LocationsRepository } from './locations.repository';
import { LocationsService } from './locations.service';

function makeService(
  overrides: Partial<Record<keyof LocationsRepository, jest.Mock>> = {},
) {
  const repository = {
    findCurrentTree: jest.fn().mockResolvedValue([]),
    findManyByPublicIds: jest.fn().mockResolvedValue([]),
    ...overrides,
  };
  return new LocationsService(repository as unknown as LocationsRepository);
}

describe('LocationsService', () => {
  it('returns provinces with their wards as public IDs only', async () => {
    const service = makeService({
      findCurrentTree: jest.fn().mockResolvedValue([
        {
          publicId: 'PROVINCE0001',
          name: 'Hồ Chí Minh',
          countryCode: 'VN',
          children: [
            {
              publicId: 'WARD00000001',
              name: 'Phường An Hội Tây',
              countryCode: 'VN',
            },
          ],
        },
      ]),
    });
    await expect(service.getTree()).resolves.toEqual({
      items: [
        {
          id: 'PROVINCE0001',
          name: 'Hồ Chí Minh',
          countryCode: 'VN',
          children: [
            {
              id: 'WARD00000001',
              name: 'Phường An Hội Tây',
              countryCode: 'VN',
            },
          ],
        },
      ],
    });
  });

  it('resolves a ward to province, ward and region text, and rejects unknown ids', async () => {
    const service = makeService({
      findManyByPublicIds: jest.fn().mockResolvedValue([
        {
          publicId: 'WARD00000001',
          id: 7n,
          kind: 'WARD',
          name: 'Phường An Hội Tây',
          countryCode: 'VN',
          parentId: 2n,
          parent: { id: 2n, name: 'Hồ Chí Minh', countryCode: 'VN' },
        },
      ]),
    });
    const db = {} as unknown as PrismaService;
    const map = await service.resolveForJobLocations(['WARD00000001'], db);
    expect(map.get('WARD00000001')).toEqual({
      provinceId: 2n,
      wardId: 7n,
      region: 'Hồ Chí Minh',
      ward: 'Phường An Hội Tây',
      countryCode: 'VN',
      displayName: 'Phường An Hội Tây, Hồ Chí Minh',
    });
    await expect(
      service.resolveForJobLocations(['MISSING00000'], db),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
