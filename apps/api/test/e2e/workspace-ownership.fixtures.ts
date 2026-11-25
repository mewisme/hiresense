import { randomBytes } from 'node:crypto';
import * as argon2 from 'argon2';
import { isPublicId } from '../../src/common/validation/is-public-id.validator';
import type { PrismaService } from '../../src/infrastructure/database/prisma.service';

export type QaUserFixture = {
  id: string;
  internalId: string;
  email: string;
};

export type QaCompanyFixture = {
  id: string;
  internalId: string;
};

export type WorkspaceOwnershipFixture = {
  runId: string;
  password: string;
  users: {
    admin: QaUserFixture;
    recruiter1: QaUserFixture;
    recruiter2: QaUserFixture;
    candidate: QaUserFixture;
    pickerRecruiters: QaUserFixture[];
  };
  companies: {
    ownerless: QaCompanyFixture;
    owned: QaCompanyFixture;
    other: QaCompanyFixture;
    catalogue: QaCompanyFixture[];
  };
};

function requireRunId(runId: string): void {
  if (typeof runId !== 'string' || !/^[a-zA-Z0-9-]{1,64}$/.test(runId)) {
    throw new Error('Invalid workspace ownership fixture run ID');
  }
}

function fixtureEmail(runId: string, suffix: string): string {
  return `workspace-${runId}-${suffix}@qa.hiresense.example`;
}

function fixtureSlug(runId: string, suffix: string): string {
  return `qa-workspace-${runId}-${suffix}`;
}

export async function createWorkspaceOwnershipFixture(
  prisma: PrismaService,
  runId: string,
): Promise<WorkspaceOwnershipFixture> {
  requireRunId(runId);
  const password = randomBytes(24).toString('base64url');
  const passwordHash = await argon2.hash(password, { type: argon2.argon2id });

  return prisma.$transaction(
    async (tx) => {
      const roleIds = new Map<string, bigint>();
      for (const code of ['ADMIN', 'RECRUITER', 'CANDIDATE']) {
        const role = await tx.role.upsert({
          where: { code },
          create: { code, name: code },
          update: {},
        });
        roleIds.set(code, role.id);
      }
      const now = new Date();
      const createUser = async (
        suffix: string,
        role: 'ADMIN' | 'RECRUITER' | 'CANDIDATE',
      ): Promise<QaUserFixture> => {
        const user = await tx.user.create({
          data: {
            email: fixtureEmail(runId, suffix),
            passwordHash,
            status: 'ACTIVE',
            emailVerifiedAt: now,
            userRoles: { create: { roleId: roleIds.get(role)! } },
          },
          select: { id: true, publicId: true, email: true },
        });
        return {
          id: user.publicId,
          internalId: user.id.toString(),
          email: user.email,
        };
      };
      const admin = await createUser('admin', 'ADMIN');
      const recruiter1 = await createUser('r1', 'RECRUITER');
      const recruiter2 = await createUser('r2', 'RECRUITER');
      const candidate = await createUser('candidate', 'CANDIDATE');
      const pickerRecruiters: QaUserFixture[] = [];
      for (let index = 0; index < 19; index += 1) {
        pickerRecruiters.push(
          await createUser(
            `p${index.toString().padStart(2, '0')}`,
            'RECRUITER',
          ),
        );
      }
      const createCompany = async (
        suffix: string,
        creator: QaUserFixture,
        owner?: QaUserFixture,
      ): Promise<QaCompanyFixture> => {
        const company = await tx.company.create({
          data: {
            name: `Workspace QA ${runId} ${suffix}`,
            slug: fixtureSlug(runId, suffix),
            status: 'ACTIVE',
            createdByUserId: BigInt(creator.internalId),
            ...(owner
              ? {
                  memberships: {
                    create: {
                      userId: BigInt(owner.internalId),
                      role: 'OWNER',
                      status: 'ACTIVE',
                      joinedAt: now,
                    },
                  },
                }
              : {}),
          },
          select: { id: true, publicId: true },
        });
        return { id: company.publicId, internalId: company.id.toString() };
      };
      const ownerless = await createCompany('ownerless', admin);
      const owned = await createCompany('owned', recruiter1, recruiter1);
      const other = await createCompany('other', recruiter2, recruiter2);
      const catalogue: QaCompanyFixture[] = [];
      for (let index = 0; index < 19; index += 1) {
        catalogue.push(
          await createCompany(
            `catalogue-${index.toString().padStart(2, '0')}`,
            admin,
          ),
        );
      }
      return {
        runId,
        password,
        users: { admin, recruiter1, recruiter2, candidate, pickerRecruiters },
        companies: { ownerless, owned, other, catalogue },
      };
    },
    { maxWait: 10_000, timeout: 60_000 },
  );
}

