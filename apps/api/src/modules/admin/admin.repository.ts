import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import type {
  AdminAiRunsQueryDto,
  AdminCompaniesQueryDto,
  AdminUsersQueryDto,
} from './admin.dto';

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
