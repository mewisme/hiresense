import { resolveDatabaseUrl } from '../src/config/database.config';
import { setTimeout as delay } from 'node:timers/promises';
import * as argon2 from 'argon2';
import { PrismaPg } from '@prisma/adapter-pg';
import { Prisma, PrismaClient } from '../src/generated/prisma/client';
import { SKILLS } from './skills.data';

const DEMO_PASSWORD = 'Password123!';

function normalizeSkillName(value: string): string {
  return value
    .normalize('NFKC')
    .trim()
    .toLocaleLowerCase('en-US')
    .replace(/\s+/g, ' ');
}

async function upsertUser(
  prisma: PrismaClient,
  email: string,
  roleCode: 'ADMIN' | 'CANDIDATE' | 'RECRUITER',
  passwordHash: string,
) {
  const role = await prisma.role.findUniqueOrThrow({
    where: { code: roleCode },
  });
  const existing = await prisma.user.findUnique({
    where: { email },
    include: { userRoles: true },
  });
  if (existing) {
    await prisma.user.update({
      where: { id: existing.id },
      data: { passwordHash, status: 'ACTIVE', deletedAt: null },
    });
    if (!existing.userRoles.some((item) => item.roleId === role.id)) {
      await prisma.userRole.create({
        data: { userId: existing.id, roleId: role.id },
      });
    }
    return existing;
  }
  return prisma.user.create({
    data: {
      email,
      passwordHash,
      status: 'ACTIVE',
      userRoles: { create: { roleId: role.id } },
    },
  });
}