/** Only IDs authenticated against this run's manifest enter the deletion graph. */
export async function cleanupWorkspaceOwnershipFixture(
  prisma: PrismaService,
  fixture: WorkspaceOwnershipFixture,
): Promise<void> {
  requireRunId(fixture.runId);
  if (
    fixture.users.pickerRecruiters.length !== 19 ||
    fixture.companies.catalogue.length !== 19
  ) {
    throw new Error('Invalid workspace ownership fixture manifest');
  }
  const users = [
    { value: fixture.users.admin, suffix: 'admin' },
    { value: fixture.users.recruiter1, suffix: 'r1' },
    { value: fixture.users.recruiter2, suffix: 'r2' },
    { value: fixture.users.candidate, suffix: 'candidate' },
    ...fixture.users.pickerRecruiters.map((value, index) => ({
      value,
      suffix: `p${index.toString().padStart(2, '0')}`,
    })),
  ];
  const companies = [
    {
      value: fixture.companies.ownerless,
      suffix: 'ownerless',
      creator: fixture.users.admin,
    },
    {
      value: fixture.companies.owned,
      suffix: 'owned',
      creator: fixture.users.recruiter1,
    },
    {
      value: fixture.companies.other,
      suffix: 'other',
      creator: fixture.users.recruiter2,
    },
    ...fixture.companies.catalogue.map((value, index) => ({
      value,
      suffix: `catalogue-${index.toString().padStart(2, '0')}`,
      creator: fixture.users.admin,
    })),
  ];
  for (const { value } of [...users, ...companies]) {
    if (
      !isPublicId(value.id) ||
      typeof value.internalId !== 'string' ||
      !/^[1-9]\d*$/.test(value.internalId)
    ) {
      throw new Error('Invalid workspace ownership fixture identity');
    }
  }
  for (const { value, suffix } of users) {
    if (value.email !== fixtureEmail(fixture.runId, suffix)) {
      throw new Error('Workspace ownership fixture email mismatch');
    }
  }
  const userIds = users.map(({ value }) => BigInt(value.internalId));
  const companyIds = companies.map(({ value }) => BigInt(value.internalId));
  if (
    new Set(userIds).size !== users.length ||
    new Set(companyIds).size !== companies.length ||
    new Set(users.map(({ value }) => value.id)).size !== users.length ||
    new Set(companies.map(({ value }) => value.id)).size !== companies.length
  ) {
    throw new Error('Duplicate workspace ownership fixture identity');
  }

  await prisma.$transaction(
    async (tx) => {
      const actualUsers = await tx.user.findMany({
        where: { id: { in: userIds } },
        select: { id: true, publicId: true, email: true },
      });
      const actualCompanies = await tx.company.findMany({
        where: { id: { in: companyIds } },
        select: { id: true, publicId: true, slug: true, createdByUserId: true },
      });
      for (const actual of actualUsers) {
        const expected = users.find(
          ({ value }) => value.internalId === actual.id.toString(),
        )!;
        if (
          actual.publicId !== expected.value.id ||
          actual.email !== expected.value.email
        ) {
          throw new Error(
            'Refusing cleanup: user identity does not match fixture',
          );
        }
      }
      for (const actual of actualCompanies) {
        const expected = companies.find(
          ({ value }) => value.internalId === actual.id.toString(),
        )!;
        if (
          actual.publicId !== expected.value.id ||
          actual.slug !== fixtureSlug(fixture.runId, expected.suffix) ||
          actual.createdByUserId !== BigInt(expected.creator.internalId)
        ) {
          throw new Error(
            'Refusing cleanup: company identity does not match fixture',
          );
        }
      }
      // Missing rows are allowed for a repeated cleanup; mismatched rows are never claimed.
      // Additional companies belong only to these newly created users, never seed accounts.
      const createdCompanies = await tx.company.findMany({
        where: { createdByUserId: { in: userIds } },
        select: { id: true, slug: true },
      });
      if (
        createdCompanies.some(
          (company) =>
            !company.slug.startsWith(`qa-workspace-${fixture.runId}-`),
        )
      ) {
        throw new Error(
          'Refusing cleanup: created company is outside fixture run namespace',
        );
      }
      const allCompanyIds = [
        ...new Set([...companyIds, ...createdCompanies.map(({ id }) => id)]),
      ];
      const jobs = await tx.job.findMany({
        where: {
          OR: [
            { companyId: { in: allCompanyIds } },
            { createdByUserId: { in: userIds } },
          ],
        },
        select: { id: true, companyId: true, createdByUserId: true },
      });
      // Fail closed rather than deleting another user's business data or touching another company.
      if (
        jobs.some(
          (job) =>
            !allCompanyIds.includes(job.companyId) ||
            !userIds.includes(job.createdByUserId),
        )
      ) {
        throw new Error(
          'Refusing cleanup: job crosses fixture ownership boundary',
        );
      }
      const jobIds = jobs.map(({ id }) => id);
      const candidateProfiles = await tx.candidateProfile.findMany({
        where: { userId: { in: userIds } },
        select: { id: true },
      });
      const candidateIds = candidateProfiles.map(({ id }) => id);
      const applications = await tx.application.findMany({
        where: {
          OR: [
            { jobId: { in: jobIds } },
            { candidateProfileId: { in: candidateIds } },
          ],
        },
        select: { id: true, candidateProfileId: true },
      });
      if (
        applications.some(
          (application) =>
            !candidateIds.includes(application.candidateProfileId),
        )
      ) {
        throw new Error(
          'Refusing cleanup: application belongs to a non-fixture candidate',
        );
      }
      const applicationIds = applications.map(({ id }) => id);
      const resumes = await tx.resume.findMany({
        where: { candidateProfileId: { in: candidateIds } },
        select: { id: true },
      });
      const resumeIds = resumes.map(({ id }) => id);
      const versions = await tx.jobVersion.findMany({
        where: { jobId: { in: jobIds } },
        select: { id: true, createdByUserId: true },
      });
      if (
        versions.some((version) => !userIds.includes(version.createdByUserId))
      ) {
        throw new Error(
          'Refusing cleanup: job version has a non-fixture creator',
        );
      }
      const versionIds = versions.map(({ id }) => id);

      await tx.auditEvent.deleteMany({
        where: { actorUserId: { in: userIds } },
      });
      await tx.application.updateMany({
        where: { id: { in: applicationIds } },
        data: { currentMatchRunId: null },
      });
      // Match components/results, interview events and stage histories cascade from their owners.
      await tx.applicationMatchRun.deleteMany({
        where: { applicationId: { in: applicationIds } },
      });
      await tx.application.deleteMany({
        where: { id: { in: applicationIds } },
      });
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
      await tx.jobIntelligenceRun.deleteMany({
        where: { jobVersionId: { in: versionIds } },
      });
      await tx.job.updateMany({
        where: { id: { in: jobIds } },
        data: { currentPublishedVersionId: null },
      });
      await tx.jobVersion.deleteMany({ where: { id: { in: versionIds } } });
      await tx.job.deleteMany({ where: { id: { in: jobIds } } });
      await tx.companyMembership.deleteMany({
        where: {
          OR: [
            { companyId: { in: allCompanyIds } },
            { userId: { in: userIds } },
          ],
        },
      });
      await tx.roleRequest.deleteMany({ where: { userId: { in: userIds } } });
      await tx.company.deleteMany({ where: { id: { in: allCompanyIds } } });
      await tx.fileObject.deleteMany({
        where: { uploadedByUserId: { in: userIds } },
      });
      await tx.authSession.deleteMany({ where: { userId: { in: userIds } } });
      await tx.authToken.deleteMany({ where: { userId: { in: userIds } } });
      await tx.userRole.deleteMany({ where: { userId: { in: userIds } } });
      await tx.user.deleteMany({ where: { id: { in: userIds } } });
    },
    { maxWait: 10_000, timeout: 60_000 },
  );
}
