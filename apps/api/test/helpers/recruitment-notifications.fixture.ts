import { randomBytes, randomUUID } from 'node:crypto';
import type {
  Application,
  Company,
  Job,
  JobVersion,
  ResumeVersion,
  User,
} from '../../src/generated/prisma/client';
import { PrismaService } from '../../src/infrastructure/database/prisma.service';
import { PasswordService } from '../../src/modules/auth/services/password.service';
import { SYSTEM_RECRUITMENT_STAGE_CODES } from '../../src/modules/applications/types/recruitment-stage.type';

/** Never accept the application's configured database as an implicit test target. */
export function requireNotificationsTestDatabaseUrl(): string {
  const value = process.env.HIRESENSE_NOTIFICATIONS_TEST_DATABASE_URL;
  if (!value)
    throw new Error(
      'HIRESENSE_NOTIFICATIONS_TEST_DATABASE_URL is required before QA bootstrap',
    );
  const url = new URL(value);
  if (
    !['postgres:', 'postgresql:'].includes(url.protocol) ||
    !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
    !/^hiresense_notifications_[a-z0-9_]+$/.test(
      decodeURIComponent(url.pathname.slice(1)),
    )
  )
    throw new Error(
      'Notifications QA requires a loopback hiresense_notifications_<nonce> database',
    );
  return value;
}

/**
 * The Prisma instance handed to fixture creation/disposal must really be connected to the
 * validated disposable database, so passing the application's Prisma by accident fails
 * before any mutation.
 */
export async function assertConnectedToNotificationsTestDatabase(
  prisma: PrismaService,
): Promise<void> {
  const expected = decodeURIComponent(
    new URL(requireNotificationsTestDatabaseUrl()).pathname.slice(1),
  );
  const rows = await prisma.$queryRaw<
    Array<{ current_database: string }>
  >`SELECT current_database() AS current_database`;
  const actual = rows[0]?.current_database;
  if (actual !== expected)
    throw new Error(
      `Notifications QA Prisma is connected to '${actual}', expected disposable database '${expected}'`,
    );
}

export interface NotificationsFixture {
  nonce: string;
  password: string;
  users: Record<
    | 'recruiter1'
    | 'recruiter2'
    | 'reviewer'
    | 'admin'
    | 'candidate1'
    | 'candidate2',
    User
  >;
  companies: Company[];
  jobs: Array<{ job: Job; version: JobVersion }>;
  applications: Application[];
  resumes: ResumeVersion[];
}

