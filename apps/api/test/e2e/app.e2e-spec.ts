import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../../src/app.module';

// HTTP smoke suite against the real application module. It requires a migrated database,
// a reachable queue backend, and an intentionally absent AI service. Ownership, snapshot
// and race regressions live in core-feature-stability, admin-company-ownership and
// recruitment-notifications e2e suites, which use real fixtures instead of fake tokens.
describe('Application HTTP smoke (e2e)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        transform: true,
        forbidNonWhitelisted: true,
      }),
    );
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
  });

  it('/health (GET) returns liveness', async () => {
    await request(app.getHttpServer())
      .get('/health')
      .expect(200)
      .expect({ status: 'ok' });
  });

  it('/health/ready (GET) is not ready while the AI service is absent', async () => {
    const response = await request(app.getHttpServer())
      .get('/health/ready')
      .expect(503);
    expect(response.body).toMatchObject({ status: 'not_ready' });
  });

  it('/jobs (GET) serves the public list from a migrated database', async () => {
    const response = await request(app.getHttpServer())
      .get('/jobs')
      .expect(200);
    expect(response.body).toHaveProperty('items');
    expect(Array.isArray(response.body.items)).toBe(true);
  });
});
