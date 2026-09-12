import { describe, expect, it, jest } from '@jest/globals';
import type { PrismaService } from '../../../infrastructure/database/prisma.service';
import { IndustriesRepository } from './industries.repository';

describe('IndustriesRepository', () => {
  it('normalizes and deduplicates industry names while preserving first-seen order', async () => {
    const upsert = jest.fn(
      async ({
        create,
      }: {
        create: { name: string; normalizedName: string };
      }) => ({
        id: `industry-${create.normalizedName}`,
        ...create,
      }),
    );
    const repository = new IndustriesRepository({
      industry: { upsert },
    } as unknown as PrismaService);

    const result = await repository.upsertByNames([
      '  Financial   Services ',
      'financial services',
      'Healthcare',
      'HEALTHCARE',
    ]);

    expect(upsert).toHaveBeenCalledTimes(2);
    expect(upsert).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        where: { normalizedName: 'financial services' },
        create: {
          name: 'Financial Services',
          normalizedName: 'financial services',
        },
      }),
    );
    expect(upsert).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        where: { normalizedName: 'healthcare' },
        create: { name: 'Healthcare', normalizedName: 'healthcare' },
      }),
    );
    expect(result.map((item) => item.normalizedName)).toEqual([
      'financial services',
      'healthcare',
    ]);
  });
});
