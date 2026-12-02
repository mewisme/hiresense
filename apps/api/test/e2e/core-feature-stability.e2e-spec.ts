import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ConfigService } from '@nestjs/config';
import { GoneException, ServiceUnavailableException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { Readable } from 'node:stream';
import request from 'supertest';
import { Client } from 'pg';
import type {
  Application,
  AiPipelineVersion,
  FileObject,
  Resume,
  ResumeVersion,
  ResumeParseRun,
} from '../../src/generated/prisma/client';
import { PrismaService } from '../../src/infrastructure/database/prisma.service';
import { noopRealtime } from '../helpers/noop-realtime';
import { MetricsService } from '../../src/infrastructure/metrics/metrics.service';
import {
  ApplicationsRepository,
  type RecruiterApplicationsQuery,
} from '../../src/modules/applications/repositories/applications.repository';
import { toRecruiterApplicationListItemResponse } from '../../src/modules/applications/mappers/recruiter-application-response.mapper';
import { ApplicationMatchRunsRepository } from '../../src/modules/matching/repositories/application-match-runs.repository';
import { MATCHING_HYBRID_PIPELINE_CODE } from '../../src/modules/matching/constants/matching.constants';
import { UsersRepository } from '../../src/modules/users/repositories/users.repository';
import { ResumeParseRunsRepository } from '../../src/modules/resume-parsing/repositories/resume-parse-runs.repository';
import {
  createCoreFeatureFixture,
  disposeCoreFeatureFixture,
  type CoreFeatureFixture,
} from '../helpers/core-feature-stability.fixture';
import { UsersService } from '../../src/modules/users/users.service';
import { AuthService } from '../../src/modules/auth/auth.service';
import { AuthSessionsRepository } from '../../src/modules/auth/repositories/auth-sessions.repository';
import { AuthTokensRepository } from '../../src/modules/auth/repositories/auth-tokens.repository';
import { TokenService } from '../../src/modules/auth/services/token.service';
import { PasswordService } from '../../src/modules/auth/services/password.service';
import type { EmailVerificationRateLimitService } from '../../src/modules/auth/services/email-verification-rate-limit.service';
import type { EmailService } from '../../src/infrastructure/email/email.service';
import { JwtAuthGuard } from '../../src/modules/auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../src/modules/auth/guards/roles.guard';
import { AccountController } from '../../src/modules/account/account.controller';
import { AccountService } from '../../src/modules/account/account.service';
import { FileObjectsRepository } from '../../src/modules/files/repositories/file-objects.repository';
import type { FileStorageService } from '../../src/modules/files/file-storage.service';

// Never fall back to the application's database. Only the explicit disposable target is accepted.
const databaseUrl = process.env.CORE_STABILITY_DATABASE_URL;
if (!databaseUrl)
  throw new Error(
    'CORE_STABILITY_DATABASE_URL must identify the disposable coreqa PostgreSQL database',
  );
const target = new URL(databaseUrl);
if (
  !/^coreqa(?:_[a-z0-9_]+)?$/.test(target.pathname.slice(1)) ||
  !['127.0.0.1', 'localhost'].includes(target.hostname)
)
  throw new Error(
    'Core stability SQL regressions require an isolated local coreqa database',
  );

function connectPrisma(url = databaseUrl!): PrismaService {
  return new PrismaService(
    new ConfigService({ database: { url, maxConnections: 10 } }),
  );
}

interface MatchingFixtureSource {
  file: FileObject;
  resume: Resume;
  version: ResumeVersion;
  parse: ResumeParseRun;
  application: Application;
  pipeline: AiPipelineVersion;
}

function createAuth(prisma: PrismaService) {
  const config = new ConfigService({
    auth: {
      accessTokenSecret: randomBytes(48).toString('base64url'),
      refreshTokenSecret: randomBytes(48).toString('base64url'),
      accessTokenTtl: '15m',
      refreshTokenTtl: '1d',
    },
  });
  const sessions = new AuthSessionsRepository(prisma);
  const tokens = new TokenService(new JwtService(), config);
  const users = new UsersService(new UsersRepository(prisma));
  const service = new AuthService(
    prisma,
    users,
    sessions,
    new AuthTokensRepository(prisma),
    new PasswordService(),
    tokens,
    { send: async () => undefined } as unknown as EmailService,
    { allow: async () => true } as unknown as EmailVerificationRateLimitService,
    config,
  );
  return { service, users, sessions, tokens };
}

async function addResume(
  prisma: PrismaService,
  fixture: CoreFeatureFixture,
  candidateIndex: number,
) {
  const candidate = fixture.candidates[candidateIndex]!;
  const pipeline = await prisma.aiPipelineVersion.findUniqueOrThrow({
    where: { code: 'resume-parser-v2.1' },
  });
  const file = await prisma.fileObject.create({
    data: {
      storageProvider: 'CORE_QA',
      bucket: 'resumes',
      objectKey: `${fixture.nonce}/${candidateIndex}.pdf`,
      originalFilename: 'core.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 4n,
      uploadedByUserId: candidate.user.id,
      status: 'ACTIVE',
    },
  });
  const resume = await prisma.resume.create({
    data: {
      candidateProfileId: candidate.profile!.id,
      name: `Core ${fixture.nonce}`,
      isDefault: true,
    },
  });
  const version = await prisma.resumeVersion.create({
    data: {
      resumeId: resume.id,
      versionNo: 1,
      fileObjectId: file.id,
      createdByUserId: candidate.user.id,
    },
  });
  await prisma.resume.update({
    where: { id: resume.id },
    data: { currentVersionId: version.id },
  });
  const parse = await prisma.resumeParseRun.create({
    data: {
      resumeVersionId: version.id,
      pipelineVersionId: pipeline.id,
      status: 'SUCCEEDED',
      rawText: 'TypeScript backend developer',
      completedAt: new Date(),
    },
  });
  return { file, resume, version, parse };
}

async function apply(
  prisma: PrismaService,
  fixture: CoreFeatureFixture,
  candidateIndex: number,
  versionId: bigint,
) {
  // The snapshot pin is the newest succeeded parse of the submitted version.
  const parse = await prisma.resumeParseRun.findFirst({
    where: { resumeVersionId: versionId, status: 'SUCCEEDED' },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: { id: true },
  });
  return prisma.application.create({
    data: {
      jobId: fixture.job.id,
      jobVersionId: fixture.jobVersion.id,
      candidateProfileId: fixture.candidates[candidateIndex]!.profile!.id,
      resumeVersionId: versionId,
      resumeParseRunId: parse?.id ?? null,
      currentStageId: fixture.appliedStageId,
    },
  });
}

const result = {
  overallScore: 85,
  components: [
    {
      componentCode: 'SKILL_EXACT',
      rawScore: 85,
      weight: '1.0000',
      weightedScore: 85,
      details: { status: 'SCORED' },
    },
  ],
  skillResults: [],
};

describe('Core feature stability against disposable PostgreSQL', () => {
  jest.setTimeout(120_000);
  let prisma: PrismaService;
  let fixture: CoreFeatureFixture;
  let runs: ApplicationMatchRunsRepository;
  let applications: ApplicationsRepository;

  beforeAll(async () => {
    prisma = connectPrisma();
    await prisma.$connect();
    runs = new ApplicationMatchRunsRepository(prisma);
    applications = new ApplicationsRepository(prisma, new MetricsService());
  });
  beforeEach(async () => {
    fixture = await createCoreFeatureFixture(prisma);
  });
  afterEach(async () => {
    if (fixture) await disposeCoreFeatureFixture(prisma, fixture);
  });
  afterAll(async () => {
    await prisma?.$disconnect();
  });

  async function setup(candidateIndex = 0) {
    const resume = await addResume(prisma, fixture, candidateIndex);
    const application = await apply(
      prisma,
      fixture,
      candidateIndex,
      resume.version.id,
    );
    const pipeline = await prisma.aiPipelineVersion.findUniqueOrThrow({
      where: { code: MATCHING_HYBRID_PIPELINE_CODE },
    });
    return { ...resume, application, pipeline };
  }
  async function pending(source: MatchingFixtureSource, suffix = '') {
    return runs.createOrReusePending({
      applicationId: source.application.id,
      jobVersionId: fixture.jobVersion.id,
      resumeParseRunId: source.parse.id,
      pipelineVersionId: source.pipeline.id,
      idempotencyKey: `application-match-v2:${source.application.id}:${fixture.jobVersion.id}:${source.parse.id}:${source.pipeline.id}${suffix}`,
    });
  }

  it('allows two candidates on one published version and rejects only the same candidate duplicate', async () => {
    const first = await setup();
    const second = await addResume(prisma, fixture, 1);
    const secondApplication = await apply(
      prisma,
      fixture,
      1,
      second.version.id,
    );
    expect(secondApplication.jobVersionId).toBe(first.application.jobVersionId);
    await expect(
      apply(prisma, fixture, 0, first.version.id),
    ).rejects.toMatchObject({ code: 'P2002' });
    expect(
      await prisma.application.count({ where: { jobId: fixture.job.id } }),
    ).toBe(2);
  });

  it.each(['DISABLED', 'DELETED'])(
    'never activates %s and rolls back verification consumption',
    async (status) => {
      const user = fixture.candidates[0].user;
      await prisma.user.update({
        where: { id: user.id },
        data: { status, emailVerifiedAt: null },
      });
      const rawToken = randomBytes(32).toString('base64url');
      const token = await prisma.authToken.create({
        data: {
          userId: user.id,
          tokenType: 'EMAIL_VERIFICATION',
          tokenHash: createHash('sha256').update(rawToken).digest('hex'),
          expiresAt: new Date(Date.now() + 60_000),
        },
      });
      const auth = createAuth(prisma).service;
      await expect(
        auth.verifyEmail(rawToken, 'Fresh-password-123'),
      ).rejects.toThrow('invalid or expired');
      await expect(
        auth.login(
          { email: user.email, password: fixture.candidates[0].password },
          {},
        ),
      ).rejects.toThrow('Account is not active');
      expect(
        (await prisma.user.findUniqueOrThrow({ where: { id: user.id } }))
          .status,
      ).toBe(status);
      expect(
        (await prisma.authToken.findUniqueOrThrow({ where: { id: token.id } }))
          .consumedAt,
      ).toBeNull();
    },
  );

  it('verifies a pending user, logs in, and preserves consumed-token idempotence without reactivation', async () => {
    const candidate = fixture.candidates[0];
    await prisma.user.update({
      where: { id: candidate.user.id },
      data: { status: 'PENDING_VERIFICATION', emailVerifiedAt: null },
    });
    const rawToken = randomBytes(32).toString('base64url');
    await prisma.authToken.create({
      data: {
        userId: candidate.user.id,
        tokenType: 'EMAIL_VERIFICATION',
        tokenHash: createHash('sha256').update(rawToken).digest('hex'),
        expiresAt: new Date(Date.now() + 60_000),
      },
    });
    const newPassword = 'Fresh-password-123';
    const auth = createAuth(prisma).service;
    expect(await auth.verifyEmail(rawToken, newPassword)).toEqual({
      verified: true,
    });
    expect(
      (
        await auth.login(
          { email: candidate.user.email, password: newPassword },
          {},
        )
      ).accessToken,
    ).toBeTruthy();
    await prisma.user.update({
      where: { id: candidate.user.id },
      data: { status: 'DISABLED' },
    });
    await expect(auth.verifyEmail(rawToken, newPassword)).rejects.toThrow(
      'invalid or expired',
    );
    expect(
      (
        await prisma.user.findUniqueOrThrow({
          where: { id: candidate.user.id },
        })
      ).status,
    ).toBe('DISABLED');
  });

  it('streams avatar bytes through real authenticated HTTP without using the persisted CDN URL', async () => {
    const auth = createAuth(prisma);
    const candidate = fixture.candidates[0];
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jwZkAAAAASUVORK5CYII=',
      'base64',
    );
    const file = await prisma.fileObject.create({
      data: {
        storageProvider: 'CORE_QA',
        bucket: 'avatars',
        objectKey: `${fixture.nonce}/avatar.png`,
        originalFilename: 'avatar.png',
        mimeType: 'image/png',
        sizeBytes: BigInt(png.length),
        uploadedByUserId: candidate.user.id,
        status: 'ACTIVE',
      },
    });
    await prisma.user.update({
      where: { id: candidate.user.id },
      data: {
        avatarFileObjectId: file.id,
        avatarUrl: 'https://expired.invalid/signed.png',
      },
    });
    let providerError: Error | null = null;
    const externalStorage = {
      open: async (id: bigint) => {
        expect(id).toBe(file.id);
        if (providerError) throw providerError;
        return {
          fileObject: file,
          stream: Readable.from(png),
          contentType: file.mimeType,
          sizeBytes: file.sizeBytes,
        };
      },
    } as unknown as FileStorageService;
    const account = new AccountService(
      prisma,
      auth.users,
      externalStorage,
      new FileObjectsRepository(prisma),
      noopRealtime,
    );
    const module = await Test.createTestingModule({
      controllers: [AccountController],
      providers: [
        { provide: AccountService, useValue: account },
        { provide: TokenService, useValue: auth.tokens },
        { provide: AuthSessionsRepository, useValue: auth.sessions },
        JwtAuthGuard,
        RolesGuard,
      ],
    }).compile();
    const app = module.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();
    try {
      const session = await auth.service.login(
        { email: candidate.user.email, password: candidate.password },
        {},
      );
      const other = await auth.service.login(
        {
          email: fixture.candidates[1].user.email,
          password: fixture.candidates[1].password,
        },
        {},
      );
      await request(app.getHttpServer()).get('/api/account/avatar').expect(401);
      await request(app.getHttpServer())
        .get('/api/account/avatar')
        .auth(other.accessToken, { type: 'bearer' })
        .expect(404);
      const response = await request(app.getHttpServer())
        .get('/api/account/avatar?v=ignored-object-selector')
        .auth(session.accessToken, { type: 'bearer' })
        .expect(200);
      expect(response.body).toEqual(png);
      expect(response.headers).toMatchObject({
        'content-type': 'image/png',
        'cache-control': 'private, no-store',
        'content-disposition': 'inline',
        'x-content-type-options': 'nosniff',
      });
      for (const error of [
        new GoneException('Unavailable'),
        new ServiceUnavailableException('Unavailable'),
      ]) {
        providerError = error;
        await request(app.getHttpServer())
          .get('/api/account/avatar')
          .auth(session.accessToken, { type: 'bearer' })
          .expect(error.getStatus());
      }
      providerError = null;
      await prisma.fileObject.update({
        where: { id: file.id },
        data: { uploadedByUserId: fixture.candidates[1].user.id },
      });
      await request(app.getHttpServer())
        .get('/api/account/avatar')
        .auth(session.accessToken, { type: 'bearer' })
        .expect(404);
    } finally {
      await app.close();
    }
  });

  it('concurrent identical enqueue tuples reuse the unique winner; a new parse gets a new identity', async () => {
    const source = await setup();
    const [a, b] = await Promise.all([pending(source), pending(source)]);
    expect(a.id).toBe(b.id);
    const parse = await prisma.resumeParseRun.create({
      data: {
        resumeVersionId: source.version.id,
        pipelineVersionId: source.parse.pipelineVersionId,
        status: 'SUCCEEDED',
      },
    });
    const next = await pending({ ...source, parse });
    expect(next.id).not.toBe(a.id);
    expect(
      await prisma.applicationMatchRun.count({
        where: { applicationId: source.application.id },
      }),
    ).toBe(2);
  });

  it('healthy duplicate delivery cannot replace the execution owner; heartbeat, not old start, determines staleness', async () => {
    const source = await setup();
    const run = await pending(source);
    const claim = await runs.claim(run.publicId);
    expect(claim).not.toBeNull();
    expect(await runs.claim(run.publicId)).toBeNull();
    await prisma.applicationMatchRun.update({
      where: { id: run.id },
      data: { startedAt: new Date(0) },
    });
    expect(
      await runs.resetStaleProcessingToPending(new Date(Date.now() - 30_000)),
    ).toEqual([]);
    expect(await runs.heartbeat(run.id, claim!.claimToken)).toBe(true);
    expect(
      (
        await prisma.applicationMatchRun.findUniqueOrThrow({
          where: { id: run.id },
        })
      ).claimToken,
    ).toBe(claim!.claimToken);
  });

  it('fences every stale-owner write before children and permits one new-owner publication', async () => {
    const source = await setup();
    const run = await pending(source);
    const old = (await runs.claim(run.publicId))!;
    await prisma.applicationMatchRun.update({
      where: { id: run.id },
      data: { heartbeatAt: new Date(0) },
    });
    expect(
      await runs.resetStaleProcessingToPending(new Date(Date.now() - 30_000)),
    ).toEqual([run.publicId]);
    const owner = (await runs.claim(run.publicId))!;
    expect(owner.claimToken).not.toBe(old.claimToken);
    expect(await runs.heartbeat(run.id, old.claimToken)).toBe(false);
    expect(
      await runs.markRetryPending(run.id, old.claimToken, {
        errorCode: 'AI_TIMEOUT',
        errorMessage: 'old',
      }),
    ).toBe(false);
    expect(
      await runs.markFailed(run.id, old.claimToken, {
        errorCode: 'MATCHING_FAILED',
        errorMessage: 'old',
      }),
    ).toBe(false);
    expect(
      await runs.persistSucceeded(run.id, old.claimToken, result, {
        makeCurrent: true,
      }),
    ).toBe(false);
    expect(
      await prisma.matchScoreComponent.count({ where: { matchRunId: run.id } }),
    ).toBe(0);
    expect(
      await runs.persistSucceeded(run.id, owner.claimToken, result, {
        makeCurrent: true,
      }),
    ).toBe(true);
    expect(
      await runs.persistSucceeded(run.id, owner.claimToken, result, {
        makeCurrent: true,
      }),
    ).toBe(false);
    expect(
      await prisma.matchScoreComponent.count({ where: { matchRunId: run.id } }),
    ).toBe(1);
    expect(
      (
        await prisma.application.findUniqueOrThrow({
          where: { id: source.application.id },
        })
      ).currentMatchRunId,
    ).toBe(run.id);
  });

  it('rolls children and run publication back together on a child constraint error', async () => {
    const source = await setup();
    const run = await pending(source);
    const owner = (await runs.claim(run.publicId))!;
    await expect(
      runs.persistSucceeded(
        run.id,
        owner.claimToken,
        {
          ...result,
          components: [result.components[0]!, result.components[0]!],
        },
        { makeCurrent: true },
      ),
    ).rejects.toMatchObject({ code: 'P2002' });
    expect(
      await prisma.matchScoreComponent.count({ where: { matchRunId: run.id } }),
    ).toBe(0);
    expect(
      (
        await prisma.applicationMatchRun.findUniqueOrThrow({
          where: { id: run.id },
        })
      ).status,
    ).toBe('PROCESSING');
    expect(
      (
        await prisma.application.findUniqueOrThrow({
          where: { id: source.application.id },
        })
      ).currentMatchRunId,
    ).toBeNull();
  });

  it('releases a retry to PENDING then publishes once on the next claim, with semantic historical-only results', async () => {
    const source = await setup();
    const run = await pending(source);
    const first = (await runs.claim(run.publicId))!;
    expect(
      await runs.markRetryPending(run.id, first.claimToken, {
        errorCode: 'AI_TIMEOUT',
        errorMessage: 'retry',
      }),
    ).toBe(true);
    expect(
      await prisma.applicationMatchRun.findUniqueOrThrow({
        where: { id: run.id },
      }),
    ).toMatchObject({
      status: 'PENDING',
      claimToken: null,
      heartbeatAt: null,
      completedAt: null,
    });
    const second = (await runs.claim(run.publicId))!;
    expect(
      await runs.persistSucceeded(run.id, second.claimToken, result, {
        makeCurrent: false,
      }),
    ).toBe(true);
    expect(
      (
        await prisma.application.findUniqueOrThrow({
          where: { id: source.application.id },
        })
      ).currentMatchRunId,
    ).toBeNull();
    expect(
      await prisma.matchScoreComponent.count({ where: { matchRunId: run.id } }),
    ).toBe(1);
  });

  it('does not let an older compatible run or older parse replace a newer current result', async () => {
    const source = await setup();
    const oldRun = await pending(source, ':old');
    const oldOwner = (await runs.claim(oldRun.publicId))!;
    const newRun = await pending(source, ':new');
    const newOwner = (await runs.claim(newRun.publicId))!;
    expect(
      await runs.persistSucceeded(newRun.id, newOwner.claimToken, result, {
        makeCurrent: true,
      }),
    ).toBe(true);
    expect(
      await runs.persistSucceeded(oldRun.id, oldOwner.claimToken, result, {
        makeCurrent: true,
      }),
    ).toBe(true);
    expect(
      (
        await prisma.application.findUniqueOrThrow({
          where: { id: source.application.id },
        })
      ).currentMatchRunId,
    ).toBe(newRun.id);
    const oldParseRun = await pending(source, ':stale-parse');
    const owner = (await runs.claim(oldParseRun.publicId))!;
    await prisma.resumeParseRun.create({
      data: {
        resumeVersionId: source.version.id,
        pipelineVersionId: source.parse.pipelineVersionId,
        status: 'SUCCEEDED',
        createdAt: new Date(Date.now() + 1000),
      },
    });
    expect(
      await runs.persistSucceeded(oldParseRun.id, owner.claimToken, result, {
        makeCurrent: true,
      }),
    ).toBe(true);
    expect(
      (
        await prisma.application.findUniqueOrThrow({
          where: { id: source.application.id },
        })
      ).currentMatchRunId,
    ).toBe(newRun.id);
  });

  it('audit: fenced workload and pinned snapshot', async () => {
    const source = await setup();
    const current = async () =>
      (
        await prisma.application.findUniqueOrThrow({
          where: { id: source.application.id },
        })
      ).currentMatchRunId;

    // The run for the pinned snapshot becomes current although a newer parse
    // of the same CV exists.
    const run = await pending(source);
    const owner = (await runs.claim(run.publicId))!;
    await prisma.resumeParseRun.create({
      data: {
        resumeVersionId: source.version.id,
        pipelineVersionId: source.parse.pipelineVersionId,
        status: 'SUCCEEDED',
        createdAt: new Date(Date.now() + 1000),
      },
    });
    expect(
      await runs.persistSucceeded(run.id, owner.claimToken, result, {
        makeCurrent: true,
      }),
    ).toBe(true);
    expect(await current()).toBe(run.id);

    // A missing pointer is repaired from the existing SUCCEEDED run without
    // rewriting history.
    await prisma.application.update({
      where: { id: source.application.id },
      data: { currentMatchRunId: null },
    });
    expect(await runs.repairCurrent(source.application.id)).toBe(true);
    expect(await current()).toBe(run.id);
    expect(
      (
        await prisma.applicationMatchRun.findUniqueOrThrow({
          where: { id: run.id },
        })
      ).status,
    ).toBe('SUCCEEDED');

    // Withdrawn applications are never repaired.
    await prisma.application.update({
      where: { id: source.application.id },
      data: { currentMatchRunId: null, withdrawnAt: new Date() },
    });
    expect(await runs.repairCurrent(source.application.id)).toBe(false);
    expect(await current()).toBeNull();

    // Parse runs fence a stale owner exactly like match runs.
    const parseRuns = new ResumeParseRunsRepository(prisma);
    const queued = await prisma.resumeParseRun.create({
      data: {
        resumeVersionId: source.version.id,
        pipelineVersionId: source.parse.pipelineVersionId,
        status: 'PENDING',
      },
    });
    const first = (await parseRuns.claim(queued.publicId))!;
    expect(await parseRuns.claim(queued.publicId)).toBeNull();
    await prisma.resumeParseRun.update({
      where: { id: queued.id },
      data: { heartbeatAt: new Date(0) },
    });
    expect(
      await parseRuns.resetStaleProcessingToPending(
        new Date(Date.now() - 30_000),
      ),
    ).toContain(queued.publicId);
    const second = (await parseRuns.claim(queued.publicId))!;
    expect(second.claimToken).not.toBe(first.claimToken);
    expect(await parseRuns.heartbeat(queued.id, first.claimToken)).toBe(false);
    expect(
      await prisma.$transaction((tx) =>
        parseRuns.lockClaim(queued.id, first.claimToken, tx),
      ),
    ).toBe(false);
    expect(
      await parseRuns.markSucceeded(queued.id, first.claimToken, {
        rawText: 'old',
      }),
    ).toBe(false);
    expect(
      await parseRuns.markSucceeded(queued.id, second.claimToken, {
        rawText: 'new',
      }),
    ).toBe(true);
  });

  it('serializes concurrent avatar swaps on the user row and returns the actual displaced pointer', async () => {
    const user = fixture.candidates[0].user;
    const users = new UsersRepository(prisma);
    const files = await Promise.all(
      ['old', 'a', 'b'].map((name) =>
        prisma.fileObject.create({
          data: {
            storageProvider: 'CORE_QA',
            bucket: 'avatars',
            objectKey: `${fixture.nonce}/${name}.png`,
            originalFilename: `${name}.png`,
            mimeType: 'image/png',
            sizeBytes: 1n,
            uploadedByUserId: user.id,
            status: 'ACTIVE',
          },
        }),
      ),
    );
    await prisma.user.update({
      where: { id: user.id },
      data: { avatarFileObjectId: files[0]!.id },
    });
    const swap = (id: bigint) =>
      prisma.$transaction(async (tx) => {
        const locked = (await users.lockAvatarOwnerById(user.id, tx))!;
        await users.updateAvatar(
          user.id,
          id,
          `/api/account/avatar?v=${id}`,
          tx,
        );
        return locked.avatarFileObjectId;
      });
    const displaced = await Promise.all([
      swap(files[1]!.id),
      swap(files[2]!.id),
    ]);
    const final = (
      await prisma.user.findUniqueOrThrow({ where: { id: user.id } })
    ).avatarFileObjectId;
    expect(displaced).toContain(files[0]!.id);
    expect(displaced).not.toContain(final);
    expect(new Set([...displaced, final])).toEqual(
      new Set(files.map((file) => file.id)),
    );
  });

  it('uses one eligible score for cutoff, both sort modes, mapper and count, including zero/null', async () => {
    const first = await setup();
    const second = await setup(1);
    const baseline = await prisma.aiPipelineVersion.findUniqueOrThrow({
      where: { code: 'matching-baseline-v1' },
    });
    const baseRun = await prisma.applicationMatchRun.create({
      data: {
        applicationId: first.application.id,
        jobVersionId: fixture.jobVersion.id,
        resumeParseRunId: first.parse.id,
        pipelineVersionId: baseline.id,
        status: 'SUCCEEDED',
        overallScore: 90,
      },
    });
    const hybrid = await prisma.applicationMatchRun.create({
      data: {
        applicationId: second.application.id,
        jobVersionId: fixture.jobVersion.id,
        resumeParseRunId: second.parse.id,
        pipelineVersionId: second.pipeline.id,
        status: 'SUCCEEDED',
        overallScore: 85,
      },
    });
    await prisma.application.update({
      where: { id: first.application.id },
      data: { currentMatchRunId: baseRun.id },
    });
    await prisma.application.update({
      where: { id: second.application.id },
      data: { currentMatchRunId: hybrid.id },
    });
    const query: RecruiterApplicationsQuery = {
      actor: { id: fixture.recruiter.user.id, roles: ['RECRUITER'] },
      companyIds: [fixture.company.publicId],
      jobIds: [fixture.job.publicId],
      sortBy: 'MATCH_SCORE',
      sortDirection: 'desc',
      rankingPipelineCode: MATCHING_HYBRID_PIPELINE_CODE,
      jobVersionId: fixture.jobVersion.id,
      minScore: 80,
      now: new Date(),
      skip: 0,
      take: 1,
    };
    for (const sortBy of ['MATCH_SCORE', 'APPLIED_AT'] as const) {
      for (const sortDirection of ['asc', 'desc'] as const) {
        const filtered = { ...query, sortBy, sortDirection };
        expect(await applications.countRecruiterApplications(filtered)).toBe(1);
        const rows = await applications.findRecruiterApplications(filtered);
        expect(rows.map((row) => row.id)).toEqual([second.application.id]);
        expect(
          toRecruiterApplicationListItemResponse(rows[0]!).ranking,
        ).toMatchObject({ rankable: true, score: 85 });
        expect(
          await applications.findRecruiterApplications({
            ...filtered,
            skip: 1,
          }),
        ).toEqual([]);
      }
    }
    for (const status of ['FAILED', 'SUCCEEDED']) {
      await prisma.applicationMatchRun.update({
        where: { id: hybrid.id },
        data: { status, overallScore: status === 'FAILED' ? 99 : null },
      });
      expect(await applications.countRecruiterApplications(query)).toBe(0);
    }
    await prisma.applicationMatchRun.update({
      where: { id: hybrid.id },
      data: { overallScore: 0 },
    });
    expect(
      await applications.countRecruiterApplications({ ...query, minScore: 0 }),
    ).toBe(1);
    const originalActive = second.pipeline.isActive;
    try {
      await prisma.aiPipelineVersion.update({
        where: { id: second.pipeline.id },
        data: { isActive: false },
      });
      expect(
        await applications.countRecruiterApplications({
          ...query,
          minScore: 0,
        }),
      ).toBe(0);
      const rows = await applications.findRecruiterApplications({
        ...query,
        minScore: undefined,
        take: 20,
      });
      expect(rows).toHaveLength(2);
      expect(
        rows.map(
          (row) => toRecruiterApplicationListItemResponse(row).ranking.score,
        ),
      ).toEqual([null, null]);
    } finally {
      await prisma.aiPipelineVersion.update({
        where: { id: second.pipeline.id },
        data: { isActive: originalActive },
      });
    }
    await prisma.applicationMatchRun.update({
      where: { id: hybrid.id },
      data: { overallScore: 95 },
    });
    await prisma.resumeParseRun.create({
      data: {
        resumeVersionId: second.version.id,
        pipelineVersionId: second.parse.pipelineVersionId,
        status: 'SUCCEEDED',
        createdAt: new Date(Date.now() + 1000),
      },
    });
    expect(await applications.countRecruiterApplications(query)).toBe(0);
    expect(
      await applications.countRecruiterApplications({
        ...query,
        minScore: undefined,
      }),
    ).toBe(2);
    expect(
      await applications.countRecruiterApplications({
        ...query,
        companyIds: ['missing-company-public-id'],
        minScore: undefined,
      }),
    ).toBe(0);
  });
});

