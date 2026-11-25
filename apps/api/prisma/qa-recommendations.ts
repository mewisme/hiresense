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
    const recruiter = await prisma.user.findUniqueOrThrow({
      where: { email: 'recruiter@hiresense.life' },
    });
    const company = await prisma.company.findUniqueOrThrow({
      where: { slug: 'hiresense-demo' },
    });
    const typescript = await prisma.skill.findUniqueOrThrow({
      where: { normalizedName: 'typescript' },
    });
    const postgresql = await prisma.skill.findUniqueOrThrow({
      where: { normalizedName: 'postgresql' },
    });
    const slug = 'qa-backend-platform-engineer';
    let job = await prisma.job.findUnique({
      where: { companyId_slug: { companyId: company.id, slug } },
    });
    if (!job) {
      job = await prisma.job.create({
        data: {
          companyId: company.id,
          createdByUserId: recruiter.id,
          slug,
          status: 'PUBLISHED',
          firstPublishedAt: new Date(),
        },
      });
    }
    let version = await prisma.jobVersion.findFirst({
      where: { jobId: job.id, versionNo: 1 },
    });
    const versionData = {
      versionStatus: 'PUBLISHED',
      title: 'QA Backend Platform Engineer',
      summary: 'Build reliable TypeScript and PostgreSQL platform services.',
      description:
        'Design backend APIs, data services, and production platform capabilities.',
      responsibilities:
        'Build APIs, improve reliability, and collaborate across product teams.',
      requirements: [
        'TypeScript and PostgreSQL experience. At least one year of relevant experience.',
      ] as string[],
      employmentType: 'FULL_TIME',
      workplaceType: 'HYBRID',
      experienceMinMonths: 12,
      experienceMaxMonths: 48,
      educationMinDegree: 'BACHELOR',
      applicationDeadline: new Date('2027-12-31T23:59:59.000Z'),
      publishedAt: new Date(),
    } as const;
    if (!version) {
      version = await prisma.jobVersion.create({
        data: {
          jobId: job.id,
          versionNo: 1,
          createdByUserId: recruiter.id,
          ...versionData,
        },
      });
    } else {
      version = await prisma.jobVersion.update({
        where: { id: version.id },
        data: versionData,
      });
    }
    await prisma.jobVersionLocation.upsert({
      where: { jobVersionId_ordinal: { jobVersionId: version.id, ordinal: 0 } },
      update: {
        displayName: 'Ho Chi Minh City',
        city: 'Ho Chi Minh City',
        region: 'Ho Chi Minh',
        countryCode: 'VN',
      },
      create: {
        jobVersionId: version.id,
        displayName: 'Ho Chi Minh City',
        city: 'Ho Chi Minh City',
        region: 'Ho Chi Minh',
        countryCode: 'VN',
        ordinal: 0,
      },
    });
    for (const skill of [typescript, postgresql]) {
      await prisma.jobVersionSkill.upsert({
        where: {
          jobVersionId_skillId: { jobVersionId: version.id, skillId: skill.id },
        },
        update: { importance: 5, isRequired: true, weight: 1 },
        create: {
          jobVersionId: version.id,
          skillId: skill.id,
          importance: 5,
          isRequired: true,
          weight: 1,
        },
      });
    }
    await prisma.job.update({
      where: { id: job.id },
      data: {
        status: 'PUBLISHED',
        deletedAt: null,
        firstPublishedAt: job.firstPublishedAt ?? new Date(),
        currentPublishedVersionId: version.id,
      },
    });
    console.log(`Recommendation QA job ready: ${job.publicId}`);
  } finally {
    await prisma.$disconnect();
  }
}

void main();
