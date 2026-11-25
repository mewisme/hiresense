import { randomBytes } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../src/infrastructure/database/prisma.service';
import { CandidateProfilesRepository } from '../../src/modules/candidates/repositories/candidate-profiles.repository';
import { JobPersonalizationRepository } from '../../src/modules/job-personalization/job-personalization.repository';
import { JobPersonalizationService } from '../../src/modules/job-personalization/job-personalization.service';
import { JobSearchSignalSweeperService } from '../../src/modules/job-personalization/job-search-signal-sweeper.service';
import { JobVersionsRepository } from '../../src/modules/jobs/repositories/job-versions.repository';
import { SkillsRepository } from '../../src/modules/skills/repositories/skills.repository';
import { SkillDictionaryService } from '../../src/modules/skills/skill-dictionary.service';

/** Explicit scratch database only: never falls back to DATABASE_URL, never skips. */
function requiredTestDatabaseUrl(): string {
  const value = process.env.HIRESENSE_AUTHZ_TEST_DATABASE_URL;
  if (!value) {
    throw new Error(
      'HIRESENSE_AUTHZ_TEST_DATABASE_URL is required; use a migrated isolated hiresense_authz_ database',
    );
  }
  const url = new URL(value);
  const database = decodeURIComponent(url.pathname.slice(1));
  if (
    !['postgres:', 'postgresql:'].includes(url.protocol) ||
    !['127.0.0.1', 'localhost', '::1', '[::1]'].includes(url.hostname) ||
    !database.startsWith('hiresense_authz_') ||
    database.length === 'hiresense_authz_'.length ||
    database.includes('/')
  ) {
    throw new Error(
      'HIRESENSE_AUTHZ_TEST_DATABASE_URL must target a loopback hiresense_authz_ database',
    );
  }
  return value;
}

const databaseUrl = requiredTestDatabaseUrl();
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

