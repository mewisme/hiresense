import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from '@jest/globals';
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { PublicDiscoveryController } from './public-discovery.controller';
import { PublicDiscoveryService } from './public-discovery.service';
import { PublicJobsQueryDto } from './dto/public-jobs-query.dto';

describe('PublicDiscoveryController HTTP validation', () => {
  let app: INestApplication;
  const facets = {
    industries: [],
    locations: [],
    employmentTypes: [],
    workplaceTypes: [],
    skills: [],
  };
  const getJobFacets = jest
    .fn<PublicDiscoveryService['getJobFacets']>()
    .mockResolvedValue(facets);

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [PublicDiscoveryController],
      providers: [
        { provide: PublicDiscoveryService, useValue: { getJobFacets } },
      ],
    })
      .overrideGuard(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .compile();
    app = module.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();
  });
  beforeEach(() => getJobFacets.mockClear());
  afterAll(async () => {
    await app?.close();
  });

  it('transforms and validates repeated IDs and numeric bounds while preserving facet headers', async () => {
    const response = await request(app.getHttpServer())
      .get('/api/discovery/job-facets')
      .query(
        'q=%20Backend%20&industryId=Industry0001&industryId=Industry0002&skillId=Skill0000001&skillId=Skill0000002&experienceMinMonths=0&experienceMaxMonths=600&salaryMin=0&salaryCurrency=vnd&page=2&limit=50',
      )
      .expect(200);
    expect(response.body).toEqual(facets);
    expect(response.headers['cache-control']).toBe('public, max-age=300');
    expect(response.headers['x-facets-mode']).toBe('cross-filter');
    expect(response.headers.etag).toMatch(/^"[a-f0-9]{16}"$/);
    expect(getJobFacets).toHaveBeenCalledWith(expect.any(PublicJobsQueryDto));
    expect(getJobFacets).toHaveBeenCalledWith(
      expect.objectContaining({
        q: 'Backend',
        industryId: ['Industry0001', 'Industry0002'],
        skillId: ['Skill0000001', 'Skill0000002'],
        experienceMinMonths: 0,
        experienceMaxMonths: 600,
        salaryMin: 0,
        salaryCurrency: 'VND',
        page: 2,
        limit: 50,
      }),
    );
  });

  it.each([
    'unknown=value',
    'industryId=bad',
    'skillId=bad',
    'companyId=bad',
    'experienceMinMonths=-1',
    'experienceMaxMonths=601',
    'salaryMin=-1',
    'salaryCurrency=INVALID',
    'page=0',
    'limit=51',
    'sort=random',
    `q=${'a'.repeat(101)}`,
  ])('rejects invalid query %s before the service', async (query) => {
    await request(app.getHttpServer())
      .get(`/api/discovery/job-facets?${query}`)
      .expect(400);
    expect(getJobFacets).not.toHaveBeenCalled();
  });
});
