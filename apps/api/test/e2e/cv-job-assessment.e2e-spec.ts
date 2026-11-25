import { randomBytes } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../src/infrastructure/database/prisma.service';
import { ApplicationsRepository } from '../../src/modules/applications/repositories/applications.repository';
import {
  CvJobAssessmentRunsRepository,
  type CreateCvJobAssessmentRunInput,
} from '../../src/modules/matching/assessments/cv-job-assessment-runs.repository';
import { MatchingRepository } from '../../src/modules/matching/repositories/matching.repository';

/**
 * Explicit scratch database only: never falls back to DATABASE_URL, never skips.
 * The target must already be migrated through 20261118000010_cv_job_assessments.
 */
function requiredTestDatabaseUrl(): string {
  const value = process.env.HIRESENSE_FIT_TEST_DATABASE_URL;
  if (!value) {
    throw new Error(
      'HIRESENSE_FIT_TEST_DATABASE_URL is required; use a migrated isolated hiresense_fit_ database',
    );
  }
  const url = new URL(value);
  const database = decodeURIComponent(url.pathname.slice(1));
  if (
    !['postgres:', 'postgresql:'].includes(url.protocol) ||
    !['127.0.0.1', 'localhost', '::1', '[::1]'].includes(url.hostname) ||
    !database.startsWith('hiresense_fit_') ||
    database.length === 'hiresense_fit_'.length ||
    database.includes('/')
  ) {
    throw new Error(
      'HIRESENSE_FIT_TEST_DATABASE_URL must target a loopback hiresense_fit_ database',
    );
  }
  return value;
}

const databaseUrl = requiredTestDatabaseUrl();
const hex = (seed: string) => seed.repeat(64).slice(0, 64);

