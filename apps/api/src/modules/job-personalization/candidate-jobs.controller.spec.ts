import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from '@jest/globals';
import {
  ValidationPipe,
  type CanActivate,
  type ExecutionContext,
  type INestApplication,
} from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { CandidateJobsController } from './candidate-jobs.controller';
import { JobPersonalizationService } from './job-personalization.service';

describe('CandidateJobsController HTTP contract', () => {
  let app: INestApplication;
  let authenticated = true;
  const list = jest.fn<JobPersonalizationService['list']>();
  const recordSearch = jest.fn<JobPersonalizationService['recordSearch']>();
  const setActivityLearning =
    jest.fn<JobPersonalizationService['setActivityLearning']>();
  const clearActivityHistory =
    jest.fn<JobPersonalizationService['clearActivityHistory']>();
  const allow: CanActivate = {
    canActivate(context: ExecutionContext) {
      if (!authenticated) return false;
      context.switchToHttp().getRequest<{ user: unknown }>().user = {
        id: 42n,
        roles: ['CANDIDATE'],
      };
      return true;
    },
  };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [CandidateJobsController],
      providers: [
        {
          provide: JobPersonalizationService,
          useValue: {
            list,
            recordSearch,
            setActivityLearning,
            clearActivityHistory,
          },
        },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue(allow)
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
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
  beforeEach(() => {
    authenticated = true;
    list.mockReset();
    recordSearch.mockReset();
    setActivityLearning.mockReset();
    clearActivityHistory.mockReset();
  });
  afterAll(async () => {
    await app?.close();
  });

  it('takes identity from the session, validates filters, and never caches', async () => {
    list.mockResolvedValue({
      items: [],
      pagination: { page: 2, limit: 5, total: 0, totalPages: 0 },
      personalization: {
        status: 'NO_SIGNALS',
        activityLearningEnabled: true,
        pendingCvCount: 0,
      },
    });
    const response = await request(app.getHttpServer())
      .get('/api/candidates/me/jobs')
      .query('q=%20react%20&skillId=Skill0000001&page=2&limit=5')
      .expect(200);
    expect(response.headers['cache-control']).toBe('private, no-store');
    expect(response.body.personalization.status).toBe('NO_SIGNALS');
    expect(list).toHaveBeenCalledWith(
      42n,
      expect.objectContaining({
        q: 'react',
        skillId: ['Skill0000001'],
        page: 2,
        limit: 5,
      }),
    );
  });

  it.each([
    ['candidateId=Candidate001', 'client-chosen identity'],
    ['sort=latest', 'sort (relevance is implied)'],
    ['limit=51', 'out-of-range limit'],
    ['skillId=bad!', 'malformed public ID'],
  ])('rejects %s (%s)', async (query) => {
    await request(app.getHttpServer())
      .get('/api/candidates/me/jobs')
      .query(query)
      .expect(400);
    expect(list).not.toHaveBeenCalled();
  });

  it('answers unauthenticated callers without touching the service', async () => {
    authenticated = false;
    await request(app.getHttpServer())
      .get('/api/candidates/me/jobs')
      .expect(403);
    expect(list).not.toHaveBeenCalled();
  });

  it('records a search as 204 and rejects paging or unknown fields', async () => {
    recordSearch.mockResolvedValue();
    const ok = await request(app.getHttpServer())
      .post('/api/candidates/me/jobs/search-signals')
      .send({ q: 'react', industryId: ['Industry0001'] })
      .expect(204);
    expect(ok.headers['cache-control']).toBe('private, no-store');
    expect(recordSearch).toHaveBeenCalledWith(
      42n,
      expect.objectContaining({ q: 'react', industryId: ['Industry0001'] }),
    );
    await request(app.getHttpServer())
      .post('/api/candidates/me/jobs/search-signals')
      .send({ q: 'react', page: 2 })
      .expect(400);
    await request(app.getHttpServer())
      .post('/api/candidates/me/jobs/search-signals')
      .send({ q: 'react', candidateId: 'x' })
      .expect(400);
    expect(recordSearch).toHaveBeenCalledTimes(1);
  });

  it('requires an exact boolean for the learning preference', async () => {
    setActivityLearning.mockResolvedValue({
      available: true,
      activityLearningEnabled: false,
      historyResetAt: null,
    });
    await request(app.getHttpServer())
      .patch('/api/candidates/me/jobs/preferences')
      .send({ activityLearningEnabled: 'false' })
      .expect(400);
    await request(app.getHttpServer())
      .patch('/api/candidates/me/jobs/preferences')
      .send({})
      .expect(400);
    await request(app.getHttpServer())
      .patch('/api/candidates/me/jobs/preferences')
      .send({ activityLearningEnabled: false })
      .expect(200);
    expect(setActivityLearning).toHaveBeenCalledWith(42n, false);
  });

  it('clears history with 204', async () => {
    clearActivityHistory.mockResolvedValue();
    await request(app.getHttpServer())
      .delete('/api/candidates/me/jobs/history')
      .expect(204);
    expect(clearActivityHistory).toHaveBeenCalledWith(42n);
  });
});
