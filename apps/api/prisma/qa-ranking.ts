import { resolveDatabaseUrl } from '../src/config/database.config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client';

async function main() {
  const connectionString = resolveDatabaseUrl();
  if (!connectionString)
    throw new Error('DATABASE_URL or BACKEND_DATABASE_* is required');
  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString }),
  });
  try {
    const candidate = await prisma.user.findUniqueOrThrow({
      where: { email: 'candidate@hiresense.life' },
      include: { candidateProfile: true },
    });
    if (!candidate.candidateProfile)
      throw new Error('Demo candidate profile is missing');
    const job = await prisma.job.findFirstOrThrow({
      where: { slug: 'fullstack-engineer' },
    });
    const application = await prisma.application.findUniqueOrThrow({
      where: {
        jobId_candidateProfileId: {
          jobId: job.id,
          candidateProfileId: candidate.candidateProfile.id,
        },
      },
    });
    const parseRun = await prisma.resumeParseRun.findFirstOrThrow({
      where: {
        resumeVersionId: application.resumeVersionId,
        status: 'SUCCEEDED',
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    const pipeline = await prisma.aiPipelineVersion.findUniqueOrThrow({
      where: { code: 'matching-hybrid-v2' },
    });
    const jobSkills = await prisma.jobVersionSkill.findMany({
      where: { jobVersionId: application.jobVersionId },
    });
    const resumeSkills = await prisma.resumeSkill.findMany({
      where: { parseRunId: parseRun.id },
    });
    const resumeSkillBySkillId = new Map(
      resumeSkills.map((item) => [item.skillId, item] as const),
    );

    await prisma.$transaction(async (tx) => {
      await tx.application.update({
        where: { id: application.id },
        data: { currentMatchRunId: null },
      });
      await tx.applicationMatchRun.deleteMany({
        where: { applicationId: application.id },
      });
      const matchRun = await tx.applicationMatchRun.create({
        data: {
          applicationId: application.id,
          resumeParseRunId: parseRun.id,
          jobVersionId: application.jobVersionId,
          pipelineVersionId: pipeline.id,
          status: 'SUCCEEDED',
          overallScore: 88.5,
          startedAt: new Date(),
          completedAt: new Date(),
        },
      });
      await tx.matchScoreComponent.createMany({
        data: [
          {
            matchRunId: matchRun.id,
            componentCode: 'SKILL_EXACT',
            rawScore: 92,
            weight: 0.45,
            weightedScore: 41.4,
            details: { status: 'SCORED', source: 'playwright-qa' },
          },
          {
            matchRunId: matchRun.id,
            componentCode: 'SKILL_SEMANTIC',
            rawScore: 86,
            weight: 0.15,
            weightedScore: 12.9,
            details: { status: 'SCORED', source: 'playwright-qa' },
          },
          {
            matchRunId: matchRun.id,
            componentCode: 'EXPERIENCE',
            rawScore: 88,
            weight: 0.25,
            weightedScore: 22,
            details: { status: 'SCORED', source: 'playwright-qa' },
          },
          {
            matchRunId: matchRun.id,
            componentCode: 'EDUCATION',
            rawScore: 81.33,
            weight: 0.15,
            weightedScore: 12.1995,
            details: { status: 'SCORED', source: 'playwright-qa' },
          },
        ],
      });
      if (jobSkills.length > 0) {
        await tx.matchSkillResult.createMany({
          data: jobSkills.map((jobSkill) => {
            const resumeSkill = resumeSkillBySkillId.get(jobSkill.skillId);
            return {
              matchRunId: matchRun.id,
              jobVersionSkillId: jobSkill.id,
              resumeSkillId: resumeSkill?.id ?? null,
              status: resumeSkill ? 'MATCHED' : 'MISSING',
              similarityScore: resumeSkill ? 1 : null,
              evidenceText: resumeSkill?.evidenceText ?? null,
            };
          }),
        });
      }
      await tx.application.update({
        where: { id: application.id },
        data: { currentMatchRunId: matchRun.id },
      });
    });
  } finally {
    await prisma.$disconnect();
  }
}

void main();
