import { describe, expect, it } from '@jest/globals';
import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { CreateCandidateRecommendationRunDto } from './create-candidate-recommendation-run.dto';
import { RecommendationItemsQueryDto } from './recommendation-items-query.dto';

const pipe = new ValidationPipe({
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
});

describe('recommendation request boundaries', () => {
  it.each(['page', 'limit', 'minScore'])(
    'rejects %s in generation input instead of silently changing run identity',
    async (field) => {
      await expect(
        pipe.transform(
          { [field]: 1 },
          { type: 'body', metatype: CreateCandidateRecommendationRunDto },
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
    },
  );

  it.each([
    { page: '0' },
    { page: '1.5' },
    { page: 'NaN' },
    { limit: '0' },
    { limit: '51' },
    { limit: 'Infinity' },
  ])('rejects invalid cached pagination %j', async (input) => {
    await expect(
      pipe.transform(input, {
        type: 'query',
        metatype: RecommendationItemsQueryDto,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('allows the maximum cached page size without admitting generation filters', async () => {
    const input = (await pipe.transform(
      { page: '2', limit: '50' },
      { type: 'query', metatype: RecommendationItemsQueryDto },
    )) as RecommendationItemsQueryDto;
    expect({ page: input.page, limit: input.limit }).toEqual({
      page: 2,
      limit: 50,
    });
    await expect(
      pipe.transform(
        { page: '2', location: 'Hanoi' },
        { type: 'query', metatype: RecommendationItemsQueryDto },
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
