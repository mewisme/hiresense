import { resolveDatabaseUrl } from '../src/config/database.config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client';
import { MATCHING_HYBRID_PIPELINE_CODE } from '../src/modules/matching/constants/matching.constants';

const ERROR_CODE = 'QA_ANALYTICS_FAILURE';

async function main() {
  const connectionString = resolveDatabaseUrl();
  if (!connectionString)
    throw new Error('DATABASE_URL or BACKEND_DATABASE_* is required');
  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString }),
  });
  try {
    const recruiter = await prisma.user.findUniqueOrThrow({
      where: { email: 'recruiter@hiresense.life' },
    });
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
    const [matchingPipeline, jobPipeline] = await Promise.all([
      prisma.aiPipelineVersion.findUniqueOrThrow({
        where: { code: MATCHING_HYBRID_PIPELINE_CODE },
      }),
      prisma.aiPipelineVersion.findUniqueOrThrow({
        where: { code: 'job-intelligence-v1.1' },
      }),
    ]);
    const currentMatchRun = application.currentMatchRunId
      ? await prisma.applicationMatchRun.findUniqueOrThrow({
          where: { id: application.currentMatchRunId },
        })
      : null;
    const requiredSkill = await prisma.jobVersionSkill.findFirstOrThrow({
      where: { jobVersionId: application.jobVersionId, isRequired: true },
      include: { skill: true },
      orderBy: [{ importance: 'desc' }, { id: 'asc' }],
    });

    await prisma.$transaction(async (tx) => {
      await tx.application.update({
        where: { id: application.id },
        data: { appliedAt: new Date() },
      });
      if (currentMatchRun) {
        await tx.matchSkillResult.updateMany({
          where: {
            matchRunId: currentMatchRun.id,
            jobVersionSkillId: requiredSkill.id,
          },
          data: {
            status: 'MISSING',
            resumeSkillId: null,
            similarityScore: null,
            evidenceText: null,
          },
        });
      }
      await tx.applicationMatchRun.deleteMany({
        where: { applicationId: application.id, errorCode: ERROR_CODE },
      });
      await tx.jobIntelligenceRun.deleteMany({
        where: {
          jobVersionId: application.jobVersionId,
          errorCode: ERROR_CODE,
        },
      });
      await tx.applicationMatchRun.create({
        data: {
          applicationId: application.id,
          resumeParseRunId: parseRun.id,
          jobVersionId: application.jobVersionId,
          pipelineVersionId: matchingPipeline.id,
          status: 'FAILED',
          startedAt: new Date(),
          completedAt: new Date(),
          errorCode: ERROR_CODE,
          errorMessage: 'Synthetic recruiter analytics QA failure',
        },
      });
      await tx.jobIntelligenceRun.create({
        data: {
          jobVersionId: application.jobVersionId,
          pipelineVersionId: jobPipeline.id,
          requestedByUserId: recruiter.id,
          status: 'FAILED',
          sourceSnapshot: { qa: 'recruiter-analytics' },
          sourceHash: 'a'.repeat(64),
          dictionaryHash: 'b'.repeat(64),
          startedAt: new Date(),
          completedAt: new Date(),
          errorCode: ERROR_CODE,
          errorMessage: 'Synthetic recruiter analytics QA failure',
        },
      });
    });
  } finally {
    await prisma.$disconnect();
  }
}

void main();
