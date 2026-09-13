import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import type {
  AdminApplicationsQueryDto,
  AdminAiRunsQueryDto,
  AdminCompaniesQueryDto,
  AdminJobsQueryDto,
  AdminRecruiterRequestsQueryDto,
  AdminUsersQueryDto,
} from './admin.dto';

type DbClient = PrismaService | Prisma.TransactionClient;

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
    ] = await Promise.all([
      this.prisma.user.groupBy({ by: ['status'], _count: { _all: true } }),
      this.prisma.company.groupBy({ by: ['status'], _count: { _all: true } }),
      this.prisma.job.groupBy({ by: ['status'], _count: { _all: true } }),
      this.prisma.application.count(),
      this.prisma.aiPipelineVersion.count({ where: { isActive: true } }),
      this.prisma.resumeParseRun.count({ where: { status: 'FAILED' } }),
      this.prisma.jobIntelligenceRun.count({ where: { status: 'FAILED' } }),
      this.prisma.applicationMatchRun.count({ where: { status: 'FAILED' } }),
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

  async listRecruiterRequests(query: AdminRecruiterRequestsQueryDto) {
    const where: Prisma.RoleRequestWhereInput = {
      roleCode: 'RECRUITER',
      ...(query.status ? { status: query.status } : {}),
    };
    const select = {
      id: true,
      publicId: true,
      status: true,
      requestData: true,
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

  findRoleRequestForReview(requestId: bigint, db: DbClient = this.prisma) {
    return db.roleRequest.findUnique({
      where: { id: requestId },
      select: {
        id: true,
        publicId: true,
        userId: true,
        roleCode: true,
        status: true,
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

  findUserOperationalById(userId: bigint, db: DbClient = this.prisma) {
    return db.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        publicId: true,
        email: true,
        status: true,
        userRoles: { select: { role: { select: { code: true } } } },
      },
    });
  }

  updateUserStatus(
    userId: bigint,
    status: 'ACTIVE' | 'DISABLED',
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
    return result.count;
  }

  async listCompanies(query: AdminCompaniesQueryDto) {
    const where = query.status ? { status: query.status } : undefined;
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
          _count: { select: { memberships: true, jobs: true } },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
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
        memberships: {
          select: {
            id: true,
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

  async listApplications(query: AdminApplicationsQueryDto) {
    const where: Prisma.ApplicationWhereInput = {
      ...(query.jobId ? { job: { publicId: query.jobId } } : {}),
      ...(query.stageId ? { currentStage: { publicId: query.stageId } } : {}),
      ...(query.companyId
        ? { job: { company: { publicId: query.companyId } } }
        : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.application.findMany({
        where,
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
        orderBy: [{ appliedAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      this.prisma.application.count({ where }),
    ]);
    return { items, total };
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
      .slice((query.page - 1) * query.limit, query.page * query.limit)
      .map(({ sortId: _sortId, ...item }) => item);
    return { items, total: resumeTotal + jobTotal + matchTotal };
  }
}
