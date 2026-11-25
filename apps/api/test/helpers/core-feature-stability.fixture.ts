import { randomBytes, randomUUID } from 'node:crypto';
import type {
  User,
  Company,
  Job,
  JobVersion,
  CandidateProfile,
} from '../../src/generated/prisma/client';
import type { PrismaService } from '../../src/infrastructure/database/prisma.service';
import { PasswordService } from '../../src/modules/auth/services/password.service';

export interface CoreFeatureUser {
  user: User;
  password: string;
  profile: CandidateProfile | null;
}

export interface CoreFeatureFixture {
  nonce: string;
  candidates: [CoreFeatureUser, CoreFeatureUser];
  recruiter: CoreFeatureUser;
  admin: CoreFeatureUser;
  company: Company;
  job: Job;
  jobVersion: JobVersion;
  appliedStageId: bigint;
}

/** Creates only new, nonce-owned business data. No seed, queues or global pipeline edits. */
export async function createCoreFeatureFixture(
  prisma: PrismaService,
): Promise<CoreFeatureFixture> {
  const nonce = randomUUID();
  const password = randomBytes(24).toString('base64url');
  const passwordHash = await new PasswordService().hash(password);
  return prisma.$transaction(
    async (tx) => {
      const roles = await tx.role.findMany({
        where: { code: { in: ['CANDIDATE', 'RECRUITER', 'ADMIN'] } },
      });
      const stage = await tx.recruitmentStage.findFirstOrThrow({
        where: { code: 'APPLIED', companyId: null },
      });
      const createUser = async (
        name: string,
        role: string,
      ): Promise<CoreFeatureUser> => {
        const roleId = roles.find((value) => value.code === role)?.id;
        if (!roleId) throw new Error(`Missing baseline role ${role}`);
        const user = await tx.user.create({
          data: {
            email: `core-${nonce}-${name}@qa.invalid`,
            passwordHash,
            status: 'ACTIVE',
            emailVerifiedAt: new Date(),
            userRoles: { create: { roleId } },
          },
        });
        const profile =
          role === 'CANDIDATE'
            ? await tx.candidateProfile.create({
                data: { userId: user.id, fullName: `Core QA ${name} ${nonce}` },
              })
            : null;
        if (role === 'RECRUITER')
          await tx.recruiterProfile.create({
            data: { userId: user.id, fullName: `Core QA recruiter ${nonce}` },
          });
        return { user, password, profile };
      };
      const first = await createUser('candidate-a', 'CANDIDATE');
      const second = await createUser('candidate-b', 'CANDIDATE');
      const recruiter = await createUser('recruiter', 'RECRUITER');
      const admin = await createUser('admin', 'ADMIN');
      const company = await tx.company.create({
        data: {
          name: `Core QA ${nonce}`,
          slug: `core-qa-${nonce}`,
          status: 'ACTIVE',
          createdByUserId: recruiter.user.id,
          memberships: {
            create: {
              userId: recruiter.user.id,
              role: 'OWNER',
              status: 'ACTIVE',
              joinedAt: new Date(),
            },
          },
        },
      });
      const job = await tx.job.create({
        data: {
          companyId: company.id,
          createdByUserId: recruiter.user.id,
          slug: `core-qa-${nonce}`,
          status: 'PUBLISHED',
          firstPublishedAt: new Date(),
        },
      });
      const jobVersion = await tx.jobVersion.create({
        data: {
          jobId: job.id,
          versionNo: 1,
          versionStatus: 'PUBLISHED',
          title: `Core QA Backend Developer ${nonce}`,
          description:
            'Build and maintain backend services with TypeScript, Node.js and PostgreSQL.',
          requirements: [
            'TypeScript, Node.js, PostgreSQL. At least 2 years of professional experience.',
          ],
          experienceMinMonths: 24,
          employmentType: 'FULL_TIME',
          workplaceType: 'REMOTE',
          createdByUserId: recruiter.user.id,
          publishedAt: new Date(),
          applicationDeadline: new Date(Date.now() + 7 * 86_400_000),
        },
      });
      await tx.job.update({
        where: { id: job.id },
        data: { currentPublishedVersionId: jobVersion.id },
      });
      return {
        nonce,
        candidates: [first, second],
        recruiter,
        admin,
        company,
        job: { ...job, currentPublishedVersionId: jobVersion.id },
        jobVersion,
        appliedStageId: stage.id,
      };
    },
    { timeout: 30_000 },
  );
}

