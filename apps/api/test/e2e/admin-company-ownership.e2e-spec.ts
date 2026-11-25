import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../src/infrastructure/database/prisma.service';
import type { AdminCompanyOwnerDto } from '../../src/modules/admin/admin.dto';
import { AdminRepository } from '../../src/modules/admin/admin.repository';
import { AdminService } from '../../src/modules/admin/admin.service';
import { AuditRepository } from '../../src/modules/audit/audit.repository';
import { AuditService } from '../../src/modules/audit/audit.service';
import { AiRunRecoveryRepository } from '../../src/modules/ai-run-recovery/ai-run-recovery.repository';
import { noopRealtime, noopRunRealtime } from '../helpers/noop-realtime';
import { CompanyAccessService } from '../../src/modules/companies/company-access.service';
import { CompaniesRepository } from '../../src/modules/companies/repositories/companies.repository';
import { CompanyIndustriesRepository } from '../../src/modules/companies/repositories/company-industries.repository';
import { CompanyMembershipsRepository } from '../../src/modules/companies/repositories/company-memberships.repository';
import { IndustriesRepository } from '../../src/modules/companies/repositories/industries.repository';
import {
  cleanupWorkspaceOwnershipFixture,
  createWorkspaceOwnershipFixture,
  type QaCompanyFixture,
  type QaUserFixture,
  type WorkspaceOwnershipFixture,
} from './workspace-ownership.fixtures';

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
    !database.startsWith('hiresense_authz_') ||
    database.length === 'hiresense_authz_'.length ||
    database.includes('/')
  ) {
    throw new Error(
      'HIRESENSE_AUTHZ_TEST_DATABASE_URL must target an isolated hiresense_authz_ database',
    );
  }
  return value;
}

// Deliberately fail at collection without the explicit scratch URL, never skip or
// fall back to the application's DATABASE_URL. No application module is started.
const databaseUrl = requiredTestDatabaseUrl();

