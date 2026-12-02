import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { SYSTEM_RECRUITMENT_STAGE_CODES } from '../applications/types/recruitment-stage.type';
import type {
  AdminApplicationsQueryDto,
  AdminAiRunsQueryDto,
  AdminCompaniesQueryDto,
  AdminJobsQueryDto,
  AdminRecruiterRequestsQueryDto,
  AdminRecruitersQueryDto,
  AdminUsersQueryDto,
} from './admin.dto';

type DbClient = PrismaService | Prisma.TransactionClient;

interface AdminApplicationScopeResult {
  rows: Array<{ id: string; stageEnteredAt: string; idleDays: number }>;
  total: bigint;
  summary: { all: number; applied: number; inProgress: number; stale: number };
  groups: {
    companies: Array<{ id: string; name: string; count: number }>;
    jobs: Array<{
      id: string;
      title: string;
      companyId: string;
      count: number;
    }>;
    stages: Array<{ code: string; count: number }>;
  };
}

const eligibleRecruiterWhere = {
  status: 'ACTIVE',
  deletedAt: null,
  userRoles: { some: { role: { code: 'RECRUITER' } } },
} satisfies Prisma.UserWhereInput;

const eligibleRecruiterSelect = {
  publicId: true,
  email: true,
  recruiterProfile: { select: { fullName: true } },
} satisfies Prisma.UserSelect;

const eligibleRecruiterIdentitySelect = {
  id: true,
  publicId: true,
  email: true,
} satisfies Prisma.UserSelect;

export type EligibleRecruiter = Prisma.UserGetPayload<{
  select: typeof eligibleRecruiterSelect;
}>;

export type EligibleRecruiterIdentity = Prisma.UserGetPayload<{
  select: typeof eligibleRecruiterIdentitySelect;
}>;

@Injectable()
export class AdminRepository {
  constructor(private readonly prisma: PrismaService) {}

  async getOverview() {
    const [
      users,
      companies,
      jobs,
      applications,
      pipelines,
      failedResumeParses,
      failedJobRuns,
      failedMatchRuns,
      failedRecommendationRuns,
    ] = await Promise.all([
      this.prisma.user.groupBy({ by: ['status'], _count: { _all: true } }),
      this.prisma.company.groupBy({ by: ['status'], _count: { _all: true } }),
      this.prisma.job.groupBy({ by: ['status'], _count: { _all: true } }),
      this.prisma.application.count(),
      this.prisma.aiPipelineVersion.count({ where: { isActive: true } }),
      this.prisma.resumeParseRun.count({ where: { status: 'FAILED' } }),
      this.prisma.jobIntelligenceRun.count({ where: { status: 'FAILED' } }),
      this.prisma.applicationMatchRun.count({ where: { status: 'FAILED' } }),
      this.prisma.candidateJobRecommendationRun.count({
        where: { status: 'FAILED' },
      }),
    ]);
    return {
      users,
      companies,
      jobs,
      applications,
      pipelines,
      failedResumeParses,
      failedJobRuns,
      failedMatchRuns,
      failedRecommendationRuns,
    };
  }