describe('CV/JD assessment runs against PostgreSQL', () => {
  jest.setTimeout(120_000);

  const nonce = randomBytes(6).toString('hex');
  let prisma: PrismaService;
  let secondConnection: PrismaService;
  let runs: CvJobAssessmentRunsRepository;
  let runsOnSecondConnection: CvJobAssessmentRunsRepository;

  const ids = {
    userId: 0n,
    candidateId: 0n,
    companyId: 0n,
    jobId: 0n,
    jobVersionId: 0n,
    otherJobVersionId: 0n,
    resumeId: 0n,
    otherResumeId: 0n,
    versionId: 0n,
    otherVersionId: 0n,
    parseRunId: 0n,
    parseRunId2: 0n,
    otherParseRunId: 0n,
    applicationId: 0n,
    fileIds: [] as bigint[],
  };

  function runInput(
    key: string,
    overrides: Partial<CreateCvJobAssessmentRunInput> = {},
  ): CreateCvJobAssessmentRunInput {
    return {
      candidateProfileId: ids.candidateId,
      resumeId: ids.resumeId,
      resumeVersionId: ids.versionId,
      resumeParseRunId: ids.parseRunId,
      jobVersionId: ids.jobVersionId,
      assessmentKey: key,
      inputHash: hex('a'),
      expectedProfile: { model: 'qa' },
      sourceEvidence: { request: {}, resumeEvidence: {}, jobEvidence: {} },
      ...overrides,
    };
  }

  async function succeed(runId: bigint) {
    const claimed = await runs.claim({ id: runId });
    if (!claimed) throw new Error('claim failed');
    expect(
      await runs.markSucceeded(runId, claimed.claimToken, { ok: true }),
    ).toBe(true);
  }

  async function createFile(name: string) {
    const file = await prisma.fileObject.create({
      data: {
        storageProvider: 'seed',
        bucket: 'qa',
        objectKey: `fit-${nonce}-${name}`,
        originalFilename: `${name}.pdf`,
        mimeType: 'application/pdf',
        sizeBytes: 10n,
        uploadedByUserId: ids.userId,
        status: 'ACTIVE',
      },
    });
    ids.fileIds.push(file.id);
    return file.id;
  }

  async function createParse(
    resumeVersionId: bigint,
    pipelineVersionId: bigint,
  ) {
    const now = new Date();
    const parse = await prisma.resumeParseRun.create({
      data: {
        resumeVersionId,
        pipelineVersionId,
        status: 'SUCCEEDED',
        rawText: 'Frontend engineer. Built React dashboards.',
        startedAt: now,
        completedAt: now,
      },
    });
    return parse.id;
  }

  beforeAll(async () => {
    const config = () =>
      new ConfigService({ database: { url: databaseUrl, maxConnections: 4 } });
    prisma = new PrismaService(config());
    secondConnection = new PrismaService(config());
    await Promise.all([prisma.$connect(), secondConnection.$connect()]);
    runs = new CvJobAssessmentRunsRepository(prisma);
    runsOnSecondConnection = new CvJobAssessmentRunsRepository(
      secondConnection,
    );

    const user = await prisma.user.create({
      data: {
        email: `fit-${nonce}@qa.hiresense.example`,
        passwordHash: 'not-a-real-hash',
        status: 'ACTIVE',
        emailVerifiedAt: new Date(),
      },
    });
    ids.userId = user.id;
    const candidate = await prisma.candidateProfile.create({
      data: { userId: user.id, fullName: 'Fit QA' },
    });
    ids.candidateId = candidate.id;
    const company = await prisma.company.create({
      data: {
        name: `Fit QA ${nonce}`,
        slug: `fit-qa-${nonce}`,
        status: 'ACTIVE',
        createdByUserId: user.id,
      },
    });
    ids.companyId = company.id;
    const job = await prisma.job.create({
      data: {
        companyId: company.id,
        createdByUserId: user.id,
        slug: `fit-job-${nonce}`,
        status: 'PUBLISHED',
      },
    });
    ids.jobId = job.id;
    const versionData = (versionNo: number) => ({
      jobId: job.id,
      versionNo,
      versionStatus: 'PUBLISHED',
      title: 'Frontend Engineer',
      description: 'Build React user interfaces.',
      createdByUserId: user.id,
      publishedAt: new Date(),
    });
    ids.jobVersionId = (
      await prisma.jobVersion.create({ data: versionData(1) })
    ).id;
    ids.otherJobVersionId = (
      await prisma.jobVersion.create({ data: versionData(2) })
    ).id;

    const pipeline = await prisma.aiPipelineVersion.findUniqueOrThrow({
      where: { code: 'resume-parser-v4.1' },
    });
    // One candidate holds one resume; a second owner proves cross-owner FKs.
    const otherUser = await prisma.user.create({
      data: {
        email: `fit-other-${nonce}@qa.hiresense.example`,
        passwordHash: 'not-a-real-hash',
        status: 'ACTIVE',
      },
    });
    const otherCandidate = await prisma.candidateProfile.create({
      data: { userId: otherUser.id, fullName: 'Fit QA Other' },
    });
    const resume = await prisma.resume.create({
      data: { candidateProfileId: candidate.id, name: 'CV', isDefault: true },
    });
    const otherResume = await prisma.resume.create({
      data: {
        candidateProfileId: otherCandidate.id,
        name: 'Other CV',
        isDefault: true,
      },
    });
    ids.resumeId = resume.id;
    ids.otherResumeId = otherResume.id;
    ids.versionId = (
      await prisma.resumeVersion.create({
        data: {
          resumeId: resume.id,
          versionNo: 1,
          fileObjectId: await createFile('a'),
          createdByUserId: user.id,
        },
      })
    ).id;
    ids.otherVersionId = (
      await prisma.resumeVersion.create({
        data: {
          resumeId: otherResume.id,
          versionNo: 1,
          fileObjectId: await createFile('b'),
          createdByUserId: otherUser.id,
        },
      })
    ).id;
    ids.parseRunId = await createParse(ids.versionId, pipeline.id);
    ids.parseRunId2 = await createParse(ids.versionId, pipeline.id);
    ids.otherParseRunId = await createParse(ids.otherVersionId, pipeline.id);
    const stage = await prisma.recruitmentStage.findFirstOrThrow({
      where: { code: 'APPLIED' },
    });
    ids.applicationId = (
      await prisma.application.create({
        data: {
          jobId: job.id,
          jobVersionId: ids.jobVersionId,
          candidateProfileId: candidate.id,
          resumeVersionId: ids.versionId,
          resumeParseRunId: ids.parseRunId,
          currentStageId: stage.id,
        },
      })
    ).id;
    (ids as Record<string, unknown>).otherUserId = otherUser.id;
    (ids as Record<string, unknown>).otherCandidateId = otherCandidate.id;
  });

  afterAll(async () => {
    if (!prisma) return;
    const other = ids as unknown as {
      otherUserId?: bigint;
      otherCandidateId?: bigint;
    };
    const candidateIds = [ids.candidateId, other.otherCandidateId].filter(
      (value): value is bigint => value !== undefined && value !== 0n,
    );
    // FK order, scoped to this run's own rows only.
    await prisma.application.deleteMany({
      where: { candidateProfileId: { in: candidateIds } },
    });
    const runIds = (
      await prisma.cvJobAssessmentRun.findMany({
        where: { candidateProfileId: { in: candidateIds } },
        select: { id: true },
      })
    ).map((row) => row.id);
    await prisma.aiRunRecovery.deleteMany({
      where: { runType: 'CV_JOB_ASSESSMENT', runId: { in: runIds } },
    });
    await prisma.cvJobAssessmentRun.deleteMany({
      where: { candidateProfileId: { in: candidateIds } },
    });
    await prisma.resumeParseRun.deleteMany({
      where: {
        resumeVersion: { resume: { candidateProfileId: { in: candidateIds } } },
      },
    });
    await prisma.resume.updateMany({
      where: { candidateProfileId: { in: candidateIds } },
      data: { currentVersionId: null },
    });
    await prisma.resumeVersion.deleteMany({
      where: { resume: { candidateProfileId: { in: candidateIds } } },
    });
    await prisma.resume.deleteMany({
      where: { candidateProfileId: { in: candidateIds } },
    });
    await prisma.fileObject.deleteMany({ where: { id: { in: ids.fileIds } } });
    await prisma.candidateProfile.deleteMany({
      where: { id: { in: candidateIds } },
    });
    if (ids.jobId) {
      await prisma.job.update({
        where: { id: ids.jobId },
        data: { currentPublishedVersionId: null },
      });
      await prisma.jobVersion.deleteMany({ where: { jobId: ids.jobId } });
      await prisma.job.delete({ where: { id: ids.jobId } });
    }
    if (ids.companyId)
      await prisma.company.delete({ where: { id: ids.companyId } });
    await prisma.user.deleteMany({
      where: {
        email: {
          startsWith: `fit-`,
          endsWith: `${nonce}@qa.hiresense.example`,
        },
      },
    });
    await Promise.all([prisma.$disconnect(), secondConnection.$disconnect()]);
  });

  it('migrates historical data forward: v4.1 untouched, v4.2 present, pointer column added', async () => {
    const codes = (
      await prisma.aiPipelineVersion.findMany({
        where: { code: { in: ['resume-parser-v4.1', 'resume-parser-v4.2'] } },
        select: { code: true },
      })
    ).map((row) => row.code);
    expect(codes.sort()).toEqual(['resume-parser-v4.1', 'resume-parser-v4.2']);
    const columns = await prisma.$queryRaw<Array<{ column_name: string }>>`
      SELECT column_name FROM information_schema.columns
      WHERE table_name = 'applications' AND column_name = 'current_assessment_run_id'`;
    expect(columns).toHaveLength(1);
    expect(
      await prisma.$queryRaw`SELECT 1 FROM pg_trigger WHERE tgname = 'cv_job_assessment_runs_immutable_success_trg'`,
    ).toHaveLength(1);
  });

  it('two connections racing the same pair key create one run and one claim', async () => {
    const key = hex('1');
    const [first, second] = await Promise.all([
      runs.createOrFind(runInput(key)),
      runsOnSecondConnection.createOrFind(runInput(key)),
    ]);
    expect(first.id).toBe(second.id);
    expect(
      await prisma.cvJobAssessmentRun.count({
        where: { candidateProfileId: ids.candidateId, assessmentKey: key },
      }),
    ).toBe(1);
    const claims = await Promise.all([
      runs.claim({ id: first.id }),
      runsOnSecondConnection.claim({ id: first.id }),
    ]);
    expect(claims.filter(Boolean)).toHaveLength(1);
  });

  it('a claim reset after staleness fences the old owner out of success', async () => {
    const run = await runs.createOrFind(runInput(hex('2')));
    const oldClaim = await runs.claim({ id: run.id });
    expect(oldClaim).not.toBeNull();
    await prisma.cvJobAssessmentRun.update({
      where: { id: run.id },
      data: { heartbeatAt: new Date(Date.now() - 3_600_000) },
    });
    expect(await runs.resetStaleProcessingToPending(new Date())).toContain(
      run.publicId,
    );
    const newClaim = await runs.claim({ id: run.id });
    expect(newClaim?.claimToken).not.toBe(oldClaim?.claimToken);
    expect(
      await runs.markSucceeded(run.id, oldClaim!.claimToken, { stale: true }),
    ).toBe(false);
    expect(
      (
        await prisma.cvJobAssessmentRun.findUniqueOrThrow({
          where: { id: run.id },
        })
      ).assessment,
    ).toBeNull();
    expect(
      await runs.markSucceeded(run.id, newClaim!.claimToken, { fresh: true }),
    ).toBe(true);
  });

  it('rejects pairs whose owner, version or parse run disagree (composite FKs)', async () => {
    await expect(
      runs.createOrFind(
        runInput(hex('3'), { resumeParseRunId: ids.otherParseRunId }),
      ),
    ).rejects.toThrow();
    await expect(
      runs.createOrFind(
        runInput(hex('4'), {
          resumeId: ids.otherResumeId,
          resumeVersionId: ids.otherVersionId,
          resumeParseRunId: ids.otherParseRunId,
        }),
      ),
    ).rejects.toThrow();
  });

  it('makes a SUCCEEDED run immutable and enforces the state check', async () => {
    const run = await runs.createOrFind(runInput(hex('5')));
    await succeed(run.id);
    await expect(
      prisma.$executeRaw`UPDATE cv_job_assessment_runs SET assessment = '{"tampered":true}'::jsonb WHERE id = ${run.id}`,
    ).rejects.toThrow(/immutable/);
    await expect(
      prisma.$executeRaw`UPDATE cv_job_assessment_runs SET status = 'FAILED', error_code = 'X' WHERE id = ${run.id}`,
    ).rejects.toThrow();
    await expect(
      prisma.$executeRaw`UPDATE cv_job_assessment_runs SET assessment_key = ${hex('9')} WHERE id = ${run.id}`,
    ).rejects.toThrow(/immutable/);
    // A SUCCEEDED row cannot lack its result.
    const pending = await runs.createOrFind(runInput(hex('6')));
    await expect(
      prisma.$executeRaw`UPDATE cv_job_assessment_runs SET status = 'SUCCEEDED', completed_at = now() WHERE id = ${pending.id}`,
    ).rejects.toThrow();
  });

  it('keeps the application pointer on its own candidate, job version and parse run', async () => {
    const mismatchedVersion = await runs.createOrFind(
      runInput(hex('7'), { jobVersionId: ids.otherJobVersionId }),
    );
    await expect(
      prisma.application.update({
        where: { id: ids.applicationId },
        data: { currentAssessmentRunId: mismatchedVersion.id },
      }),
    ).rejects.toThrow();
    const otherParse = await runs.createOrFind(
      runInput(hex('8'), { resumeParseRunId: ids.parseRunId2 }),
    );
    await expect(
      prisma.application.update({
        where: { id: ids.applicationId },
        data: { currentAssessmentRunId: otherParse.id },
      }),
    ).rejects.toThrow();
    // The conditional attach refuses the same mismatches without raising.
    expect(
      await runs.attachToApplication(ids.applicationId, mismatchedVersion),
    ).toBe(false);
    expect(await runs.attachToApplication(ids.applicationId, otherParse)).toBe(
      false,
    );
  });

  it('attaches the exact pair, never replaces a SUCCEEDED pointer, and replaces a failed one', async () => {
    const matching = await prisma.application.findUniqueOrThrow({
      where: { id: ids.applicationId },
    });
    expect(matching.currentAssessmentRunId).toBeNull();
    const pending = await runs.createOrFind(runInput(hex('a1')));
    expect(await runs.attachToApplication(ids.applicationId, pending)).toBe(
      true,
    );
    // A pending pointer is replaced by a newer attachable run.
    const winner = await runs.createOrFind(runInput(hex('a2')));
    expect(await runs.attachToApplication(ids.applicationId, winner)).toBe(
      true,
    );
    await succeed(winner.id);
    // A SUCCEEDED pointer survives later (e.g. model-changed) runs.
    const later = await runs.createOrFind(runInput(hex('a3')));
    expect(await runs.attachToApplication(ids.applicationId, later)).toBe(
      false,
    );
    expect(
      (
        await prisma.application.findUniqueOrThrow({
          where: { id: ids.applicationId },
        })
      ).currentAssessmentRunId,
    ).toBe(winner.id);
    expect(
      (await runs.findCurrentForApplication(ids.applicationId))?.status,
    ).toBe('SUCCEEDED');
  });

  it('moving the parse pin must clear the pointer in the same update', async () => {
    const pointed = (
      await prisma.application.findUniqueOrThrow({
        where: { id: ids.applicationId },
      })
    ).currentAssessmentRunId;
    expect(pointed).not.toBeNull();
    await expect(
      prisma.application.update({
        where: { id: ids.applicationId },
        data: { resumeParseRunId: ids.parseRunId2 },
      }),
    ).rejects.toThrow();
    await prisma.application.update({
      where: { id: ids.applicationId },
      data: { resumeParseRunId: ids.parseRunId2, currentAssessmentRunId: null },
    });
    // Restore the pin for the following tests; the history row stays.
    await prisma.application.update({
      where: { id: ids.applicationId },
      data: { resumeParseRunId: ids.parseRunId },
    });
    expect(
      await prisma.cvJobAssessmentRun.count({ where: { id: pointed! } }),
    ).toBe(1);
  });

  it('adopting a newer parse through the real repository drops the pointer', async () => {
    const run = await runs.createOrFind(runInput(hex('b1')));
    await runs.attachToApplication(ids.applicationId, run);
    expect(
      (
        await prisma.application.findUniqueOrThrow({
          where: { id: ids.applicationId },
        })
      ).currentAssessmentRunId,
    ).toBe(run.id);
    // A newer parse with a stored profile is what the explicit action adopts.
    const profileFile = await createFile('profile');
    await prisma.resumeParseProfile.create({
      data: {
        parseRunId: ids.parseRunId2,
        resumeVersionId: ids.versionId,
        profileFileObjectId: profileFile,
        schemaVersion: 'profile-1',
        sha256: hex('d'),
        sizeBytes: 10n,
      },
    });
    expect(
      await new MatchingRepository(prisma).adoptLatestProfiledParseRun(
        ids.applicationId,
      ),
    ).toBe(ids.parseRunId2);
    const after = await prisma.application.findUniqueOrThrow({
      where: { id: ids.applicationId },
    });
    expect(after.currentAssessmentRunId).toBeNull();
    await prisma.application.update({
      where: { id: ids.applicationId },
      data: { resumeParseRunId: ids.parseRunId },
    });
  });

  it('new applications attach the newest SUCCEEDED run, else an in-flight one, else nothing', async () => {
    const repository = new ApplicationsRepository(prisma, {} as never);
    const pair = {
      id: ids.applicationId,
      candidateProfileId: ids.candidateId,
      jobVersionId: ids.jobVersionId,
      resumeParseRunId: ids.parseRunId,
    };
    await prisma.application.update({
      where: { id: ids.applicationId },
      data: { currentAssessmentRunId: null },
    });
    await repository.attachLatestAssessmentRun(
      { ...pair, resumeParseRunId: null },
      prisma,
    );
    expect(
      (
        await prisma.application.findUniqueOrThrow({
          where: { id: ids.applicationId },
        })
      ).currentAssessmentRunId,
    ).toBeNull();
    await repository.attachLatestAssessmentRun(pair, prisma);
    const attached = await prisma.application.findUniqueOrThrow({
      where: { id: ids.applicationId },
      include: { currentAssessmentRun: true },
    });
    expect(attached.currentAssessmentRun?.status).toBe('SUCCEEDED');
    expect(attached.currentAssessmentRun?.resumeParseRunId).toBe(
      ids.parseRunId,
    );
    expect(attached.currentAssessmentRun?.jobVersionId).toBe(ids.jobVersionId);
  });

  it('bounds explicit retries through ai_run_recoveries and accepts the new run type', async () => {
    const run = await runs.createOrFind(runInput(hex('c1')));
    await runs.recordRetryAttempt(run.id, 1, 'LLM_TIMEOUT');
    await runs.recordRetryAttempt(run.id, 2, 'LLM_TIMEOUT');
    expect(await runs.getRecoveryState(run.id)).toEqual({
      attempts: 2,
      gaveUp: false,
    });
    await expect(
      prisma.$executeRaw`INSERT INTO ai_run_recoveries (run_type, run_id) VALUES ('NOT_A_TYPE', ${run.id})`,
    ).rejects.toThrow();
  });
});