/** Same nonce-owned manifest boundary as core-feature-stability/workspace ownership QA. */
export async function createNotificationsFixture(
  prisma: PrismaService,
): Promise<NotificationsFixture> {
  await assertConnectedToNotificationsTestDatabase(prisma);
  const nonce = randomUUID();
  const password = randomBytes(24).toString('base64url');
  const passwordHash = await new PasswordService().hash(password);
  return prisma.$transaction(
    async (tx) => {
      const roles = await tx.role.findMany();
      const stages = await tx.recruitmentStage.findMany({
        where: { companyId: null },
      });
      const makeUser = async (name: string, role: string) =>
        tx.user.create({
          data: {
            email: `notifications-${nonce}-${name}@qa.invalid`,
            passwordHash,
            status: 'ACTIVE',
            emailVerifiedAt: new Date(),
            userRoles: {
              create: { roleId: roles.find((item) => item.code === role)!.id },
            },
          },
        });
      const users = {
        recruiter1: await makeUser('r1', 'RECRUITER'),
        recruiter2: await makeUser('r2', 'RECRUITER'),
        reviewer: await makeUser('reviewer', 'RECRUITER'),
        admin: await makeUser('admin', 'ADMIN'),
        candidate1: await makeUser('c1', 'CANDIDATE'),
        candidate2: await makeUser('c2', 'CANDIDATE'),
      };
      for (const user of [users.recruiter1, users.recruiter2, users.reviewer])
        await tx.recruiterProfile.create({
          data: {
            userId: user.id,
            fullName: `Notifications QA ${user.publicId}`,
          },
        });
      const profiles = [];
      const resumes: ResumeVersion[] = [];
      for (const [index, user] of [
        users.candidate1,
        users.candidate2,
        users.admin,
      ].entries()) {
        const profile = await tx.candidateProfile.create({
          data: {
            userId: user.id,
            fullName: `Notifications QA Candidate ${index} ${nonce}`,
          },
        });
        profiles.push(profile);
        const file = await tx.fileObject.create({
          data: {
            storageProvider: 'SEED',
            bucket: 'notifications-qa',
            objectKey: `${nonce}/${index}.pdf`,
            originalFilename: 'notifications-qa.pdf',
            mimeType: 'application/pdf',
            sizeBytes: 4n,
            uploadedByUserId: user.id,
            status: 'ACTIVE',
          },
        });
        const resume = await tx.resume.create({
          data: {
            candidateProfileId: profile.id,
            name: `QA ${nonce}`,
            isDefault: true,
          },
        });
        const version = await tx.resumeVersion.create({
          data: {
            resumeId: resume.id,
            versionNo: 1,
            fileObjectId: file.id,
            createdByUserId: user.id,
          },
        });
        await tx.resume.update({
          where: { id: resume.id },
          data: { currentVersionId: version.id },
        });
        resumes.push(version);
      }
      const companies: Company[] = [];
      for (const [index, name] of ['A', 'B', 'C'].entries()) {
        const owner = index === 2 ? users.recruiter2 : users.recruiter1;
        const company = await tx.company.create({
          data: {
            name: `Notifications QA ${name} ${nonce}`,
            slug: `notifications-${nonce}-${name.toLowerCase()}`,
            createdByUserId: owner.id,
            memberships: {
              create: {
                userId: owner.id,
                role: 'OWNER',
                status: 'ACTIVE',
                joinedAt: new Date(),
              },
            },
          },
        });
        companies.push(company);
      }
      await tx.companyMembership.create({
        data: {
          companyId: companies[0]!.id,
          userId: users.reviewer.id,
          role: 'REVIEWER',
          status: 'ACTIVE',
        },
      });
      const jobs: NotificationsFixture['jobs'] = [];
      const applications: Application[] = [];
      for (let index = 0; index < 26; index += 1) {
        const company = companies[index < 24 ? index % 2 : 2]!;
        const owner = index < 24 ? users.recruiter1 : users.recruiter2;
        const job = await tx.job.create({
          data: {
            companyId: company.id,
            createdByUserId: owner.id,
            slug: `qa-${nonce}-${index}`,
            status: 'PUBLISHED',
            firstPublishedAt: new Date(),
          },
        });
        const version = await tx.jobVersion.create({
          data: {
            jobId: job.id,
            versionNo: 1,
            versionStatus: 'PUBLISHED',
            title: `QA Engineering ${index} ${nonce}`,
            description: 'Owned recruitment notifications acceptance fixture.',
            createdByUserId: owner.id,
            publishedAt: new Date(),
            applicationDeadline: new Date(Date.now() + 7 * 86_400_000),
          },
        });
        const publishedJob = await tx.job.update({
          where: { id: job.id },
          data: { currentPublishedVersionId: version.id },
        });
        jobs.push({ job: publishedJob, version });
        const stage = stages.find(
          (item) => item.code === SYSTEM_RECRUITMENT_STAGE_CODES[index % 8],
        )!;
        const appliedAt = new Date(Date.now() - 20 * 86_400_000 + index * 1000);
        const application = await tx.application.create({
          data: {
            jobId: job.id,
            jobVersionId: version.id,
            candidateProfileId: profiles[0]!.id,
            resumeVersionId: resumes[0]!.id,
            currentStageId: stage.id,
            appliedAt,
            withdrawnAt: stage.code === 'WITHDRAWN' ? appliedAt : null,
          },
        });
        applications.push(application);
        await tx.applicationStageHistory.create({
          data: {
            applicationId: application.id,
            toStageId: stage.id,
            createdAt: new Date(appliedAt.getTime() + 86_400_000),
          },
        });
      }
      const foreignApplication = await tx.application.create({
        data: {
          jobId: jobs[0]!.job.id,
          jobVersionId: jobs[0]!.version.id,
          candidateProfileId: profiles[1]!.id,
          resumeVersionId: resumes[1]!.id,
          currentStageId: stages.find((item) => item.code === 'APPLIED')!.id,
        },
      });
      applications.push(foreignApplication);
      return { nonce, password, users, companies, jobs, applications, resumes };
    },
    { timeout: 60_000 },
  );
}