describe('Candidate personalized jobs against PostgreSQL', () => {
  jest.setTimeout(180_000);

  const nonce = randomBytes(5).toString('hex');
  let prisma: PrismaService;
  let service: JobPersonalizationService;
  let jobVersions: JobVersionsRepository;
  let sweeper: JobSearchSignalSweeperService;

  const created = {
    userIds: [] as bigint[],
    candidateIds: [] as bigint[],
    skillIds: [] as bigint[],
    categoryIds: [] as bigint[],
    companyIds: [] as bigint[],
    jobIds: [] as bigint[],
    resumeIds: [] as bigint[],
    fileIds: [] as bigint[],
  };
  const ids = {
    userA: 0n,
    userB: 0n,
    candidateA: 0n,
    candidateB: 0n,
    react: 0n,
    python: 0n,
    figma: 0n,
    software: 0n,
    ops: 0n,
    oldReactJob: 0n,
    hiddenJobs: [] as bigint[],
    pipeline: 0n,
  };
  const reactName = `qareact${nonce}`;
  let reactPublicId = '';
  let softwarePublicId = '';
  let latestVisible: bigint[] = [];

  async function addCv(
    candidateId: bigint,
    userId: bigint,
    label: string,
    skillIds: bigint[],
    opts: { deleted?: boolean; status?: string } = {},
  ) {
    const file = await prisma.fileObject.create({
      data: {
        storageProvider: 'seed',
        bucket: 'qa',
        objectKey: `pj-${nonce}-${label}`,
        originalFilename: `${label}.pdf`,
        mimeType: 'application/pdf',
        sizeBytes: 10n,
        uploadedByUserId: userId,
        status: 'ACTIVE',
      },
    });
    created.fileIds.push(file.id);
    const resume = await prisma.resume.create({
      data: {
        candidateProfileId: candidateId,
        name: label,
        isDefault: false,
        deletedAt: opts.deleted ? new Date() : null,
      },
    });
    created.resumeIds.push(resume.id);
    const version = await prisma.resumeVersion.create({
      data: {
        resumeId: resume.id,
        versionNo: 1,
        fileObjectId: file.id,
        createdByUserId: userId,
      },
    });
    await prisma.resume.update({
      where: { id: resume.id },
      data: { currentVersionId: version.id },
    });
    const run = await prisma.resumeParseRun.create({
      data: {
        resumeVersionId: version.id,
        pipelineVersionId: ids.pipeline,
        status: opts.status ?? 'SUCCEEDED',
        rawText: 'qa',
      },
    });
    for (const skillId of skillIds)
      await prisma.resumeSkill.create({
        data: { parseRunId: run.id, skillId },
      });
    return { resume, version, run };
  }

  async function ids1(
    userId: bigint,
    query: Partial<Record<string, unknown>> = {},
  ) {
    const result = await service.list(userId, {
      page: 1,
      limit: 50,
      ...query,
    } as never);
    return result;
  }

  beforeAll(async () => {
    prisma = new PrismaService(
      new ConfigService({ database: { url: databaseUrl, maxConnections: 6 } }),
    );
    await prisma.$connect();
    const skillsRepo = new SkillsRepository(prisma);
    jobVersions = new JobVersionsRepository(prisma);
    service = new JobPersonalizationService(
      prisma,
      new JobPersonalizationRepository(),
      new CandidateProfilesRepository(prisma),
      jobVersions,
      new SkillDictionaryService(skillsRepo),
      skillsRepo,
    );
    sweeper = new JobSearchSignalSweeperService(prisma);

    const pipeline = await prisma.aiPipelineVersion.findUniqueOrThrow({
      where: { code: 'resume-parser-v4.1' },
    });
    ids.pipeline = pipeline.id;
    const mkUser = async (label: string) => {
      const user = await prisma.user.create({
        data: {
          email: `pj-${label}-${nonce}@qa.hiresense.example`,
          passwordHash: 'not-a-real-hash',
          status: 'ACTIVE',
          emailVerifiedAt: new Date(),
        },
      });
      created.userIds.push(user.id);
      return user;
    };
    const userA = await mkUser('a');
    const userB = await mkUser('b');
    ids.userA = userA.id;
    ids.userB = userB.id;
    const candA = await prisma.candidateProfile.create({
      data: { userId: userA.id, fullName: 'PJ A' },
    });
    const candB = await prisma.candidateProfile.create({
      data: { userId: userB.id, fullName: 'PJ B' },
    });
    ids.candidateA = candA.id;
    ids.candidateB = candB.id;
    created.candidateIds.push(candA.id, candB.id);

    const mkSkill = async (name: string) => {
      const skill = await prisma.skill.create({
        data: { name, normalizedName: name.toLowerCase() },
      });
      created.skillIds.push(skill.id);
      return skill;
    };
    const react = await mkSkill(reactName);
    ids.react = react.id;
    reactPublicId = react.publicId;
    ids.python = (await mkSkill(`qapython${nonce}`)).id;
    ids.figma = (await mkSkill(`qafigma${nonce}`)).id;

    const mkCategory = async (label: string, externalId: number) => {
      const category = await prisma.jobCategory.create({
        data: {
          source: 'qa',
          externalId,
          level: 1,
          name: `${label} ${nonce}`,
          slug: `pj-${label}-${nonce}`,
        },
      });
      created.categoryIds.push(category.id);
      return category;
    };
    const base = Math.floor(Math.random() * 1_000_000_000);
    const software = await mkCategory('software', base);
    softwarePublicId = software.publicId;
    ids.software = software.id;
    ids.ops = (await mkCategory('ops', base + 1)).id;

    const mkCompany = async (label: string, status: string) => {
      const company = await prisma.company.create({
        data: {
          name: `PJ ${label} ${nonce}`,
          slug: `pj-${label}-${nonce}`,
          status,
          createdByUserId: userA.id,
        },
      });
      created.companyIds.push(company.id);
      return company;
    };
    const active = await mkCompany('active', 'ACTIVE');
    const suspended = await mkCompany('suspended', 'SUSPENDED');

    const t0 = Date.parse('2026-06-01T00:00:00Z');
    const mkJob = async (
      label: string,
      companyId: bigint,
      opts: {
        publishedAt: Date;
        skillId: bigint;
        categoryId: bigint;
        jobStatus?: string;
        deadline?: Date;
        title?: string;
        description?: string;
        workplaceType?: string;
      },
    ) => {
      const job = await prisma.job.create({
        data: {
          companyId,
          createdByUserId: userA.id,
          slug: `pj-${label}-${nonce}`,
          status: opts.jobStatus ?? 'PUBLISHED',
        },
      });
      created.jobIds.push(job.id);
      const version = await prisma.jobVersion.create({
        data: {
          jobId: job.id,
          versionNo: 1,
          versionStatus: 'PUBLISHED',
          title: opts.title ?? `Engineer ${label}`,
          description: opts.description ?? `Generic role ${label}`,
          workplaceType: opts.workplaceType,
          createdByUserId: userA.id,
          publishedAt: opts.publishedAt,
          applicationDeadline: opts.deadline,
          skills: {
            create: { skillId: opts.skillId, isRequired: true, importance: 5 },
          },
          categories: {
            create: { ordinal: 0, level1CategoryId: opts.categoryId },
          },
        },
      });
      await prisma.job.update({
        where: { id: job.id },
        data: { currentPublishedVersionId: version.id },
      });
      return { job, version };
    };

    // Oldest job is the only React/software one in the visible set.
    const old = await mkJob('old-react', active.id, {
      publishedAt: new Date(t0 - 90 * DAY),
      skillId: react.id,
      categoryId: software.id,
      description: `Build with ${reactName}`,
    });
    ids.oldReactJob = old.job.id;
    latestVisible = [];
    for (let index = 0; index < 44; index += 1) {
      const { version } = await mkJob(`gen-${index}`, active.id, {
        publishedAt: new Date(t0 - index * HOUR),
        skillId: index % 2 === 0 ? ids.python : ids.figma,
        categoryId: ids.ops,
        workplaceType: index % 3 === 0 ? 'REMOTE' : 'ONSITE',
      });
      latestVisible.push(version.id);
    }
    const hiddenBase = {
      publishedAt: new Date(t0 + HOUR),
      skillId: react.id,
      categoryId: software.id,
      description: `Hidden ${reactName}`,
    };
    ids.hiddenJobs.push(
      (await mkJob('closed', active.id, { ...hiddenBase, jobStatus: 'CLOSED' }))
        .job.id,
      (
        await mkJob('expired', active.id, {
          ...hiddenBase,
          deadline: new Date(t0 - 365 * DAY),
        })
      ).job.id,
      (await mkJob('suspended', suspended.id, hiddenBase)).job.id,
    );

    // A: Python CV + React CV (+ deleted Figma CV); B: Python only.
    await addCv(candA.id, userA.id, 'a-python', [ids.python]);
    await addCv(candA.id, userA.id, 'a-react', [ids.react]);
    await addCv(candA.id, userA.id, 'a-deleted', [ids.figma], {
      deleted: true,
    });
    await addCv(candB.id, userB.id, 'b-python', [ids.python]);
  });

  afterAll(async () => {
    if (!prisma) return;
    await prisma.savedJob.deleteMany({
      where: { candidateProfileId: { in: created.candidateIds } },
    });
    await prisma.candidateJobSearchSignal.deleteMany({
      where: { candidateProfileId: { in: created.candidateIds } },
    });
    await prisma.resume.updateMany({
      where: { id: { in: created.resumeIds } },
      data: { currentVersionId: null },
    });
    await prisma.resumeParseRun.deleteMany({
      where: { resumeVersion: { resumeId: { in: created.resumeIds } } },
    });
    await prisma.resumeVersion.deleteMany({
      where: { resumeId: { in: created.resumeIds } },
    });
    await prisma.resume.deleteMany({
      where: { id: { in: created.resumeIds } },
    });
    await prisma.fileObject.deleteMany({
      where: { id: { in: created.fileIds } },
    });
    await prisma.candidateProfile.deleteMany({
      where: { id: { in: created.candidateIds } },
    });
    await prisma.job.updateMany({
      where: { id: { in: created.jobIds } },
      data: { currentPublishedVersionId: null },
    });
    await prisma.jobVersion.deleteMany({
      where: { jobId: { in: created.jobIds } },
    });
    await prisma.job.deleteMany({ where: { id: { in: created.jobIds } } });
    await prisma.company.deleteMany({
      where: { id: { in: created.companyIds } },
    });
    await prisma.jobCategory.deleteMany({
      where: { id: { in: created.categoryIds } },
    });
    await prisma.skill.deleteMany({ where: { id: { in: created.skillIds } } });
    await prisma.user.deleteMany({ where: { id: { in: created.userIds } } });
    await prisma.$disconnect();
  });

  const jobIdsOf = (result: Awaited<ReturnType<typeof ids1>>) =>
    result.items.map((item) => item.job.publicId);

  it('merges every active CV, lifts the old relevant job, hides ineligible jobs', async () => {
    const a = await ids1(ids.userA);
    expect(a.personalization.status).toBe('APPLIED');
    // A holds Python + React; React job is oldest yet ties for first on coverage 1
    // and the 22 Python jobs tie with it; recency orders the remainder.
    const oldPublic = (
      await prisma.job.findUniqueOrThrow({ where: { id: ids.oldReactJob } })
    ).publicId;
    expect(jobIdsOf(a)).toContain(oldPublic);
    const firstPythonBlock = a.items.slice(0, 23).map((i) => i.job.publicId);
    expect(firstPythonBlock).toContain(oldPublic);
    const hidden = await prisma.job.findMany({
      where: { id: { in: ids.hiddenJobs } },
      select: { publicId: true },
    });
    for (const h of hidden) expect(jobIdsOf(a)).not.toContain(h.publicId);
    const oldItem = a.items.find((i) => i.job.publicId === oldPublic)!;
    expect(oldItem.reasons[0]).toEqual({
      code: 'SKILLS',
      matchedSkillCount: 1,
    });

    const b = await ids1(ids.userB);
    expect(jobIdsOf(b).indexOf(oldPublic)).toBeGreaterThan(
      jobIdsOf(a).indexOf(oldPublic),
    );
  });

  it('keeps ranking when a further CV adds no new skills, and ignores non-terminal parses', async () => {
    const before = jobIdsOf(await ids1(ids.userA));
    await addCv(ids.candidateA, ids.userA, 'a-python-2', [ids.python]);
    const afterDuplicate = await ids1(ids.userA);
    expect(jobIdsOf(afterDuplicate)).toEqual(before);
    const failed = await addCv(
      ids.candidateA,
      ids.userA,
      'a-failed',
      [ids.figma],
      {
        status: 'PENDING',
      },
    );
    const withPending = await ids1(ids.userA);
    expect(jobIdsOf(withPending)).toEqual(before);
    expect(withPending.personalization.pendingCvCount).toBe(1);
    expect(failed.run.status).toBe('PENDING');
  });

  it('pages without gaps and agrees with public totals and filtered ID sets', async () => {
    const seen: string[] = [];
    let total = 0;
    for (const page of [1, 2, 3]) {
      const result = await ids1(ids.userA, { page, limit: 20 });
      total = result.pagination.total;
      seen.push(...jobIdsOf(result));
    }
    expect(new Set(seen).size).toBe(seen.length);
    expect(seen).toHaveLength(45);
    expect(total).toBe(45);
    const beyond = await ids1(ids.userA, { page: 9, limit: 20 });
    expect(beyond.items).toEqual([]);
    expect(beyond.pagination.total).toBe(45);

    const scenarios: Array<Record<string, unknown>> = [
      {},
      { q: reactName },
      { skillId: [reactPublicId] },
      { workplaceType: 'REMOTE' },
      { employmentType: 'FULL_TIME' },
      { experienceMinMonths: 0, experienceMaxMonths: 12 },
    ];
    for (const filters of scenarios) {
      const personalized = await ids1(ids.userA, filters);
      const publicQuery = {
        ...filters,
        sort: 'latest' as const,
        now: new Date(),
        skip: 0,
        take: 50,
      };
      const [publicRows, publicTotal] = await Promise.all([
        jobVersions.findPublicCurrentVersions(publicQuery),
        jobVersions.countPublicCurrentVersions(publicQuery),
      ]);
      expect(new Set(jobIdsOf(personalized))).toEqual(
        new Set(publicRows.map((row) => row.job.publicId)),
      );
      expect(personalized.pagination.total).toBe(publicTotal);
    }
  });

  it('learns normalized search interest, not raw text, and reads do not touch history', async () => {
    // A third candidate with no CV and no profile text relies on behavior only.
    const userC = await prisma.user.create({
      data: {
        email: `pj-c-${nonce}@qa.hiresense.example`,
        passwordHash: 'x',
        status: 'ACTIVE',
      },
    });
    created.userIds.push(userC.id);
    const candC = await prisma.candidateProfile.create({
      data: { userId: userC.id, fullName: 'PJ C' },
    });
    created.candidateIds.push(candC.id);
    const noSignals = await ids1(userC.id);
    expect(noSignals.personalization.status).toBe('NO_SIGNALS');
    expect(noSignals.items.every((i) => i.reasons.length === 0)).toBe(true);

    await service.recordSearch(userC.id, {
      q: reactName,
      page: undefined,
    } as never);
    const rows = await prisma.candidateJobSearchSignal.findMany({
      where: { candidateProfileId: candC.id },
    });
    expect(rows.filter((r) => r.skillId === ids.react)).toHaveLength(1);
    expect(rows.filter((r) => r.categoryId === ids.software)).toHaveLength(1);
    const relevant = await ids1(userC.id);
    expect(relevant.personalization.status).toBe('APPLIED');
    const oldPublic = (
      await prisma.job.findUniqueOrThrow({ where: { id: ids.oldReactJob } })
    ).publicId;
    expect(jobIdsOf(relevant)[0]).toBe(oldPublic);
    expect(relevant.items[0].reasons.map((r) => r.code)).toContain(
      'SEARCH_INTEREST',
    );

    const stamp = (
      await prisma.candidateJobSearchSignal.findMany({
        where: { candidateProfileId: candC.id },
        orderBy: { id: 'asc' },
      })
    ).map((r) => r.lastSearchedAt.toISOString());
    await ids1(userC.id, { page: 2, limit: 5 });
    await ids1(userC.id);
    const stampAfter = (
      await prisma.candidateJobSearchSignal.findMany({
        where: { candidateProfileId: candC.id },
        orderBy: { id: 'asc' },
      })
    ).map((r) => r.lastSearchedAt.toISOString());
    expect(stampAfter).toEqual(stamp);

    // A search with only a location/salary intent is not recorded.
    await service.recordSearch(userC.id, { workplaceType: 'REMOTE' } as never);
    expect(
      await prisma.candidateJobSearchSignal.count({
        where: { candidateProfileId: candC.id },
      }),
    ).toBe(rows.length);

    // Unknown skill public ID is a client error, not a partial write.
    await expect(
      service.recordSearch(userC.id, { skillId: ['Zz0000000000'] } as never),
    ).rejects.toThrow('Unknown skillId');

    // Expired rows never rank, and the sweeper removes them physically.
    await prisma.$executeRaw`
      UPDATE candidate_job_search_signals
      SET last_searched_at = now() - interval '100 days', expires_at = now() - interval '10 days'
      WHERE candidate_profile_id = ${candC.id}`;
    expect((await ids1(userC.id)).personalization.status).toBe('NO_SIGNALS');
    expect(await sweeper.sweep()).toBeGreaterThanOrEqual(rows.length);
    expect(
      await prisma.candidateJobSearchSignal.count({
        where: { candidateProfileId: candC.id },
      }),
    ).toBe(0);
  });

  it('reset and opt-out stop old activity from influencing ranking', async () => {
    const userD = await prisma.user.create({
      data: {
        email: `pj-d-${nonce}@qa.hiresense.example`,
        passwordHash: 'x',
        status: 'ACTIVE',
      },
    });
    created.userIds.push(userD.id);
    const candD = await prisma.candidateProfile.create({
      data: { userId: userD.id, fullName: 'PJ D' },
    });
    created.candidateIds.push(candD.id);
    await prisma.savedJob.create({
      data: { candidateProfileId: candD.id, jobId: ids.oldReactJob },
    });
    const oldPublic = (
      await prisma.job.findUniqueOrThrow({ where: { id: ids.oldReactJob } })
    ).publicId;
    const saved = await ids1(userD.id);
    expect(jobIdsOf(saved)[0]).toBe(oldPublic);
    expect(saved.items[0].reasons.map((r) => r.code)).toContain(
      'SAVED_INTEREST',
    );

    const before = new Date();
    await service.clearActivityHistory(userD.id);
    expect((await ids1(userD.id)).personalization.status).toBe('NO_SIGNALS');
    expect(
      await prisma.savedJob.count({ where: { candidateProfileId: candD.id } }),
    ).toBe(1);

    // A request that started before the reset cannot resurrect history.
    await service.recordSearch(userD.id, { q: reactName } as never, before);
    expect(
      await prisma.candidateJobSearchSignal.count({
        where: { candidateProfileId: candD.id },
      }),
    ).toBe(0);

    await service.recordSearch(userD.id, { q: reactName } as never);
    expect(
      await prisma.candidateJobSearchSignal.count({
        where: { candidateProfileId: candD.id },
      }),
    ).toBeGreaterThan(0);

    const off = await service.setActivityLearning(userD.id, false);
    expect(off.activityLearningEnabled).toBe(false);
    expect(
      await prisma.candidateJobSearchSignal.count({
        where: { candidateProfileId: candD.id },
      }),
    ).toBe(0);
    const stillOff = await service.setActivityLearning(userD.id, false);
    expect(stillOff.historyResetAt).toBe(off.historyResetAt);
    await service.recordSearch(userD.id, { q: reactName } as never);
    expect(
      await prisma.candidateJobSearchSignal.count({
        where: { candidateProfileId: candD.id },
      }),
    ).toBe(0);
    expect((await ids1(userD.id)).personalization.activityLearningEnabled).toBe(
      false,
    );
    const on = await service.setActivityLearning(userD.id, true);
    expect(on.activityLearningEnabled).toBe(true);
    expect(softwarePublicId).not.toBe('');
  });

  it('serves public latest with NO_PROFILE when the user has no candidate profile', async () => {
    const user = await prisma.user.create({
      data: {
        email: `pj-e-${nonce}@qa.hiresense.example`,
        passwordHash: 'x',
        status: 'ACTIVE',
      },
    });
    created.userIds.push(user.id);
    const result = await ids1(user.id);
    expect(result.personalization.status).toBe('NO_PROFILE');
    expect(result.pagination.total).toBe(45);
    await expect(service.setActivityLearning(user.id, true)).rejects.toThrow(
      'Candidate profile not found',
    );
    expect(await service.getPreferences(user.id)).toEqual({
      available: false,
      activityLearningEnabled: false,
      historyResetAt: null,
    });
  });
});