describe('Company ownership against PostgreSQL', () => {
  jest.setTimeout(120_000);

  let prisma: PrismaService;
  let service: AdminService;
  let repository: AdminRepository;
  let memberships: CompanyMembershipsRepository;
  let access: CompanyAccessService;
  let fixture: WorkspaceOwnershipFixture | undefined;
  const extraJobIds: bigint[] = [];
  const extraSessionIds: bigint[] = [];
  const extraProfileUserIds: bigint[] = [];

  function current(): WorkspaceOwnershipFixture {
    if (!fixture) throw new Error('Ownership fixture has not committed');
    return fixture;
  }

  function actor(user: QaUserFixture, roles: ('ADMIN' | 'RECRUITER')[]) {
    return { id: BigInt(user.internalId), roles };
  }

  function assign(target: QaUserFixture): AdminCompanyOwnerDto {
    return {
      newOwnerUserId: target.id,
      expectedOwnerUserIds: [],
      confirmation: 'ASSIGN_OWNER',
      reason: 'Isolated PostgreSQL ownership verification',
    };
  }

  function transfer(
    target: QaUserFixture,
    owners: QaUserFixture[],
    previousOwnerAction:
      'KEEP_AS_RECRUITER' | 'REMOVE_COMPANY_ACCESS' = 'KEEP_AS_RECRUITER',
  ): AdminCompanyOwnerDto {
    return {
      ...assign(target),
      expectedOwnerUserIds: owners.map((owner) => owner.id),
      confirmation: 'TRANSFER_OWNER',
      previousOwnerAction,
    };
  }

  function changeOwner(company: QaCompanyFixture, dto: AdminCompanyOwnerDto) {
    return service.assignCompanyOwner(
      BigInt(current().users.admin.internalId),
      company.id,
      dto,
    );
  }

  function member(company: QaCompanyFixture, user: QaUserFixture) {
    return memberships.findByCompanyAndUser(
      BigInt(company.internalId),
      BigInt(user.internalId),
    );
  }

  function auditRows(company: QaCompanyFixture) {
    return prisma.auditEvent.findMany({
      where: { entityType: 'COMPANY', entityId: company.id },
      orderBy: { id: 'asc' },
    });
  }

  async function expectSingleOwner(company: QaCompanyFixture, userId: string) {
    const owners = await memberships.findActiveOwners(
      BigInt(company.internalId),
    );
    expect(owners).toHaveLength(1);
    expect(owners[0].user.publicId).toBe(userId);
    return owners[0];
  }

  beforeAll(async () => {
    prisma = new PrismaService(
      new ConfigService({
        database: { url: databaseUrl, maxConnections: 8 },
      }),
    );
    await prisma.$connect();
    repository = new AdminRepository(prisma);
    memberships = new CompanyMembershipsRepository(prisma);
    const companies = new CompaniesRepository(prisma);
    access = new CompanyAccessService(companies);
    service = new AdminService(
      repository,
      new AuditService(new AuditRepository(prisma)),
      prisma,
      companies,
      memberships,
      new CompanyIndustriesRepository(prisma),
      new IndustriesRepository(prisma),
      new AiRunRecoveryRepository(prisma),
      noopRunRealtime,
      noopRealtime,
    );
  });

  beforeEach(async () => {
    fixture = await createWorkspaceOwnershipFixture(prisma, randomUUID());
  });

  afterEach(async () => {
    if (!fixture) return;
    // These IDs belong only to rows created by this spec. The shared factory
    // validates and removes its own committed run, including membership/audit rows.
    await prisma.$transaction(async (tx) => {
      if (extraJobIds.length > 0) {
        await tx.jobVersion.deleteMany({
          where: { jobId: { in: extraJobIds } },
        });
        await tx.job.deleteMany({ where: { id: { in: extraJobIds } } });
      }
      if (extraSessionIds.length > 0) {
        await tx.authSession.deleteMany({
          where: { id: { in: extraSessionIds } },
        });
      }
      if (extraProfileUserIds.length > 0) {
        await tx.recruiterProfile.deleteMany({
          where: { userId: { in: extraProfileUserIds } },
        });
      }
    });
    extraJobIds.length = 0;
    extraSessionIds.length = 0;
    extraProfileUserIds.length = 0;
    await cleanupWorkspaceOwnershipFixture(prisma, fixture);
    fixture = undefined;
  });

  afterAll(async () => {
    if (prisma) await prisma.$disconnect();
  });

  it.each(['owned', 'ownerless'] as const)(
    'serializes two competing %s mutations: one commit, one 409, one active owner',
    async (kind) => {
      const { users, companies } = current();
      const company = companies[kind];
      const targets =
        kind === 'owned'
          ? [users.recruiter2, users.pickerRecruiters[0]]
          : [users.recruiter1, users.recruiter2];
      const results = await Promise.allSettled(
        targets.map((target) =>
          changeOwner(
            company,
            kind === 'owned'
              ? transfer(target, [users.recruiter1])
              : assign(target),
          ),
        ),
      );
      const successes = results.filter(
        (result) => result.status === 'fulfilled',
      );
      const failures = results.filter((result) => result.status === 'rejected');
      expect(successes).toHaveLength(1);
      expect(failures).toHaveLength(1);
      const winner = successes[0];
      const loser = failures[0];
      if (winner.status !== 'fulfilled' || loser.status !== 'rejected') {
        throw new Error(
          'Expected one fulfilled and one rejected ownership transaction',
        );
      }
      expect(loser.reason).toBeInstanceOf(ConflictException);
      expect((loser.reason as ConflictException).getStatus()).toBe(409);
      expect((loser.reason as Error).message).toBe(
        'Company ownership changed. Reload and try again.',
      );
      expect(targets.map((target) => target.id)).toContain(
        winner.value.ownerUserId,
      );
      await expectSingleOwner(company, winner.value.ownerUserId);
      const audits = await auditRows(company);
      expect(audits).toHaveLength(1);
      expect(audits[0]).toMatchObject({
        actorUserId: BigInt(users.admin.internalId),
        action:
          kind === 'owned'
            ? 'ADMIN_COMPANY_OWNER_TRANSFERRED'
            : 'ADMIN_COMPANY_OWNER_ASSIGNED',
        metadata: { target: { userId: winner.value.ownerUserId } },
      });
      const losingTarget = targets.find(
        (target) => target.id !== winner.value.ownerUserId,
      )!;
      expect(await member(company, losingTarget)).toBeNull();
    },
  );

  it.each([false, true])(
    'rolls the real audit FK failure back, with existing target membership=%s',
    async (existing) => {
      const { users, companies } = current();
      const company = companies.owned;
      if (existing) {
        await prisma.companyMembership.create({
          data: {
            companyId: BigInt(company.internalId),
            userId: BigInt(users.recruiter2.internalId),
            role: 'REVIEWER',
            status: 'SUSPENDED',
            joinedAt: new Date('2022-01-02T03:04:05.000Z'),
          },
        });
      }
      const before = {
        outgoing: await member(company, users.recruiter1),
        target: await member(company, users.recruiter2),
        audit: await auditRows(company),
      };
      const missingActorId = -1n;
      expect(
        await prisma.user.findUnique({ where: { id: missingActorId } }),
      ).toBeNull();
      await expect(
        service.assignCompanyOwner(
          missingActorId,
          company.id,
          transfer(
            users.recruiter2,
            [users.recruiter1],
            'REMOVE_COMPANY_ACCESS',
          ),
        ),
      ).rejects.toMatchObject({ code: 'P2003' });
      expect(await member(company, users.recruiter1)).toEqual(before.outgoing);
      expect(await member(company, users.recruiter2)).toEqual(before.target);
      expect(await auditRows(company)).toEqual(before.audit);
      await expectSingleOwner(company, users.recruiter1.id);
    },
  );

  it.each(
    ['ACTIVE', 'INVITED', 'SUSPENDED', 'LEFT'].flatMap((status) =>
      [false, true].map((nullJoinedAt) => ({ status, nullJoinedAt })),
    ),
  )(
    'preserves target identity for $status and fills only null joinedAt=$nullJoinedAt',
    async ({ status, nullJoinedAt }) => {
      const { users, companies } = current();
      const company = companies.owned;
      const joinedAt = nullJoinedAt
        ? null
        : new Date('2021-05-06T07:08:09.000Z');
      const previous = await prisma.companyMembership.create({
        data: {
          companyId: BigInt(company.internalId),
          userId: BigInt(users.recruiter2.internalId),
          role: 'REVIEWER',
          status,
          joinedAt,
        },
      });
      const outgoing = (await member(company, users.recruiter1))!;
      const companyBefore = await prisma.company.findUniqueOrThrow({
        where: { id: BigInt(company.internalId) },
      });
      const otherBefore = await member(companies.other, users.recruiter2);
      const userIds = [users.admin, users.recruiter1, users.recruiter2].map(
        (user) => BigInt(user.internalId),
      );
      for (const userId of userIds) {
        const session = await prisma.authSession.create({
          data: {
            userId,
            refreshTokenHash: randomUUID(),
            expiresAt: new Date(Date.now() + 86_400_000),
          },
        });
        extraSessionIds.push(session.id);
      }
      const rolesBefore = await prisma.userRole.findMany({
        where: { userId: { in: userIds } },
        orderBy: { id: 'asc' },
      });
      const sessionsBefore = await prisma.authSession.findMany({
        where: { id: { in: extraSessionIds } },
        orderBy: { id: 'asc' },
      });
      const job = await prisma.job.create({
        data: {
          companyId: BigInt(company.internalId),
          createdByUserId: BigInt(users.recruiter1.internalId),
          slug: `qa-attribution-${current().runId}`,
        },
      });
      extraJobIds.push(job.id);
      const version = await prisma.jobVersion.create({
        data: {
          jobId: job.id,
          versionNo: 1,
          title: 'Workspace QA attribution',
          description: 'Isolated authorization verification',
          createdByUserId: BigInt(users.recruiter1.internalId),
        },
      });
      const startedAt = Date.now();
      const dto = transfer(users.recruiter2, [users.recruiter1]);
      await changeOwner(company, dto);
      const finishedAt = Date.now();
      const next = await expectSingleOwner(company, users.recruiter2.id);
      expect(next).toMatchObject({
        id: previous.id,
        publicId: previous.publicId,
        createdAt: previous.createdAt,
        role: 'OWNER',
        status: 'ACTIVE',
      });
      if (joinedAt) {
        expect(next.joinedAt).toEqual(joinedAt);
      } else {
        expect(next.joinedAt).not.toBeNull();
        expect(next.joinedAt!.getTime()).toBeGreaterThanOrEqual(startedAt);
        expect(next.joinedAt!.getTime()).toBeLessThanOrEqual(finishedAt);
      }
      expect(await member(company, users.recruiter1)).toMatchObject({
        id: outgoing.id,
        publicId: outgoing.publicId,
        joinedAt: outgoing.joinedAt,
        createdAt: outgoing.createdAt,
        role: 'RECRUITER',
        status: 'ACTIVE',
      });
      expect(await member(companies.other, users.recruiter2)).toEqual(
        otherBefore,
      );
      expect(
        await prisma.company.findUniqueOrThrow({
          where: { id: BigInt(company.internalId) },
        }),
      ).toEqual(companyBefore);
      expect(
        await prisma.job.findUniqueOrThrow({ where: { id: job.id } }),
      ).toEqual(job);
      expect(
        await prisma.jobVersion.findUniqueOrThrow({
          where: { id: version.id },
        }),
      ).toEqual(version);
      expect(
        await prisma.userRole.findMany({
          where: { userId: { in: userIds } },
          orderBy: { id: 'asc' },
        }),
      ).toEqual(rolesBefore);
      expect(
        await prisma.authSession.findMany({
          where: { id: { in: extraSessionIds } },
          orderBy: { id: 'asc' },
        }),
      ).toEqual(sessionsBefore);
      const audits = await auditRows(company);
      expect(audits).toHaveLength(1);
      expect(audits[0]).toMatchObject({
        actorUserId: BigInt(users.admin.internalId),
        action: 'ADMIN_COMPANY_OWNER_TRANSFERRED',
        entityType: 'COMPANY',
        entityId: company.id,
        metadata: {
          outgoingOwners: [
            {
              userId: users.recruiter1.id,
              membershipId: outgoing.publicId,
              role: 'OWNER',
              status: 'ACTIVE',
            },
          ],
          target: {
            userId: users.recruiter2.id,
            membershipId: previous.publicId,
            previousMembership: {
              id: previous.publicId,
              role: 'REVIEWER',
              status,
              joinedAt: joinedAt?.toISOString() ?? null,
            },
          },
          previousOwnerAction: 'KEEP_AS_RECRUITER',
          reason: dto.reason,
        },
      });
    },
  );

  it('uses real company access after KEEP and REMOVE without granting or removing global roles', async () => {
    const { users, companies } = current();
    const company = companies.owned;
    const admin = actor(users.admin, ['ADMIN']);
    const r1 = actor(users.recruiter1, ['RECRUITER']);
    const r2 = actor(users.recruiter2, ['RECRUITER']);
    expect(
      await access.requireCompanyAccess(admin, company.id, ['OWNER']),
    ).toMatchObject({
      membership: null,
      scope: 'SYSTEM_ADMIN',
    });
    expect(
      await prisma.recruiterProfile.findUnique({ where: { userId: admin.id } }),
    ).toBeNull();
    const rolesBefore = await prisma.userRole.findMany({
      where: { userId: { in: [r1.id, r2.id, admin.id] } },
      orderBy: { id: 'asc' },
    });
    for (const userId of [r1.id, r2.id, admin.id]) {
      const session = await prisma.authSession.create({
        data: {
          userId,
          refreshTokenHash: randomUUID(),
          expiresAt: new Date(Date.now() + 86_400_000),
        },
      });
      extraSessionIds.push(session.id);
    }
    const sessionsBefore = await prisma.authSession.findMany({
      where: { id: { in: extraSessionIds } },
      orderBy: { id: 'asc' },
    });
    const unrelated = await member(companies.other, users.recruiter2);
    await changeOwner(
      company,
      transfer(users.recruiter2, [users.recruiter1], 'KEEP_AS_RECRUITER'),
    );
    expect(
      await access.requireCompanyAccess(r1, company.id, ['OWNER', 'RECRUITER']),
    ).toMatchObject({
      membership: { role: 'RECRUITER', status: 'ACTIVE' },
      scope: 'COMPANY_MEMBER',
    });
    expect(
      await access.requireCompanyAccess(r2, company.id, ['OWNER']),
    ).toMatchObject({ membership: { role: 'OWNER' } });
    const outgoing = (await member(company, users.recruiter2))!;
    await changeOwner(
      company,
      transfer(users.recruiter1, [users.recruiter2], 'REMOVE_COMPANY_ACCESS'),
    );
    await expect(
      access.requireCompanyAccess(r2, company.id),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(await member(company, users.recruiter2)).toMatchObject({
      id: outgoing.id,
      publicId: outgoing.publicId,
      createdAt: outgoing.createdAt,
      joinedAt: outgoing.joinedAt,
      role: 'RECRUITER',
      status: 'LEFT',
    });
    expect(
      await access.requireCompanyAccess(r1, company.id, ['OWNER']),
    ).toMatchObject({ membership: { role: 'OWNER' } });
    expect(
      await access.requireCompanyAccess(r2, companies.other.id, ['OWNER']),
    ).toMatchObject({ membership: { role: 'OWNER' } });
    expect(await member(companies.other, users.recruiter2)).toEqual(unrelated);
    expect(
      await access.requireCompanyAccess(admin, company.id, ['OWNER']),
    ).toMatchObject({ membership: null, scope: 'SYSTEM_ADMIN' });
    expect(await member(company, users.admin)).toBeNull();
    expect(
      await prisma.userRole.findMany({
        where: { userId: { in: [r1.id, r2.id, admin.id] } },
        orderBy: { id: 'asc' },
      }),
    ).toEqual(rolesBefore);
    expect(
      await prisma.authSession.findMany({
        where: { id: { in: extraSessionIds } },
        orderBy: { id: 'asc' },
      }),
    ).toEqual(sessionsBefore);
    await expectSingleOwner(company, users.recruiter1.id);
    expect((await auditRows(company)).map((event) => event.action)).toEqual([
      'ADMIN_COMPANY_OWNER_TRANSFERRED',
      'ADMIN_COMPANY_OWNER_TRANSFERRED',
    ]);
  });

  it.each([
    { status: 'SUSPENDED', action: 'KEEP_AS_RECRUITER' },
    { status: 'SUSPENDED', action: 'REMOVE_COMPANY_ACCESS' },
    { status: 'ARCHIVED', action: 'KEEP_AS_RECRUITER' },
    { status: 'ARCHIVED', action: 'REMOVE_COMPANY_ACCESS' },
  ] as const)(
    'consolidates every outgoing owner on $status with $action, preserving lifecycle',
    async ({ status, action }) => {
      const { users, companies } = current();
      const company = companies.owned;
      const thirdOwner = users.pickerRecruiters[0];
      await prisma.company.update({
        where: { id: BigInt(company.internalId) },
        data: { status },
      });
      await prisma.user.update({
        where: { id: BigInt(users.recruiter1.internalId) },
        data: { status: 'DISABLED' },
      });
      for (const user of [users.recruiter2, thirdOwner]) {
        await prisma.companyMembership.create({
          data: {
            companyId: BigInt(company.internalId),
            userId: BigInt(user.internalId),
            role: 'OWNER',
            status: 'ACTIVE',
            joinedAt: new Date('2020-01-01T00:00:00.000Z'),
          },
        });
      }
      const before = await memberships.findActiveOwners(
        BigInt(company.internalId),
      );
      const targetBefore = (await member(company, users.recruiter2))!;
      const result = await changeOwner(
        company,
        transfer(
          users.recruiter2,
          [thirdOwner, users.recruiter1, users.recruiter2],
          action,
        ),
      );
      expect(result.previousOwnerUserIds.sort()).toEqual(
        [thirdOwner.id, users.recruiter1.id].sort(),
      );
      expect(result.previousOwnerAction).toBe(action);
      const target = await expectSingleOwner(company, users.recruiter2.id);
      expect(target).toMatchObject({
        id: targetBefore.id,
        publicId: targetBefore.publicId,
        joinedAt: targetBefore.joinedAt,
      });
      for (const previous of before.filter(
        (owner) => owner.user.publicId !== users.recruiter2.id,
      )) {
        expect(
          await memberships.findByCompanyAndUser(
            BigInt(company.internalId),
            previous.userId,
          ),
        ).toMatchObject({
          id: previous.id,
          publicId: previous.publicId,
          createdAt: previous.createdAt,
          joinedAt: previous.joinedAt,
          role: 'RECRUITER',
          status: action === 'KEEP_AS_RECRUITER' ? 'ACTIVE' : 'LEFT',
        });
      }
      expect(
        await prisma.company.findUniqueOrThrow({
          where: { id: BigInt(company.internalId) },
        }),
      ).toMatchObject({
        status,
        createdByUserId: BigInt(users.recruiter1.internalId),
        deletedAt: null,
      });
      expect(
        await access.requireCompanyAccess(
          actor(users.admin, ['ADMIN']),
          company.id,
        ),
      ).toMatchObject({
        scope: 'SYSTEM_ADMIN',
        membership: null,
      });
      await expect(
        access.requireCompanyAccess(
          actor(users.recruiter2, ['RECRUITER']),
          company.id,
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect((await auditRows(company))[0]).toMatchObject({
        metadata: {
          outgoingOwners: before
            .filter((owner) => owner.user.publicId !== users.recruiter2.id)
            .map((owner) => ({
              userId: owner.user.publicId,
              membershipId: owner.publicId,
              role: 'OWNER',
              status: 'ACTIVE',
            })),
          previousOwnerAction: action,
        },
      });
    },
  );

  it('rejects stale owner snapshots and no-op ownership without creating audit rows', async () => {
    const { users, companies } = current();
    await expect(
      changeOwner(companies.owned, assign(users.recruiter2)),
    ).rejects.toBeInstanceOf(ConflictException);
    await expect(
      changeOwner(
        companies.owned,
        transfer(users.recruiter1, [users.recruiter1]),
      ),
    ).rejects.toMatchObject({
      message: 'User is already the company owner',
    });
    await expectSingleOwner(companies.owned, users.recruiter1.id);
    expect(await member(companies.owned, users.recruiter2)).toBeNull();
    expect(await auditRows(companies.owned)).toEqual([]);
  });

  it.each(['disabled', 'deleted', 'candidate', 'admin-only'] as const)(
    'rejects an ineligible %s target using the current database identity',
    async (kind) => {
      const { users, companies } = current();
      const target =
        kind === 'candidate'
          ? users.candidate
          : kind === 'admin-only'
            ? users.admin
            : users.recruiter2;
      if (kind === 'disabled' || kind === 'deleted') {
        await prisma.user.update({
          where: { id: BigInt(target.internalId) },
          data:
            kind === 'disabled'
              ? { status: 'DISABLED' }
              : { deletedAt: new Date() },
        });
      }
      const attempt = changeOwner(companies.ownerless, assign(target));
      await expect(attempt).rejects.toBeInstanceOf(BadRequestException);
      await expect(attempt).rejects.toMatchObject({
        message: 'New owner must be an active recruiter',
      });
      expect(
        await memberships.findActiveOwners(
          BigInt(companies.ownerless.internalId),
        ),
      ).toEqual([]);
      expect(await auditRows(companies.ownerless)).toEqual([]);
    },
  );

  it('assigns an eligible recruiter without a profile and records only public ownership metadata', async () => {
    const { users, companies } = current();
    expect(
      await prisma.recruiterProfile.findUnique({
        where: { userId: BigInt(users.recruiter1.internalId) },
      }),
    ).toBeNull();
    const result = await changeOwner(
      companies.ownerless,
      assign(users.recruiter1),
    );
    expect(result).toEqual({
      id: companies.ownerless.id,
      ownerUserId: users.recruiter1.id,
      previousOwnerUserIds: [],
      previousOwnerAction: null,
    });
    const owner = await expectSingleOwner(
      companies.ownerless,
      users.recruiter1.id,
    );
    expect(owner.joinedAt).toBeInstanceOf(Date);
    const [event] = await auditRows(companies.ownerless);
    expect(event).toMatchObject({
      action: 'ADMIN_COMPANY_OWNER_ASSIGNED',
      actorUserId: BigInt(users.admin.internalId),
      metadata: {
        outgoingOwners: [],
        target: {
          userId: users.recruiter1.id,
          membershipId: owner.publicId,
          previousMembership: null,
        },
        previousOwnerAction: null,
      },
    });
    expect(() => JSON.stringify(event.metadata)).not.toThrow();
    expect(await member(companies.ownerless, users.admin)).toBeNull();
  });

  it('filters picker search before pagination, stably orders 21 recruiters and projects no private fields', async () => {
    const { users, runId } = current();
    const expected = [
      users.recruiter1,
      users.recruiter2,
      ...users.pickerRecruiters,
    ].sort((left, right) =>
      left.email < right.email ? -1 : left.email > right.email ? 1 : 0,
    );
    const first = await service.listEligibleRecruiters({
      page: 1,
      limit: 20,
      q: runId.toUpperCase(),
    });
    const second = await service.listEligibleRecruiters({
      page: 2,
      limit: 20,
      q: runId,
    });
    expect(first.pagination).toEqual({
      page: 1,
      limit: 20,
      total: 21,
      totalPages: 2,
    });
    expect(second.pagination).toEqual({
      page: 2,
      limit: 20,
      total: 21,
      totalPages: 2,
    });
    expect(first.items.map((item) => item.id)).toEqual(
      expected.slice(0, 20).map((user) => user.id),
    );
    expect(second.items.map((item) => item.id)).toEqual([users.recruiter2.id]);
    expect(
      await service.listEligibleRecruiters({ page: 1, limit: 20, q: runId }),
    ).toEqual(first);
    for (const item of [...first.items, ...second.items]) {
      expect(Object.keys(item).sort()).toEqual(['email', 'fullName', 'id']);
      expect(item.fullName).toBeNull();
      expect(typeof item.id).toBe('string');
    }
    const raw = await repository.listEligibleRecruiters({
      page: 1,
      limit: 20,
      q: runId,
    });
    for (const item of raw.items) {
      expect(Object.keys(item).sort()).toEqual([
        'email',
        'publicId',
        'recruiterProfile',
      ]);
    }
    const onlyR2 = await service.listEligibleRecruiters({
      page: 1,
      limit: 1,
      q: users.recruiter2.email.toUpperCase(),
    });
    expect(onlyR2.pagination.total).toBe(1);
    expect(onlyR2.items.map((item) => item.id)).toEqual([users.recruiter2.id]);
    expect(
      (
        await service.listEligibleRecruiters({
          page: 2,
          limit: 1,
          q: users.recruiter2.email,
        })
      ).items,
    ).toEqual([]);
    expect(
      [...first.items, ...second.items].map((item) => item.id),
    ).not.toContain(users.admin.id);
    expect(
      [...first.items, ...second.items].map((item) => item.id),
    ).not.toContain(users.candidate.id);
  });

  it('excludes disabled/deleted/pending recruiters and supports assigned ADMIN+RECRUITER and name search', async () => {
    const { users, runId } = current();
    const [disabled, deleted, pending] = users.pickerRecruiters;
    await prisma.user.update({
      where: { id: BigInt(disabled.internalId) },
      data: { status: 'DISABLED' },
    });
    await prisma.user.update({
      where: { id: BigInt(deleted.internalId) },
      data: { deletedAt: new Date() },
    });
    await prisma.user.update({
      where: { id: BigInt(pending.internalId) },
      data: { status: 'PENDING_VERIFICATION' },
    });
    const recruiterRole = await prisma.role.findUniqueOrThrow({
      where: { code: 'RECRUITER' },
    });
    await prisma.userRole.create({
      data: {
        userId: BigInt(users.admin.internalId),
        roleId: recruiterRole.id,
      },
    });
    extraProfileUserIds.push(BigInt(users.recruiter1.internalId));
    const fullName = `Ownership Search ${runId}`;
    await prisma.recruiterProfile.create({
      data: { userId: BigInt(users.recruiter1.internalId), fullName },
    });
    const result = await service.listEligibleRecruiters({
      page: 1,
      limit: 100,
      q: runId,
    });
    expect(result.pagination.total).toBe(19);
    const ids = result.items.map((item) => item.id);
    expect(ids).toContain(users.admin.id);
    for (const user of [disabled, deleted, pending, users.candidate])
      expect(ids).not.toContain(user.id);
    const search = await service.listEligibleRecruiters({
      page: 1,
      limit: 1,
      q: fullName.toUpperCase(),
    });
    expect(search.pagination.total).toBe(1);
    expect(search.items).toEqual([
      { id: users.recruiter1.id, email: users.recruiter1.email, fullName },
    ]);
    for (const user of [disabled, deleted, pending, users.candidate]) {
      expect(
        await repository.findEligibleRecruiterById(BigInt(user.internalId)),
      ).toBeNull();
    }
    expect(
      await repository.findEligibleRecruiterById(
        BigInt(users.admin.internalId),
      ),
    ).toEqual({
      id: BigInt(users.admin.internalId),
      publicId: users.admin.id,
      email: users.admin.email,
    });
  });
});
