import { Controller, Get, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerModule } from '@nestjs/throttler';
import request from 'supertest';
import { PublicDiscoveryController } from '../../modules/jobs/public-discovery.controller';
import { PublicJobsController } from '../../modules/jobs/public-jobs.controller';
import { RateLimitExpensiveOperation } from './rate-limit-expensive-operation.decorator';
import {
  isPublicBrowseRoute,
  RateLimitPublicBrowse,
} from './rate-limit-public-browse.decorator';

@Controller('probe')
class ProbeController {
  @Get('browse')
  @RateLimitPublicBrowse()
  browse() {
    return { ok: true };
  }

  @Get('expensive')
  @RateLimitExpensiveOperation()
  expensive() {
    return { ok: true };
  }
}

describe('RateLimitPublicBrowse', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [
        ThrottlerModule.forRoot({
          throttlers: [
            {
              name: 'expensive',
              limit: 1,
              ttl: 60_000,
              skipIf: (context) => isPublicBrowseRoute(context),
            },
            {
              name: 'public',
              limit: 3,
              ttl: 60_000,
              skipIf: (context) => !isPublicBrowseRoute(context),
            },
          ],
        }),
      ],
      controllers: [ProbeController],
    }).compile();
    app = module.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('applies only the generous public limit to browse routes', async () => {
    const server = app.getHttpServer();
    for (let i = 0; i < 3; i += 1)
      await request(server).get('/probe/browse').expect(200);
    await request(server).get('/probe/browse').expect(429);
  });

  it('keeps the strict expensive limit off browse routes and on expensive ones', async () => {
    const server = app.getHttpServer();
    await request(server).get('/probe/expensive').expect(200);
    await request(server).get('/probe/expensive').expect(429);
  });

  it('marks public job search and facets as browse routes', () => {
    expect(
      Reflect.getMetadata(
        'hiresense:rate-limit-public-browse',
        PublicJobsController.prototype.list,
      ),
    ).toBe(true);
    expect(
      Reflect.getMetadata(
        'hiresense:rate-limit-public-browse',
        PublicDiscoveryController.prototype.getJobFacets,
      ),
    ).toBe(true);
  });
});