/** Caller must delete physical uploaded files with FileStorageService before disposing metadata. */
export async function disposeCoreFeatureFixture(
  prisma: PrismaService,
  fixture: CoreFeatureFixture,
): Promise<void> {
  if (!/^[0-9a-f-]{36}$/.test(fixture.nonce))
    throw new Error('Invalid core fixture nonce');
  const owners = [...fixture.candidates, fixture.recruiter, fixture.admin];
  const userIds = owners.map(({ user }) => user.id);
  await prisma.$transaction(
    async (tx) => {
      const users = await tx.user.findMany({ where: { id: { in: userIds } } });
      for (const user of users) {
        const expected = owners.find(
          (owner) => owner.user.id === user.id,
        )?.user;
        if (
          !expected ||
          user.publicId !== expected.publicId ||
          user.email !== expected.email ||
          !user.email.startsWith(`core-${fixture.nonce}-`)
        )
          throw new Error('Refusing cleanup of non-fixture user');
      }
      const company = await tx.company.findUnique({
        where: { id: fixture.company.id },
      });
      if (
        company &&
        (company.publicId !== fixture.company.publicId ||
          company.slug !== `core-qa-${fixture.nonce}`)
      )
        throw new Error('Refusing cleanup of non-fixture company');
      const jobs = await tx.job.findMany({
        where: { companyId: fixture.company.id },
      });
      if (
        jobs.some(
          (job) =>
            job.id !== fixture.job.id || !userIds.includes(job.createdByUserId),
        )
      )
        throw new Error('Refusing cleanup of unrecorded job');
      const profiles = await tx.candidateProfile.findMany({
        where: { userId: { in: userIds } },
      });
      const candidateIds = profiles.map((profile) => profile.id);
      const applications = await tx.application.findMany({
        where: {
          OR: [
            { jobId: fixture.job.id },
            { candidateProfileId: { in: candidateIds } },
          ],
        },
      });
      if (
        applications.some(
          (application) =>
            application.jobId !== fixture.job.id ||
            !candidateIds.includes(application.candidateProfileId),
        )
      )
        throw new Error('Refusing cleanup across fixture application boundary');
      const appIds = applications.map((application) => application.id);
      const resumes = await tx.resume.findMany({
        where: { candidateProfileId: { in: candidateIds } },
      });
      const resumeIds = resumes.map((resume) => resume.id);
      const fileObjects = await tx.fileObject.findMany({
        where: { uploadedByUserId: { in: userIds } },
      });
      if (
        fileObjects.some(
          (file) =>
            file.storageProvider !== 'CORE_QA' && file.status !== 'DELETED',
        )
      )
        throw new Error(
          'Delete physical fixture uploads before disposing metadata',
        );
      await tx.application.updateMany({
        where: { id: { in: appIds } },
        data: { currentMatchRunId: null },
      });
      await tx.applicationMatchRun.deleteMany({
        where: { applicationId: { in: appIds } },
      });
      await tx.application.deleteMany({ where: { id: { in: appIds } } });
      await tx.candidateJobRecommendationRun.deleteMany({
        where: { candidateProfileId: { in: candidateIds } },
      });
      await tx.savedJob.deleteMany({
        where: { candidateProfileId: { in: candidateIds } },
      });
      await tx.resume.updateMany({
        where: { id: { in: resumeIds } },
        data: { currentVersionId: null },
      });
      await tx.resumeParseRun.deleteMany({
        where: { resumeVersion: { resumeId: { in: resumeIds } } },
      });
      await tx.resumeVersion.deleteMany({
        where: { resumeId: { in: resumeIds } },
      });
      await tx.resume.deleteMany({ where: { id: { in: resumeIds } } });
      await tx.candidateProfile.deleteMany({
        where: { id: { in: candidateIds } },
      });
      await tx.recruiterProfile.deleteMany({
        where: { userId: { in: userIds } },
      });
      const versions = await tx.jobVersion.findMany({
        where: { jobId: fixture.job.id },
        select: { id: true },
      });
      const versionIds = versions.map((version) => version.id);
      await tx.jobIntelligenceRun.deleteMany({
        where: { jobVersionId: { in: versionIds } },
      });
      await tx.job.updateMany({
        where: { id: fixture.job.id },
        data: { currentPublishedVersionId: null },
      });
      await tx.jobVersion.deleteMany({ where: { id: { in: versionIds } } });
      await tx.job.deleteMany({ where: { id: fixture.job.id } });
      await tx.companyMembership.deleteMany({
        where: { companyId: fixture.company.id, userId: { in: userIds } },
      });
      await tx.roleRequest.deleteMany({ where: { userId: { in: userIds } } });
      await tx.company.deleteMany({ where: { id: fixture.company.id } });
      await tx.auditEvent.deleteMany({
        where: { actorUserId: { in: userIds } },
      });
      await tx.user.updateMany({
        where: { id: { in: userIds } },
        data: { avatarFileObjectId: null, avatarUrl: null },
      });
      await tx.fileObject.deleteMany({
        where: { id: { in: fileObjects.map((file) => file.id) } },
      });
      await tx.authSession.deleteMany({ where: { userId: { in: userIds } } });
      await tx.authToken.deleteMany({ where: { userId: { in: userIds } } });
      await tx.userRole.deleteMany({ where: { userId: { in: userIds } } });
      await tx.user.deleteMany({ where: { id: { in: userIds } } });
    },
    { timeout: 60_000 },
  );
}
