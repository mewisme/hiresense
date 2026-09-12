import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import type {
  AdminApplicationsQueryDto,
  AdminAiRunsQueryDto,
  AdminCompaniesQueryDto,
  AdminJobsQueryDto,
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

  async lockUserById(userId: string, db: Prisma.TransactionClient) {
    const rows = await db.$queryRaw<Array<{ id: string }>>(
      Prisma.sql`SELECT id FROM users WHERE id = CAST(${userId} AS uuid) FOR UPDATE`,
    );
    return rows.length > 0;
  }

  findUserOperationalById(userId: string, db: DbClient = this.prisma) {
    return db.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        status: true,
        userRoles: { select: { role: { select: { code: true } } } },
      },
    });
  }

  updateUserStatus(
    userId: string,
    status: 'ACTIVE' | 'DISABLED',
    db: DbClient = this.prisma,
  ) {
    return db.user.update({ where: { id: userId }, data: { status } });
  }

  async revokeActiveUserSessions(
    userId: string,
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

  async lockCompanyById(companyId: string, db: Prisma.TransactionClient) {
    const rows = await db.$queryRaw<Array<{ id: string }>>(
      Prisma.sql`SELECT id FROM companies WHERE id = CAST(${companyId} AS uuid) FOR UPDATE`,
    );
    return rows.length > 0;
  }

  findCompanyOperationalById(companyId: string, db: DbClient = this.prisma) {
    return db.company.findUnique({
      where: { id: companyId },
      select: {
        id: true,
        name: true,
        slug: true,
        status: true,
        deletedAt: true,
      },
    });
  }

  updateCompanyStatus(
    companyId: string,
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
      where: { id: companyId },
      select: {
        id: true,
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
                id: true,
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
      ...(query.companyId ? { companyId: query.companyId } : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.job.findMany({
        where,
        select: {
          id: true,
          slug: true,
          status: true,
          firstPublishedAt: true,
          closedAt: true,
          createdAt: true,
          company: { select: { id: true, name: true, slug: true } },
          job_versions_jobs_current_published_version_id_idTojob_versions: {
            select: {
              id: true,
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
      ...(query.jobId ? { jobId: query.jobId } : {}),
      ...(query.stageId ? { currentStageId: query.stageId } : {}),
      ...(query.companyId ? { job: { companyId: query.companyId } } : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.application.findMany({
        where,
        select: {
          id: true,
          source: true,
          appliedAt: true,
          withdrawnAt: true,
          createdAt: true,
          candidateProfile: {
            select: {
              id: true,
              fullName: true,
              user: { select: { email: true } },
            },
          },
          currentStage: {
            select: { id: true, code: true, name: true, isTerminal: true },
          },
          job: {
            select: {
              id: true,
              slug: true,
              company: { select: { id: true, name: true } },
            },
          },
          jobVersion: { select: { id: true, versionNo: true, title: true } },
          currentMatchRun: {
            select: {
              id: true,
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
                resumeVersionId: true,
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
                jobVersionId: true,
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
                applicationId: true,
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
        targetId: run.resumeVersionId,
        ...run,
      })),
      ...jobRuns.map((run) => ({
        type: 'JOB_INTELLIGENCE' as const,
        targetId: run.jobVersionId,
        ...run,
      })),
      ...matchRuns.map((run) => ({
        type: 'APPLICATION_MATCH' as const,
        targetId: run.applicationId,
        detectedLanguage: null,
        ...run,
      })),
    ]
      .sort(
        (a, b) =>
          b.createdAt.getTime() - a.createdAt.getTime() ||
          b.id.localeCompare(a.id),
      )
      .slice((query.page - 1) * query.limit, query.page * query.limit);
    return { items, total: resumeTotal + jobTotal + matchTotal };
  }
}