  async listUsers(query: AdminUsersQueryDto) {
    const where = query.status ? { status: query.status } : undefined;
    const [items, total] = await Promise.all([
      this.prisma.user.findMany({
        where,
        select: {
          id: true,
          publicId: true,
          email: true,
          status: true,
          emailVerifiedAt: true,
          lastLoginAt: true,
          createdAt: true,
          deletedAt: true,
          userRoles: { select: { role: { select: { code: true } } } },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      this.prisma.user.count({ where }),
    ]);
    return { items, total };
  }

  async listEligibleRecruiters(
    query: AdminRecruitersQueryDto,
  ): Promise<{ items: EligibleRecruiter[]; total: number }> {
    const where: Prisma.UserWhereInput = {
      ...eligibleRecruiterWhere,
      ...(query.q
        ? {
            OR: [
              { email: { contains: query.q, mode: 'insensitive' } },
              {
                recruiterProfile: {
                  fullName: { contains: query.q, mode: 'insensitive' },
                },
              },
            ],
          }
        : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.user.findMany({
        where,
        select: eligibleRecruiterSelect,
        orderBy: [{ email: 'asc' }, { id: 'asc' }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      this.prisma.user.count({ where }),
    ]);
    return { items, total };
  }

  findEligibleRecruiterById(
    userId: bigint,
    db: DbClient = this.prisma,
  ): Promise<EligibleRecruiterIdentity | null> {
    return db.user.findFirst({
      where: { ...eligibleRecruiterWhere, id: userId },
      select: eligibleRecruiterIdentitySelect,
    });
  }

  async listRecruiterRequests(query: AdminRecruiterRequestsQueryDto) {
    const where: Prisma.RoleRequestWhereInput = {
      roleCode: 'RECRUITER',
      ...(query.requestId ? { publicId: query.requestId } : {}),
      ...(query.status ? { status: query.status } : {}),
    };
    const select = {
      id: true,
      publicId: true,
      status: true,
      requestData: true,
      revision: true,
      reviewedAt: true,
      decisionReason: true,
      createdAt: true,
      updatedAt: true,
      user: {
        select: {
          id: true,
          publicId: true,
          email: true,
          status: true,
          emailVerifiedAt: true,
        },
      },
      reviewedBy: { select: { publicId: true, email: true } },
      company: { select: { publicId: true, name: true, slug: true } },
    } satisfies Prisma.RoleRequestSelect;
    const [items, total] = await Promise.all([
      this.prisma.roleRequest.findMany({
        where,
        select,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      this.prisma.roleRequest.count({ where }),
    ]);
    return { items, total };
  }

  async lockRoleRequestByPublicId(
    requestId: string,
    db: Prisma.TransactionClient,
  ) {
    const rows = await db.$queryRaw<Array<{ id: bigint }>>(
      Prisma.sql`SELECT id FROM role_requests WHERE public_id = ${requestId} FOR UPDATE`,
    );
    return rows[0]?.id ?? null;
  }

  findRoleRequestForReviewByPublicId(
    requestId: string,
    db: DbClient = this.prisma,
  ) {
    return db.roleRequest.findUnique({
      where: { publicId: requestId },
      select: {
        id: true,
        publicId: true,
        userId: true,
        roleCode: true,
        status: true,
        requestData: true,
        user: {
          select: {
            id: true,
            publicId: true,
            email: true,
            status: true,
            emailVerifiedAt: true,
          },
        },
      },
    });
  }

  findRoleRequestForReview(requestId: bigint, db: DbClient = this.prisma) {
    return db.roleRequest.findUnique({
      where: { id: requestId },
      select: {
        id: true,
        publicId: true,
        userId: true,
        roleCode: true,
        status: true,
        revision: true,
        requestData: true,
        user: {
          select: {
            publicId: true,
            email: true,
            status: true,
            emailVerifiedAt: true,
          },
        },
      },
    });
  }

  async lockUserByPublicId(userId: string, db: Prisma.TransactionClient) {
    const rows = await db.$queryRaw<Array<{ id: bigint }>>(
      Prisma.sql`SELECT id FROM users WHERE public_id = ${userId} FOR UPDATE`,
    );
    return rows[0]?.id ?? null;
  }

  /**
   * Serializes decisions that could remove the last active admin for the rest
   * of the transaction. Take it after the target user's row lock.
   */
  async lockAdminAvailability(db: Prisma.TransactionClient) {
    await db.$executeRaw(
      Prisma.sql`SELECT pg_advisory_xact_lock(hashtext('admin-availability'))`,
    );
  }

  countActiveAdminsExcluding(userId: bigint, db: DbClient = this.prisma) {
    return db.user.count({
      where: {
        id: { not: userId },
        status: 'ACTIVE',
        deletedAt: null,
        userRoles: { some: { role: { code: 'ADMIN' } } },
      },
    });
  }

  async findSoleOwnerActiveCompanyPublicIds(
    userId: bigint,
    db: DbClient = this.prisma,
  ) {
    const companies = await db.company.findMany({
      where: {
        status: 'ACTIVE',
        deletedAt: null,
        memberships: { some: { userId, role: 'OWNER', status: 'ACTIVE' } },
        NOT: {
          memberships: {
            some: {
              userId: { not: userId },
              role: 'OWNER',
              status: 'ACTIVE',
            },
          },
        },
      },
      select: { publicId: true },
      orderBy: { id: 'asc' },
    });
    return companies.map((company) => company.publicId);
  }

  findUserOperationalById(userId: bigint, db: DbClient = this.prisma) {
    return db.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        publicId: true,
        email: true,
        status: true,
        emailVerifiedAt: true,
        userRoles: { select: { role: { select: { code: true } } } },
      },
    });
  }

  updateUserStatus(
    userId: bigint,
    status: 'ACTIVE' | 'DISABLED' | 'PENDING_VERIFICATION',
    db: DbClient = this.prisma,
  ) {
    return db.user.update({ where: { id: userId }, data: { status } });
  }

  async revokeActiveUserSessions(
    userId: bigint,
    revokedAt: Date,
    db: DbClient = this.prisma,
  ) {
    const result = await db.authSession.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt },
    });
    await db.webPushSubscription.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt },
    });
    await db.notificationDelivery.updateMany({
      where: { recipientUserId: userId, status: 'PENDING' },
      data: { status: 'SKIPPED' },
    });
    return result.count;
  }

  async listCompanies(query: AdminCompaniesQueryDto) {
    const ownerMembership = {
      some: { role: 'OWNER', status: 'ACTIVE' },
    } satisfies Prisma.CompanyMembershipListRelationFilter;
    const where: Prisma.CompanyWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.q
        ? {
            OR: [
              { name: { contains: query.q, mode: 'insensitive' } },
              { slug: { contains: query.q, mode: 'insensitive' } },
            ],
          }
        : {}),
      ...(query.ownership === 'ASSIGNED'
        ? { memberships: ownerMembership }
        : {}),
      ...(query.ownership === 'UNASSIGNED'
        ? { memberships: { none: ownerMembership.some } }
        : {}),
      ...(query.jobs === 'WITH_JOBS' ? { jobs: { some: {} } } : {}),
      ...(query.jobs === 'WITHOUT_JOBS' ? { jobs: { none: {} } } : {}),
    };
    const direction = query.sortOrder ?? 'desc';
    const primaryOrder: Prisma.CompanyOrderByWithRelationInput =
      query.sortBy === 'name'
        ? { name: direction }
        : query.sortBy === 'jobCount'
          ? { jobs: { _count: direction } }
          : query.sortBy === 'membershipCount'
            ? { memberships: { _count: direction } }
            : { createdAt: direction };
    const [items, total] = await Promise.all([
      this.prisma.company.findMany({
        where,
        select: {
          id: true,
          publicId: true,
          name: true,
          slug: true,
          status: true,
          createdAt: true,
          updatedAt: true,
          deletedAt: true,
          _count: { select: { memberships: true, jobs: true } },
          memberships: {
            where: ownerMembership.some,
            select: { id: true },
            take: 1,
          },
        },
        orderBy: [primaryOrder, { id: 'desc' }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      this.prisma.company.count({ where }),
    ]);
    return { items, total };
  }

  async lockCompanyByPublicId(companyId: string, db: Prisma.TransactionClient) {
    const rows = await db.$queryRaw<Array<{ id: bigint }>>(
      Prisma.sql`SELECT id FROM companies WHERE public_id = ${companyId} FOR UPDATE`,
    );
    return rows[0]?.id ?? null;
  }

  findCompanyOperationalById(companyId: bigint, db: DbClient = this.prisma) {
    return db.company.findUnique({
      where: { id: companyId },
      select: {
        id: true,
        publicId: true,
        name: true,
        slug: true,
        status: true,
        deletedAt: true,
      },
    });
  }

  updateCompanyStatus(
    companyId: bigint,
    status: 'ACTIVE' | 'SUSPENDED',
    db: DbClient = this.prisma,
  ) {
    return db.company.update({
      where: { id: companyId },
      data: { status, updatedAt: new Date() },
    });
  }

  async lockJobByPublicId(jobPublicId: string, db: DbClient = this.prisma) {
    const rows = await db.$queryRaw<Array<{ id: bigint }>>`
      SELECT id FROM jobs WHERE public_id = ${jobPublicId} FOR UPDATE
    `;
    return rows[0]?.id ?? null;
  }

  findJobOperationalById(jobId: bigint, db: DbClient = this.prisma) {
    return db.job.findUnique({
      where: { id: jobId },
      select: {
        id: true,
        publicId: true,
        companyId: true,
        slug: true,
        status: true,
        closedAt: true,
        deletedAt: true,
        currentPublishedVersionId: true,
        company: {
          select: {
            id: true,
            publicId: true,
            name: true,
            status: true,
          },
        },
      },
    });
  }

  findJobVersionDeadline(versionId: bigint, db: DbClient = this.prisma) {
    return db.jobVersion.findUnique({
      where: { id: versionId },
      select: { applicationDeadline: true },
    });
  }

  updateJobStatus(
    jobId: bigint,
    status: string,
    closedAt: Date | null,
    db: DbClient = this.prisma,
  ) {
    return db.job.update({
      where: { id: jobId },
      data: {
        status,
        closedAt,
        updatedAt: new Date(),
      },
    });
  }

  findCompanyWithMembers(companyId: string) {
    return this.prisma.company.findUnique({
      where: { publicId: companyId },
      select: {
        id: true,
        publicId: true,
        name: true,
        slug: true,
        status: true,
        createdAt: true,
        updatedAt: true,
        deletedAt: true,
        memberships: {
          select: {
            publicId: true,
            role: true,
            status: true,
            joinedAt: true,
            createdAt: true,
            user: {
              select: {
                publicId: true,
                email: true,
                status: true,
                lastLoginAt: true,
              },
            },
          },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        },
      },
    });
  }

  async listJobs(query: AdminJobsQueryDto) {
    const where: Prisma.JobWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.companyId ? { company: { publicId: query.companyId } } : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.job.findMany({
        where,
        select: {
          id: true,
          publicId: true,
          slug: true,
          status: true,
          firstPublishedAt: true,
          closedAt: true,
          createdAt: true,
          company: { select: { publicId: true, name: true, slug: true } },
          job_versions_jobs_current_published_version_id_idTojob_versions: {
            select: {
              id: true,
              publicId: true,
              versionNo: true,
              title: true,
              publishedAt: true,
            },
          },
          _count: { select: { applications: true } },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      this.prisma.job.count({ where }),
    ]);
    return { items, total };
  }

  async listApplications(query: AdminApplicationsQueryDto, now: Date) {
    // Global administrators may inspect suspended companies, but never deleted ones.
    if (query.companyIds?.length) {
      const companies = await this.prisma.company.findMany({
        where: { publicId: { in: query.companyIds }, deletedAt: null },
        select: { publicId: true },
      });
      if (companies.length !== query.companyIds.length)
        throw new NotFoundException('Company not found');
    }
    if (query.jobIds?.length) {
      const jobs = await this.prisma.job.findMany({
        where: { publicId: { in: query.jobIds }, company: { deletedAt: null } },
        select: { publicId: true, company: { select: { publicId: true } } },
      });
      if (jobs.length !== query.jobIds.length)
        throw new NotFoundException('Job not found');
      if (
        query.companyIds?.length &&
        jobs.some((job) => !query.companyIds!.includes(job.company.publicId))
      )
        throw new BadRequestException(
          'Selected jobs must belong to selected companies',
        );
    }
    const predicates: Prisma.Sql[] = [Prisma.sql`c.deleted_at IS NULL`];
    if (query.companyIds?.length)
      predicates.push(
        Prisma.sql`c.public_id IN (${Prisma.join(query.companyIds)})`,
      );
    if (query.jobIds?.length)
      predicates.push(
        Prisma.sql`j.public_id IN (${Prisma.join(query.jobIds)})`,
      );
    if (query.appliedFrom)
      predicates.push(
        Prisma.sql`a.applied_at >= ${new Date(query.appliedFrom)}`,
      );
    if (query.appliedBefore)
      predicates.push(
        Prisma.sql`a.applied_at < ${new Date(query.appliedBefore)}`,
      );
    if (query.q)
      predicates.push(Prisma.sql`(
      strpos(lower(cp.full_name), lower(${query.q})) > 0 OR
      strpos(lower(u.email), lower(${query.q})) > 0 OR
      strpos(lower(jv.title), lower(${query.q})) > 0 OR
      strpos(lower(c.name), lower(${query.q})) > 0
    )`);
    const listPredicates: Prisma.Sql[] = [Prisma.sql`TRUE`];
    if (query.stageCodes?.length)
      listPredicates.push(
        Prisma.sql`stage_code IN (${Prisma.join(query.stageCodes)})`,
      );
    if (query.staleOnly) listPredicates.push(Prisma.sql`is_stale`);
    const direction =
      query.sortDirection === 'asc' ? Prisma.sql`ASC` : Prisma.sql`DESC`;
    const [scope] = await this.prisma.$queryRaw<
      AdminApplicationScopeResult[]
    >(Prisma.sql`
      WITH base AS (
        SELECT a.id, a.applied_at, s.code AS stage_code,
          c.public_id AS company_id, c.name AS company_name,
          j.public_id AS job_id, jv.title AS job_title,
          COALESCE(h.created_at, a.applied_at) AS stage_entered_at,
          floor(extract(epoch FROM (${now}::timestamptz - COALESCE(h.created_at, a.applied_at))) / 86400)::int AS idle_days,
          (a.withdrawn_at IS NULL AND NOT s.is_terminal
            AND s.code NOT IN ('HIRED', 'REJECTED', 'WITHDRAWN')
            AND COALESCE(h.created_at, a.applied_at) <= ${now}::timestamptz - ${query.idleDays} * interval '1 day') AS is_stale
        FROM applications a
        JOIN jobs j ON j.id = a.job_id
        JOIN companies c ON c.id = j.company_id
        JOIN job_versions jv ON jv.id = a.job_version_id
        JOIN candidate_profiles cp ON cp.id = a.candidate_profile_id
        JOIN users u ON u.id = cp.user_id
        JOIN recruitment_stages s ON s.id = a.current_stage_id
        LEFT JOIN LATERAL (
          SELECT sh.created_at FROM application_stage_history sh
          WHERE sh.application_id = a.id AND sh.to_stage_id = a.current_stage_id
          ORDER BY sh.created_at DESC, sh.id DESC LIMIT 1
        ) h ON TRUE
        WHERE ${Prisma.join(predicates, ' AND ')}
      ), filtered AS (
        SELECT * FROM base WHERE ${Prisma.join(listPredicates, ' AND ')}
      ), paged AS (
        SELECT * FROM filtered ORDER BY applied_at ${direction}, id ${direction}
        LIMIT ${query.limit} OFFSET ${(query.page - 1) * query.limit}
      ), company_groups AS (
        SELECT company_id, company_name, count(*)::int AS count FROM base
        GROUP BY company_id, company_name ORDER BY count DESC, company_id ASC LIMIT 10
      ), job_groups AS (
        SELECT job_id, company_id, min(job_title) AS title, count(*)::int AS count FROM base
        GROUP BY job_id, company_id ORDER BY count DESC, job_id ASC LIMIT 10
      )
      SELECT
        COALESCE((SELECT json_agg(json_build_object('id', id::text,
          'stageEnteredAt', stage_entered_at, 'idleDays', idle_days)
          ORDER BY applied_at ${direction}, id ${direction}) FROM paged), '[]'::json) AS rows,
        (SELECT count(*) FROM filtered) AS total,
        (SELECT json_build_object('all', count(*)::int,
          'applied', count(*) FILTER (WHERE stage_code = 'APPLIED')::int,
          'inProgress', count(*) FILTER (WHERE stage_code IN ('SCREENING','SHORTLISTED','INTERVIEW','OFFER'))::int,
          'stale', count(*) FILTER (WHERE is_stale)::int) FROM base) AS summary,
        json_build_object(
          'companies', COALESCE((SELECT json_agg(json_build_object('id', company_id,
            'name', company_name, 'count', count) ORDER BY count DESC, company_id ASC) FROM company_groups), '[]'::json),
          'jobs', COALESCE((SELECT json_agg(json_build_object('id', job_id, 'title', title,
            'companyId', company_id, 'count', count) ORDER BY count DESC, job_id ASC) FROM job_groups), '[]'::json),
          'stages', (SELECT json_agg(json_build_object('code', codes.code,
            'count', (SELECT count(*)::int FROM base WHERE stage_code = codes.code)) ORDER BY codes.ordinal)
            FROM unnest(ARRAY[${Prisma.join(SYSTEM_RECRUITMENT_STAGE_CODES)}]::text[]) WITH ORDINALITY codes(code, ordinal))
        ) AS groups
    `);
    const items = await this.prisma.application.findMany({
      where: {
        id: { in: scope.rows.map((row) => BigInt(row.id)) },
        job: { company: { deletedAt: null } },
      },
      select: {
        id: true,
        publicId: true,
        source: true,
        appliedAt: true,
        withdrawnAt: true,
        createdAt: true,
        candidateProfile: {
          select: {
            id: true,
            publicId: true,
            fullName: true,
            user: { select: { email: true } },
          },
        },
        currentStage: {
          select: {
            publicId: true,
            code: true,
            name: true,
            isTerminal: true,
          },
        },
        job: {
          select: {
            id: true,
            publicId: true,
            slug: true,
            company: { select: { publicId: true, name: true } },
          },
        },
        jobVersion: {
          select: { publicId: true, versionNo: true, title: true },
        },
        currentMatchRun: {
          select: {
            id: true,
            publicId: true,
            status: true,
            errorCode: true,
            pipelineVersion: {
              select: { code: true, semanticVersion: true },
            },
          },
        },
      },
    });
    const itemsById = new Map(items.map((item) => [item.id, item]));
    return {
      items: scope.rows.flatMap((row) => {
        const item = itemsById.get(BigInt(row.id));
        return item
          ? [
              {
                ...item,
                stageEnteredAt: new Date(row.stageEnteredAt),
                idleDays: row.idleDays,
              },
            ]
          : [];
      }),
      total: Number(scope.total),
      summary: scope.summary,
      groups: scope.groups,
    };
  }

  async listAiRuns(query: AdminAiRunsQueryDto) {
    const takePerType = query.page * query.limit;
    const status = query.status ? { status: query.status } : undefined;
    const includeResume = !query.type || query.type === 'RESUME_PARSE';
    const includeJob = !query.type || query.type === 'JOB_INTELLIGENCE';
    const includeMatch = !query.type || query.type === 'APPLICATION_MATCH';
    const [resumeRuns, resumeTotal, jobRuns, jobTotal, matchRuns, matchTotal] =
      await Promise.all([
        includeResume
          ? this.prisma.resumeParseRun.findMany({
              where: status,
              select: {
                id: true,
                publicId: true,
                resumeVersion: { select: { publicId: true } },
                status: true,
                detectedLanguage: true,
                errorCode: true,
                errorMessage: true,
                startedAt: true,
                completedAt: true,
                createdAt: true,
                pipelineVersion: {
                  select: { code: true, semanticVersion: true },
                },
              },
              orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
              take: takePerType,
            })
          : Promise.resolve([]),
        includeResume
          ? this.prisma.resumeParseRun.count({ where: status })
          : Promise.resolve(0),
        includeJob
          ? this.prisma.jobIntelligenceRun.findMany({
              where: status,
              select: {
                id: true,
                publicId: true,
                jobVersion: { select: { publicId: true } },
                status: true,
                detectedLanguage: true,
                errorCode: true,
                errorMessage: true,
                startedAt: true,
                completedAt: true,
                createdAt: true,
                pipelineVersion: {
                  select: { code: true, semanticVersion: true },
                },
              },
              orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
              take: takePerType,
            })
          : Promise.resolve([]),
        includeJob
          ? this.prisma.jobIntelligenceRun.count({ where: status })
          : Promise.resolve(0),
        includeMatch
          ? this.prisma.applicationMatchRun.findMany({
              where: status,
              select: {
                id: true,
                publicId: true,
                application: { select: { publicId: true } },
                status: true,
                errorCode: true,
                errorMessage: true,
                startedAt: true,
                completedAt: true,
                createdAt: true,
                pipelineVersion: {
                  select: { code: true, semanticVersion: true },
                },
              },
              orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
              take: takePerType,
            })
          : Promise.resolve([]),
        includeMatch
          ? this.prisma.applicationMatchRun.count({ where: status })
          : Promise.resolve(0),
      ]);

    const items = [
      ...resumeRuns.map((run) => ({
        type: 'RESUME_PARSE' as const,
        id: run.publicId,
        targetId: run.resumeVersion.publicId,
        status: run.status,
        detectedLanguage: run.detectedLanguage,
        errorCode: run.errorCode,
        errorMessage: run.errorMessage,
        startedAt: run.startedAt,
        completedAt: run.completedAt,
        createdAt: run.createdAt,
        pipelineVersion: run.pipelineVersion,
        sortId: run.id,
      })),
      ...jobRuns.map((run) => ({
        type: 'JOB_INTELLIGENCE' as const,
        id: run.publicId,
        targetId: run.jobVersion.publicId,
        status: run.status,
        detectedLanguage: run.detectedLanguage,
        errorCode: run.errorCode,
        errorMessage: run.errorMessage,
        startedAt: run.startedAt,
        completedAt: run.completedAt,
        createdAt: run.createdAt,
        pipelineVersion: run.pipelineVersion,
        sortId: run.id,
      })),
      ...matchRuns.map((run) => ({
        type: 'APPLICATION_MATCH' as const,
        id: run.publicId,
        targetId: run.application.publicId,
        detectedLanguage: null,
        status: run.status,
        errorCode: run.errorCode,
        errorMessage: run.errorMessage,
        startedAt: run.startedAt,
        completedAt: run.completedAt,
        createdAt: run.createdAt,
        pipelineVersion: run.pipelineVersion,
        sortId: run.id,
      })),
    ]
      .sort(
        (a, b) =>
          b.createdAt.getTime() - a.createdAt.getTime() ||
          (b.sortId > a.sortId ? 1 : b.sortId < a.sortId ? -1 : 0),
      )
      .slice((query.page - 1) * query.limit, query.page * query.limit);
    return { items, total: resumeTotal + jobTotal + matchTotal };
  }

  async getNotificationOperations(query: {
    kind?: 'PROCESSING' | 'DELIVERY';
    status?: string;
    companyId?: string;
    from?: Date;
    to?: Date;
    page: number;
    limit: number;
  }) {
    const status = query.status ?? 'FAILED';
    const dateFilter = {
      ...(query.from ? { gte: query.from } : {}),
      ...(query.to ? { lt: query.to } : {}),
    };
    const hasDate = query.from || query.to;

    const queryProcessing = !query.kind || query.kind === 'PROCESSING';
    const queryDelivery = !query.kind || query.kind === 'DELIVERY';

    const [
      failedResumeParses,
      failedJobRuns,
      failedMatchRuns,
      failedRecommendations,
      failedDeliveries,
      pendingDeliveries,
      oldestPendingDelivery,
    ] = await Promise.all([
      this.prisma.resumeParseRun.count({ where: { status: 'FAILED' } }),
      this.prisma.jobIntelligenceRun.count({ where: { status: 'FAILED' } }),
      this.prisma.applicationMatchRun.count({ where: { status: 'FAILED' } }),
      this.prisma.candidateJobRecommendationRun.count({
        where: { status: 'FAILED' },
      }),
      this.prisma.notificationDelivery.count({ where: { status: 'FAILED' } }),
      this.prisma.notificationDelivery.count({ where: { status: 'PENDING' } }),
      this.prisma.notificationDelivery.findFirst({
        where: { status: 'PENDING' },
        orderBy: { availableAt: 'asc' },
        select: { availableAt: true },
      }),
    ]);

    const summary = {
      failedProcessing:
        failedResumeParses +
        failedJobRuns +
        failedMatchRuns +
        failedRecommendations,
      failedDelivery: failedDeliveries,
      pendingDelivery: pendingDeliveries,
      oldestPendingAt: oldestPendingDelivery?.availableAt.toISOString() ?? null,
    };

    const items: Array<{
      id: string;
      kind: 'PROCESSING' | 'DELIVERY';
      sourceType: string;
      sourceId: string;
      company: { id: string; name: string } | null;
      code: string | null;
      status: string;
      attempts: number;
      createdAt: Date;
      completedAt: Date | null;
      providerAcceptedAt: Date | null;
      providerMessageId: string | null;
      sortId: bigint;
    }> = [];

    let totalCount = 0;

    if (queryProcessing) {
      if (!query.companyId) {
        const resumeWhere = {
          status,
          ...(hasDate ? { createdAt: dateFilter } : {}),
        };
        const [resumes, rTotal] = await Promise.all([
          this.prisma.resumeParseRun.findMany({
            where: resumeWhere,
            select: {
              id: true,
              publicId: true,
              errorCode: true,
              status: true,
              createdAt: true,
              completedAt: true,
            },
            orderBy: { createdAt: 'desc' },
            take: 200,
          }),
          this.prisma.resumeParseRun.count({ where: resumeWhere }),
        ]);
        totalCount += rTotal;
        for (const r of resumes) {
          items.push({
            id: `run:${r.publicId}`,
            kind: 'PROCESSING',
            sourceType: 'RESUME_PARSE',
            sourceId: r.publicId,
            company: null,
            code: r.errorCode,
            status: r.status,
            attempts: 1,
            createdAt: r.createdAt,
            completedAt: r.completedAt,
            providerAcceptedAt: null,
            providerMessageId: null,
            sortId: r.id,
          });
        }

        const recWhere = {
          status,
          ...(hasDate ? { createdAt: dateFilter } : {}),
        };
        const [recs, recTotal] = await Promise.all([
          this.prisma.candidateJobRecommendationRun.findMany({
            where: recWhere,
            select: {
              id: true,
              publicId: true,
              errorCode: true,
              status: true,
              createdAt: true,
              completedAt: true,
            },
            orderBy: { createdAt: 'desc' },
            take: 200,
          }),
          this.prisma.candidateJobRecommendationRun.count({ where: recWhere }),
        ]);
        totalCount += recTotal;
        for (const r of recs) {
          items.push({
            id: `run:${r.publicId}`,
            kind: 'PROCESSING',
            sourceType: 'RECOMMENDATION',
            sourceId: r.publicId,
            company: null,
            code: r.errorCode,
            status: r.status,
            attempts: 1,
            createdAt: r.createdAt,
            completedAt: r.completedAt,
            providerAcceptedAt: null,
            providerMessageId: null,
            sortId: r.id,
          });
        }
      }

      const jobWhere = {
        status,
        ...(hasDate ? { createdAt: dateFilter } : {}),
        ...(query.companyId
          ? { jobVersion: { job: { company: { publicId: query.companyId } } } }
          : {}),
      };
      const [jobs, jTotal] = await Promise.all([
        this.prisma.jobIntelligenceRun.findMany({
          where: jobWhere,
          select: {
            id: true,
            publicId: true,
            errorCode: true,
            status: true,
            createdAt: true,
            completedAt: true,
            jobVersion: {
              select: {
                job: {
                  select: {
                    company: { select: { publicId: true, name: true } },
                  },
                },
              },
            },
          },
          orderBy: { createdAt: 'desc' },
          take: 200,
        }),
        this.prisma.jobIntelligenceRun.count({ where: jobWhere }),
      ]);
      totalCount += jTotal;
      for (const j of jobs) {
        items.push({
          id: `run:${j.publicId}`,
          kind: 'PROCESSING',
          sourceType: 'JOB_INTELLIGENCE',
          sourceId: j.publicId,
          company: {
            id: j.jobVersion.job.company.publicId,
            name: j.jobVersion.job.company.name,
          },
          code: j.errorCode,
          status: j.status,
          attempts: 1,
          createdAt: j.createdAt,
          completedAt: j.completedAt,
          providerAcceptedAt: null,
          providerMessageId: null,
          sortId: j.id,
        });
      }

      const matchWhere = {
        status,
        ...(hasDate ? { createdAt: dateFilter } : {}),
        ...(query.companyId
          ? { application: { job: { company: { publicId: query.companyId } } } }
          : {}),
      };
      const [matches, mTotal] = await Promise.all([
        this.prisma.applicationMatchRun.findMany({
          where: matchWhere,
          select: {
            id: true,
            publicId: true,
            errorCode: true,
            status: true,
            createdAt: true,
            completedAt: true,
            application: {
              select: {
                job: {
                  select: {
                    company: { select: { publicId: true, name: true } },
                  },
                },
              },
            },
          },
          orderBy: { createdAt: 'desc' },
          take: 200,
        }),
        this.prisma.applicationMatchRun.count({ where: matchWhere }),
      ]);
      totalCount += mTotal;
      for (const m of matches) {
        items.push({
          id: `run:${m.publicId}`,
          kind: 'PROCESSING',
          sourceType: 'APPLICATION_MATCH',
          sourceId: m.publicId,
          company: {
            id: m.application.job.company.publicId,
            name: m.application.job.company.name,
          },
          code: m.errorCode,
          status: m.status,
          attempts: 1,
          createdAt: m.createdAt,
          completedAt: m.completedAt,
          providerAcceptedAt: null,
          providerMessageId: null,
          sortId: m.id,
        });
      }
    }

    if (queryDelivery) {
      const deliveryWhere = {
        status,
        ...(hasDate ? { createdAt: dateFilter } : {}),
      };
      const [deliveries, dTotal] = await Promise.all([
        this.prisma.notificationDelivery.findMany({
          where: deliveryWhere,
          select: {
            id: true,
            publicId: true,
            channel: true,
            status: true,
            attempts: true,
            lastErrorCode: true,
            createdAt: true,
            updatedAt: true,
            providerAcceptedAt: true,
            providerMessageId: true,
          },
          orderBy: { createdAt: 'desc' },
          take: 200,
        }),
        this.prisma.notificationDelivery.count({ where: deliveryWhere }),
      ]);
      totalCount += dTotal;
      for (const d of deliveries) {
        items.push({
          id: `delivery:${d.publicId}`,
          kind: 'DELIVERY',
          sourceType: d.channel,
          sourceId: d.publicId,
          company: null,
          code: d.lastErrorCode,
          status: d.status,
          attempts: d.attempts,
          createdAt: d.createdAt,
          completedAt:
            d.status === 'SUCCEEDED' || d.status === 'FAILED'
              ? d.updatedAt
              : null,
          providerAcceptedAt: d.providerAcceptedAt,
          providerMessageId: d.providerMessageId,
          sortId: d.id,
        });
      }
    }

    const sorted = items
      .sort(
        (a, b) =>
          b.createdAt.getTime() - a.createdAt.getTime() ||
          (b.sortId > a.sortId ? 1 : b.sortId < a.sortId ? -1 : 0),
      )
      .slice((query.page - 1) * query.limit, query.page * query.limit)
      .map(({ sortId: _sortId, ...item }) => item);

    return { items: sorted, total: totalCount, summary };
  }
}