async function main() {
  const connectionString = resolveDatabaseUrl();
  if (!connectionString)
    throw new Error('DATABASE_URL or BACKEND_DATABASE_* is required');
  const batchSize = Number(process.env.OPS_SEED_BATCH_SIZE ?? 50);
  const batchDelayMs = Number(process.env.OPS_SEED_BATCH_DELAY_MS ?? 250);
  if (!Number.isSafeInteger(batchSize) || batchSize < 1) {
    throw new Error('OPS_SEED_BATCH_SIZE must be a positive integer');
  }
  if (
    !Number.isSafeInteger(batchDelayMs) ||
    batchDelayMs < 0 ||
    batchDelayMs > 2_147_483_647
  ) {
    throw new Error(
      'OPS_SEED_BATCH_DELAY_MS must be an integer from 0 to 2147483647',
    );
  }

  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString }),
  });
  const startedAt = performance.now();
  let stage = 'Preparing demo seed';
  const reportProgress = () => {
    const elapsed = Math.floor((performance.now() - startedAt) / 1000);
    process.stderr.write(`[seed:demo] ${stage} | elapsed=${elapsed}s\n`);
  };
  const setStage = (value: string) => {
    stage = value;
    reportProgress();
  };
  const progressTimer = setInterval(reportProgress, 5000);
  progressTimer.unref();

  try {
    setStage('Hashing demo password');
    const passwordHash = await argon2.hash(DEMO_PASSWORD, {
      type: argon2.argon2id,
    });

    let completedSkills = 0;
    setStage(`Canonical skills: 0/${SKILLS.length}`);
    const categories = await prisma.skillCategory.findMany();
    const categoryByCode = new Map(categories.map((c) => [c.code, c.id]));

    const skillBatchCount = Math.ceil(SKILLS.length / batchSize);
    for (let offset = 0; offset < SKILLS.length; offset += batchSize) {
      const batch = SKILLS.slice(offset, offset + batchSize);
      const batchNumber = Math.floor(offset / batchSize) + 1;
      setStage(`Canonical skills batch ${batchNumber}/${skillBatchCount}`);
      const rows = batch.map((skill) => {
        const categoryId = categoryByCode.get(skill.categoryCode);
        if (!categoryId) {
          throw new Error(`Missing skill category ${skill.categoryCode}`);
        }
        const normalizedName = normalizeSkillName(skill.name);
        return Prisma.sql`(${skill.name}, ${normalizedName}, ${categoryId}::bigint, TRUE)`;
      });
      // Names whose match key already belongs to another canonical skill are
      // spelling variants; they are not inserted (see skills.canonical_skill_id).
      await prisma.$executeRaw(Prisma.sql`
        INSERT INTO public.skills (name, normalized_name, category_id, is_active)
        SELECT DISTINCT ON (public.skill_match_key(v.normalized_name))
          v.name, v.normalized_name, v.category_id, v.is_active
        FROM (VALUES ${Prisma.join(rows)}) AS v(name, normalized_name, category_id, is_active)
        WHERE NOT EXISTS (
          SELECT 1 FROM public.skills s
          WHERE s.canonical_skill_id IS NULL
            AND s.normalized_name <> v.normalized_name
            AND public.skill_match_key(s.normalized_name) = public.skill_match_key(v.normalized_name)
        )
        ORDER BY public.skill_match_key(v.normalized_name), v.normalized_name
        ON CONFLICT (normalized_name) DO UPDATE
        SET name = EXCLUDED.name,
            category_id = EXCLUDED.category_id,
            is_active = (public.skills.canonical_skill_id IS NULL),
            updated_at = CURRENT_TIMESTAMP
      `);
      completedSkills += batch.length;
      setStage(`Canonical skills: ${completedSkills}/${SKILLS.length}`);
      if (offset + batchSize < SKILLS.length && batchDelayMs > 0) {
        setStage(`Pausing ${batchDelayMs}ms before next skills batch`);
        await delay(batchDelayMs);
      }
    }

    setStage('Demo accounts and profiles');
    await upsertUser(prisma, 'admin@hiresense.life', 'ADMIN', passwordHash);
    const recruiter = await upsertUser(
      prisma,
      'recruiter@hiresense.life',
      'RECRUITER',
      passwordHash,
    );
    const candidate = await upsertUser(
      prisma,
      'candidate@hiresense.life',
      'CANDIDATE',
      passwordHash,
    );

    await prisma.recruiterProfile.upsert({
      where: { userId: recruiter.id },
      create: {
        userId: recruiter.id,
        fullName: 'Lan Recruiter',
        jobTitle: 'Talent Partner',
        phone: '+84000000001',
      },
      update: {
        fullName: 'Lan Recruiter',
        jobTitle: 'Talent Partner',
        phone: '+84000000001',
      },
    });

    const candidateProfile = await prisma.candidateProfile.upsert({
      where: { userId: candidate.id },
      create: {
        userId: candidate.id,
        fullName: 'An Nguyen',
        headline: 'Full-stack developer',
        summary: 'Synthetic demo candidate for HireSense Internship V1.',
        city: 'Ho Chi Minh City',
        countryCode: 'VN',
        experienceMonthsDeclared: 24,
        githubUrl: 'https://github.com/example-an-nguyen',
      },
      update: {
        fullName: 'An Nguyen',
        headline: 'Full-stack developer',
        summary: 'Synthetic demo candidate for HireSense Internship V1.',
        city: 'Ho Chi Minh City',
        countryCode: 'VN',
        experienceMonthsDeclared: 24,
        githubUrl: 'https://github.com/example-an-nguyen',
      },
    });

    setStage('Demo company and membership');
    let company = await prisma.company.findUnique({
      where: { slug: 'hiresense-demo' },
    });
    if (!company) {
      company = await prisma.company.create({
        data: {
          name: 'HireSense Demo Co',
          slug: 'hiresense-demo',
          description:
            'Deterministic demo company for Internship V1 defense flow.',
          websiteUrl: 'https://example.com/hiresense-demo',
          status: 'ACTIVE',
          createdByUserId: recruiter.id,
          memberships: {
            create: {
              userId: recruiter.id,
              role: 'OWNER',
              status: 'ACTIVE',
              joinedAt: new Date(),
            },
          },
        },
      });
    }

    const skillRows = await prisma.skill.findMany({
      where: {
        normalizedName: {
          in: ['typescript', 'react', 'nestjs', 'postgresql', 'docker'],
        },
      },
    });
    const skillByName = new Map(skillRows.map((s) => [s.normalizedName, s]));

    setStage('Demo published job');
    let job = await prisma.job.findUnique({
      where: {
        companyId_slug: { companyId: company.id, slug: 'fullstack-engineer' },
      },
    });

    if (!job) {
      job = await prisma.job.create({
        data: {
          companyId: company.id,
          createdByUserId: recruiter.id,
          slug: 'fullstack-engineer',
          status: 'DRAFT',
        },
      });

      const version = await prisma.jobVersion.create({
        data: {
          jobId: job.id,
          versionNo: 1,
          versionStatus: 'DRAFT',
          title: 'Full-stack Engineer',
          summary: 'Build HireSense product features across web and API.',
          description:
            'We need a full-stack engineer comfortable with TypeScript, React, NestJS, and PostgreSQL. Docker experience is a plus.',
          employmentType: 'FULL_TIME',
          workplaceType: 'HYBRID',
          experienceMinMonths: 12,
          educationMinDegree: 'BACHELOR',
          createdByUserId: recruiter.id,
          skills: {
            create: [
              {
                skillId: skillByName.get('typescript')!.id,
                isRequired: true,
                importance: 5,
                weight: 1,
              },
              {
                skillId: skillByName.get('react')!.id,
                isRequired: true,
                importance: 4,
                weight: 1,
              },
              {
                skillId: skillByName.get('nestjs')!.id,
                isRequired: true,
                importance: 4,
                weight: 1,
              },
              {
                skillId: skillByName.get('postgresql')!.id,
                isRequired: true,
                importance: 3,
                weight: 1,
              },
              {
                skillId: skillByName.get('docker')!.id,
                isRequired: false,
                importance: 2,
                weight: 0.5,
              },
            ],
          },
        },
      });

      const publishedAt = new Date();
      await prisma.jobVersion.update({
        where: { id: version.id },
        data: { versionStatus: 'PUBLISHED', publishedAt },
      });
      await prisma.job.update({
        where: { id: job.id },
        data: {
          status: 'PUBLISHED',
          currentPublishedVersionId: version.id,
          firstPublishedAt: publishedAt,
        },
      });
    }

    if (!job.currentPublishedVersionId) {
      job = await prisma.job.findUniqueOrThrow({ where: { id: job.id } });
    }
    if (!job.currentPublishedVersionId)
      throw new Error('Demo job has no published version');

    setStage('Demo CV and parsing result');
    const publishedJobVersion = await prisma.jobVersion.findUniqueOrThrow({
      where: { id: job.currentPublishedVersionId },
    });
    const parserPipeline = await prisma.aiPipelineVersion.findUniqueOrThrow({
      where: { code: 'resume-parser-v1.2' },
    });
    const appliedStage = await prisma.recruitmentStage.findFirstOrThrow({
      where: { companyId: null, code: 'APPLIED', isActive: true },
    });

    let demoFile = await prisma.fileObject.findFirst({
      where: {
        storageProvider: 'seed',
        bucket: 'demo',
        objectKey: 'fixtures/demo-cv.pdf',
      },
    });
    if (!demoFile) {
      demoFile = await prisma.fileObject.create({
        data: {
          storageProvider: 'seed',
          bucket: 'demo',
          objectKey: 'fixtures/demo-cv.pdf',
          originalFilename: 'an-nguyen-demo-cv.pdf',
          mimeType: 'application/pdf',
          sizeBytes: 48231n,
          uploadedByUserId: candidate.id,
          status: 'ACTIVE',
        },
      });
    }

    let demoResume = await prisma.resume.findFirst({
      where: {
        candidateProfileId: candidateProfile.id,
        name: 'Demo CV',
        deletedAt: null,
      },
    });
    if (!demoResume) {
      demoResume = await prisma.resume.create({
        data: {
          candidateProfileId: candidateProfile.id,
          name: 'Demo CV',
          isDefault: false,
        },
      });
    }

    let demoResumeVersion = await prisma.resumeVersion.findFirst({
      where: { resumeId: demoResume.id, versionNo: 1 },
    });
    if (!demoResumeVersion) {
      demoResumeVersion = await prisma.resumeVersion.create({
        data: {
          resumeId: demoResume.id,
          versionNo: 1,
          fileObjectId: demoFile.id,
          createdByUserId: candidate.id,
        },
      });
    }

    await prisma.resume.updateMany({
      where: {
        candidateProfileId: candidateProfile.id,
        id: { not: demoResume.id },
        isDefault: true,
      },
      data: { isDefault: false },
    });
    await prisma.resume.update({
      where: { id: demoResume.id },
      data: { currentVersionId: demoResumeVersion.id, isDefault: true },
    });

    let parseRun = await prisma.resumeParseRun.findFirst({
      where: {
        resumeVersionId: demoResumeVersion.id,
        pipelineVersionId: parserPipeline.id,
      },
      orderBy: { createdAt: 'desc' },
    });
    const parseRunData = {
      status: 'SUCCEEDED',
      rawText:
        'An Nguyen. Full-stack developer. TypeScript, React, NestJS, PostgreSQL. 24 months experience. Bachelor of Science in Computer Science.',
      rawOutput: { source: 'prisma-seed', deterministic: true },
      detectedLanguage: 'en',
      warnings: [],
      startedAt: new Date(),
      completedAt: new Date(),
      errorCode: null,
      errorMessage: null,
    } as const;
    if (!parseRun) {
      parseRun = await prisma.resumeParseRun.create({
        data: {
          resumeVersionId: demoResumeVersion.id,
          pipelineVersionId: parserPipeline.id,
          ...parseRunData,
        },
      });
    } else {
      parseRun = await prisma.resumeParseRun.update({
        where: { id: parseRun.id },
        data: parseRunData,
      });
    }

    let application = await prisma.application.findUnique({
      where: {
        jobId_candidateProfileId: {
          jobId: job.id,
          candidateProfileId: candidateProfile.id,
        },
      },
    });
    if (application) {
      await prisma.application.update({
        where: { id: application.id },
        data: { currentMatchRunId: null },
      });
      await prisma.applicationMatchRun.deleteMany({
        where: { applicationId: application.id },
      });
    }

    setStage('Demo skills, experience and education');
    await prisma.resumeSkill.deleteMany({ where: { parseRunId: parseRun.id } });
    await prisma.resumeExperience.deleteMany({
      where: { parseRunId: parseRun.id },
    });
    await prisma.resumeEducation.deleteMany({
      where: { parseRunId: parseRun.id },
    });
    await prisma.resumeSkill.createMany({
      data: ['typescript', 'react', 'nestjs', 'postgresql'].map(
        (normalizedName) => ({
          parseRunId: parseRun.id,
          skillId: skillByName.get(normalizedName)!.id,
          confidence: 1,
          evidenceText: `Synthetic demo CV evidence for ${skillByName.get(normalizedName)!.name}.`,
        }),
      ),
    });
    await prisma.resumeExperience.create({
      data: {
        parseRunId: parseRun.id,
        companyName: 'Example Product Studio',
        jobTitle: 'Full-stack Developer',
        description: 'Synthetic Internship V1 browser QA experience.',
        experienceMonths: 24,
        ordinal: 0,
        confidence: 1,
      },
    });
    await prisma.resumeEducation.create({
      data: {
        parseRunId: parseRun.id,
        institutionName: 'Example University',
        degree: 'Bachelor of Science',
        fieldOfStudy: 'Computer Science',
        ordinal: 0,
        confidence: 1,
      },
    });

    setStage('Demo application and stage history');
    if (!application) {
      application = await prisma.application.create({
        data: {
          jobId: job.id,
          jobVersionId: publishedJobVersion.id,
          candidateProfileId: candidateProfile.id,
          resumeVersionId: demoResumeVersion.id,
          currentStageId: appliedStage.id,
          source: 'DIRECT',
          coverLetter: 'Synthetic browser QA application for Internship V1.',
        },
      });
    } else {
      application = await prisma.application.update({
        where: { id: application.id },
        data: {
          jobVersionId: publishedJobVersion.id,
          resumeVersionId: demoResumeVersion.id,
          currentStageId: appliedStage.id,
          currentMatchRunId: null,
          appliedAt: new Date(),
          withdrawnAt: null,
          coverLetter: 'Synthetic browser QA application for Internship V1.',
        },
      });
    }
    await prisma.applicationStageHistory.deleteMany({
      where: { applicationId: application.id },
    });
    await prisma.applicationStageHistory.create({
      data: {
        applicationId: application.id,
        toStageId: appliedStage.id,
        changedByUserId: candidate.id,
        note: 'Deterministic browser QA seed state.',
      },
    });

    setStage('Demo seed completed');
    console.log('Demo seed ready.');
    console.log('  admin@hiresense.life / Password123!');
    console.log('  recruiter@hiresense.life / Password123!');
    console.log('  candidate@hiresense.life / Password123!');
    console.log('  company slug: hiresense-demo');
    console.log('  published job slug: fullstack-engineer');
    console.log(`  browser QA application: ${application.id}`);
  } finally {
    try {
      await prisma.$disconnect();
    } finally {
      clearInterval(progressTimer);
    }
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