export async function disposeNotificationsFixture(
  prisma: PrismaService,
  fixture: NotificationsFixture,
): Promise<void> {
  await assertConnectedToNotificationsTestDatabase(prisma);
  if (!/^[0-9a-f-]{36}$/.test(fixture.nonce))
    throw new Error('Invalid notification fixture nonce');
  const userIds = Object.values(fixture.users).map((user) => user.id);
  const companyIds = fixture.companies.map((company) => company.id);
  const jobIds = fixture.jobs.map((item) => item.job.id);
  await prisma.$transaction(
    async (tx) => {
      const users = await tx.user.findMany({ where: { id: { in: userIds } } });
      if (
        users.some(
          (user) => !user.email.startsWith(`notifications-${fixture.nonce}-`),
        )
      )
        throw new Error('Refusing non-owned notification fixture cleanup');
      const companies = await tx.company.findMany({
        where: { id: { in: companyIds } },
      });
      if (
        companies.some(
          (company) =>
            !company.slug.startsWith(`notifications-${fixture.nonce}-`),
        )
      )
        throw new Error('Refusing non-owned company cleanup');
      const unexpected = await tx.job.count({
        where: { companyId: { in: companyIds }, id: { notIn: jobIds } },
      });
      if (unexpected)
        throw new Error('Unrecorded jobs cross fixture cleanup boundary');
      await tx.notificationDelivery.deleteMany({
        where: { recipientUserId: { in: userIds } },
      });
      await tx.notificationEvent.deleteMany({
        where: {
          OR: [
            { actorUserId: { in: userIds } },
            { companyId: { in: companyIds } },
            { notifications: { some: { userId: { in: userIds } } } },
          ],
        },
      });
      await tx.notificationPreference.deleteMany({
        where: { userId: { in: userIds } },
      });
      await tx.webPushSubscription.deleteMany({
        where: { userId: { in: userIds } },
      });
      await tx.application.updateMany({
        where: { jobId: { in: jobIds } },
        data: { currentMatchRunId: null },
      });
      await tx.applicationMatchRun.deleteMany({
        where: { application: { jobId: { in: jobIds } } },
      });
      await tx.application.deleteMany({ where: { jobId: { in: jobIds } } });
      const profileWhere = { userId: { in: userIds } };
      await tx.candidateJobRecommendationRun.deleteMany({
        where: { candidateProfile: profileWhere },
      });
      await tx.savedJob.deleteMany({
        where: { candidateProfile: profileWhere },
      });
      await tx.resume.updateMany({
        where: { candidateProfile: profileWhere },
        data: { currentVersionId: null },
      });
      await tx.resumeParseRun.deleteMany({
        where: {
          resumeVersion: { resume: { candidateProfile: profileWhere } },
        },
      });
      await tx.resumeVersion.deleteMany({
        where: { resume: { candidateProfile: profileWhere } },
      });
      await tx.resume.deleteMany({ where: { candidateProfile: profileWhere } });
      await tx.candidateProfile.deleteMany({ where: profileWhere });
      await tx.recruiterProfile.deleteMany({
        where: { userId: { in: userIds } },
      });
      await tx.jobIntelligenceRun.deleteMany({
        where: { jobVersion: { jobId: { in: jobIds } } },
      });
      await tx.job.updateMany({
        where: { id: { in: jobIds } },
        data: { currentPublishedVersionId: null },
      });
      await tx.jobVersion.deleteMany({ where: { jobId: { in: jobIds } } });
      await tx.job.deleteMany({ where: { id: { in: jobIds } } });
      await tx.companyMembership.deleteMany({
        where: { companyId: { in: companyIds } },
      });
      await tx.roleRequest.deleteMany({ where: { userId: { in: userIds } } });
      await tx.company.deleteMany({ where: { id: { in: companyIds } } });
      await tx.auditEvent.deleteMany({
        where: { actorUserId: { in: userIds } },
      });
      await tx.user.updateMany({
        where: { id: { in: userIds } },
        data: { avatarFileObjectId: null },
      });
      await tx.fileObject.deleteMany({
        where: { uploadedByUserId: { in: userIds } },
      });
      await tx.authSession.deleteMany({ where: { userId: { in: userIds } } });
      await tx.authToken.deleteMany({ where: { userId: { in: userIds } } });
      await tx.userRole.deleteMany({ where: { userId: { in: userIds } } });
      await tx.user.deleteMany({ where: { id: { in: userIds } } });
    },
    { timeout: 60_000 },
  );
}