describe('Core stability migration preserves historical data atomically', () => {
  jest.setTimeout(120_000);
  it('rolls back canonical-key collisions, then normalizes only non-NULL keys and avatar URLs', async () => {
    const name = `coreqa_migration_${randomUUID().replaceAll('-', '')}`;
    const admin = new Client({ connectionString: databaseUrl });
    let client: Client | undefined;
    let prisma: PrismaService | undefined;
    await admin.connect();
    try {
      await admin.query(`CREATE DATABASE "${name}"`);
      const url = new URL(databaseUrl!);
      url.pathname = `/${name}`;
      client = new Client({ connectionString: url.toString() });
      await client.connect();
      const migrationRoot = join(__dirname, '../../prisma/migrations');
      await client.query(
        await readFile(
          join(migrationRoot, '20261110000000_baseline/migration.sql'),
          'utf8',
        ),
      );
      await client.query(
        await readFile(
          join(
            migrationRoot,
            '20261111000000_grounded_recommendations/migration.sql',
          ),
          'utf8',
        ),
      );
      await client.query('SET search_path TO public');
      prisma = connectPrisma(url.toString());
      await prisma.$connect();
      const fixture = await createCoreFeatureFixture(prisma);
      const resume = await addResume(prisma, fixture, 0);
      const application = await apply(prisma, fixture, 0, resume.version.id);
      const pipeline = await prisma.aiPipelineVersion.findUniqueOrThrow({
        where: { code: MATCHING_HYBRID_PIPELINE_CODE },
      });
      const values = [
        application.id.toString(),
        resume.parse.id.toString(),
        fixture.jobVersion.id.toString(),
        pipeline.id.toString(),
      ];
      const insert = `INSERT INTO public.application_match_runs (application_id,resume_parse_run_id,job_version_id,pipeline_version_id,status,overall_score,idempotency_key) VALUES ($1,$2,$3,$4,'SUCCEEDED',85,$5) RETURNING id`;
      const legacy = (await client.query(insert, [...values, 'legacy-key']))
        .rows[0].id;
      const collision = (
        await client.query(insert, [...values, 'other-legacy-key'])
      ).rows[0].id;
      const nullKey = (await client.query(insert, [...values, null])).rows[0]
        .id;
      await client.query(
        "INSERT INTO public.match_score_components (match_run_id,component_code,raw_score,weight,weighted_score) VALUES ($1,'SKILL_EXACT',85,1,85)",
        [legacy],
      );
      await client.query(
        'UPDATE public.applications SET current_match_run_id=$1 WHERE id=$2',
        [legacy, application.id.toString()],
      );
      const avatar = await prisma.fileObject.create({
        data: {
          storageProvider: 'CORE_QA',
          bucket: 'avatars',
          objectKey: `${fixture.nonce}/avatar.png`,
          originalFilename: 'avatar.png',
          mimeType: 'image/png',
          sizeBytes: 1n,
          uploadedByUserId: fixture.candidates[0].user.id,
          status: 'ACTIVE',
        },
      });
      await prisma.user.update({
        where: { id: fixture.candidates[0].user.id },
        data: {
          avatarFileObjectId: avatar.id,
          avatarUrl: 'https://expired.invalid/signed.png',
        },
      });
      const sql = await readFile(
        join(
          migrationRoot,
          '20261113000000_core_feature_stability/migration.sql',
        ),
        'utf8',
      );
      await expect(client.query(sql)).rejects.toMatchObject({ code: '23505' });
      await client.query('ROLLBACK');
      expect(
        (
          await client.query(
            "SELECT count(*)::int AS n FROM information_schema.columns WHERE table_schema='public' AND table_name='application_match_runs' AND column_name='claim_token'",
          )
        ).rows[0].n,
      ).toBe(0);
      expect(
        (
          await client.query(
            'SELECT idempotency_key FROM public.application_match_runs WHERE id=$1',
            [legacy],
          )
        ).rows[0].idempotency_key,
      ).toBe('legacy-key');
      expect(
        (
          await prisma.user.findUniqueOrThrow({
            where: { id: fixture.candidates[0].user.id },
          })
        ).avatarUrl,
      ).toBe('https://expired.invalid/signed.png');
      await client.query(
        'DELETE FROM public.application_match_runs WHERE id=$1',
        [collision],
      );
      await client.query(sql);
      const canonical = `application-match-v2:${application.id}:${fixture.jobVersion.id}:${resume.parse.id}:${pipeline.id}`;
      expect(
        (
          await client.query(
            'SELECT idempotency_key,overall_score,resume_parse_run_id,job_version_id FROM public.application_match_runs WHERE id=$1',
            [legacy],
          )
        ).rows[0],
      ).toMatchObject({
        idempotency_key: canonical,
        overall_score: '85.00',
        resume_parse_run_id: resume.parse.id.toString(),
        job_version_id: fixture.jobVersion.id.toString(),
      });
      expect(
        (
          await client.query(
            'SELECT idempotency_key FROM public.application_match_runs WHERE id=$1',
            [nullKey],
          )
        ).rows[0].idempotency_key,
      ).toBeNull();
      expect(
        (
          await client.query(
            'SELECT current_match_run_id FROM public.applications WHERE id=$1',
            [application.id.toString()],
          )
        ).rows[0].current_match_run_id,
      ).toBe(legacy);
      expect(
        (
          await client.query(
            'SELECT count(*)::int AS n FROM public.match_score_components WHERE match_run_id=$1',
            [legacy],
          )
        ).rows[0].n,
      ).toBe(1);
      expect(
        (
          await prisma.user.findUniqueOrThrow({
            where: { id: fixture.candidates[0].user.id },
          })
        ).avatarUrl,
      ).toMatch(/^\/api\/account\/avatar\?v=[0-9a-f]{32}$/);
      expect(
        (
          await client.query(
            "SELECT count(*)::int AS n FROM pg_indexes WHERE schemaname='public' AND indexname='application_match_runs_idempotency_uq'",
          )
        ).rows[0].n,
      ).toBe(1);
    } finally {
      await prisma?.$disconnect();
      await client?.end();
      await admin.query(`DROP DATABASE IF EXISTS "${name}"`);
      await admin.end();
    }
  });
});
