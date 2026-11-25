import { Injectable } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';

export const ROUTING_PAGE_SIZE = 200;

export interface ApplicationRoute {
  applicationId: string;
  companyId: string;
  candidateUserId: string;
}

const applicationRouteSelect = {
  publicId: true,
  job: { select: { company: { select: { publicId: true } } } },
  candidateProfile: { select: { user: { select: { publicId: true } } } },
} as const;

type ApplicationRouteRow = {
  publicId: string;
  job: { company: { publicId: string } };
  candidateProfile: { user: { publicId: string } };
};

function toRoute(row: ApplicationRouteRow): ApplicationRoute {
  return {
    applicationId: row.publicId,
    companyId: row.job.company.publicId,
    candidateUserId: row.candidateProfile.user.publicId,
  };
}

/** Read-only lookups that turn a changed entity into public routing metadata. */
@Injectable()
export class RealtimeRoutingRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findApplicationRoute(
    applicationPublicId: string,
  ): Promise<ApplicationRoute | null> {
    const row = await this.prisma.application.findUnique({
      where: { publicId: applicationPublicId },
      select: applicationRouteSelect,
    });
    return row ? toRoute(row) : null;
  }

  async findResumeParseRunOwner(runPublicId: string): Promise<{
    resumeVersionId: bigint;
    resumePublicId: string;
    userPublicId: string;
  } | null> {
    const run = await this.prisma.resumeParseRun.findUnique({
      where: { publicId: runPublicId },
      select: {
        resumeVersionId: true,
        resumeVersion: {
          select: {
            resume: {
              select: {
                publicId: true,
                candidateProfile: {
                  select: { user: { select: { publicId: true } } },
                },
              },
            },
          },
        },
      },
    });
    if (!run) return null;
    return {
      resumeVersionId: run.resumeVersionId,
      resumePublicId: run.resumeVersion.resume.publicId,
      userPublicId: run.resumeVersion.resume.candidateProfile.user.publicId,
    };
  }

  /** Applications using a resume version, in id-ordered pages. */
  async findApplicationRoutesByResumeVersion(
    resumeVersionId: bigint,
    after?: bigint,
  ): Promise<{ routes: ApplicationRoute[]; next?: bigint }> {
    const rows = await this.prisma.application.findMany({
      where: {
        resumeVersionId,
        ...(after === undefined ? {} : { id: { gt: after } }),
      },
      orderBy: { id: 'asc' },
      take: ROUTING_PAGE_SIZE,
      select: { id: true, ...applicationRouteSelect },
    });
    const last = rows[rows.length - 1];
    return {
      routes: rows.map(toRoute),
      next: rows.length === ROUTING_PAGE_SIZE ? last?.id : undefined,
    };
  }

  async findJobIntelligenceRunRoute(
    runPublicId: string,
  ): Promise<{ jobId: string; companyId: string } | null> {
    const run = await this.prisma.jobIntelligenceRun.findUnique({
      where: { publicId: runPublicId },
      select: {
        jobVersion: {
          select: {
            job: {
              select: {
                publicId: true,
                company: { select: { publicId: true } },
              },
            },
          },
        },
      },
    });
    return run
      ? {
          jobId: run.jobVersion.job.publicId,
          companyId: run.jobVersion.job.company.publicId,
        }
      : null;
  }

  async findRecommendationRunUser(runPublicId: string): Promise<string | null> {
    const run = await this.prisma.candidateJobRecommendationRun.findUnique({
      where: { publicId: runPublicId },
      select: {
        candidateProfile: { select: { user: { select: { publicId: true } } } },
      },
    });
    return run?.candidateProfile.user.publicId ?? null;
  }

  /** Owner plus the applications currently pointing at the shared assessment. */
  async findCvJobAssessmentRoute(
    runPublicId: string,
  ): Promise<{ userId: string; applicationPublicIds: string[] } | null> {
    const run = await this.prisma.cvJobAssessmentRun.findUnique({
      where: { publicId: runPublicId },
      select: {
        candidateProfile: { select: { user: { select: { publicId: true } } } },
        applications: { select: { publicId: true } },
      },
    });
    return run
      ? {
          userId: run.candidateProfile.user.publicId,
          applicationPublicIds: run.applications.map((app) => app.publicId),
        }
      : null;
  }

  async findJobRoute(
    jobPublicId: string,
  ): Promise<{ jobId: string; companyId: string } | null> {
    const job = await this.prisma.job.findUnique({
      where: { publicId: jobPublicId },
      select: { publicId: true, company: { select: { publicId: true } } },
    });
    return job
      ? { jobId: job.publicId, companyId: job.company.publicId }
      : null;
  }

  /** Public IDs of active users who are members of a company. */
  async findActiveMemberUserIds(companyPublicId: string): Promise<string[]> {
    const rows = await this.prisma.companyMembership.findMany({
      where: { company: { publicId: companyPublicId }, status: 'ACTIVE' },
      select: { user: { select: { publicId: true } } },
    });
    return rows.map((row) => row.user.publicId);
  }

  async findUserPublicIdsOfNotifications(eventId: bigint): Promise<string[]> {
    const rows = await this.prisma.notification.findMany({
      where: { eventId },
      distinct: ['userId'],
      select: { user: { select: { publicId: true } } },
    });
    return rows.map((row) => row.user.publicId);
  }

  async findUserVerification(
    userPublicId: string,
  ): Promise<{ verified: boolean; active: boolean } | null> {
    const user = await this.prisma.user.findUnique({
      where: { publicId: userPublicId },
      select: { emailVerifiedAt: true, status: true },
    });
    if (!user) return null;
    return {
      verified: user.emailVerifiedAt !== null,
      active:
        user.status === 'ACTIVE' || user.status === 'PENDING_VERIFICATION',
    };
  }

  /** Public IDs of live (unrevoked, unexpired) sessions for a user. */
  async findLiveSessionPublicIds(userPublicId: string): Promise<string[]> {
    const rows = await this.prisma.authSession.findMany({
      where: {
        user: { publicId: userPublicId },
        revokedAt: null,
        expiresAt: { gt: new Date() },
      },
      select: { publicId: true },
    });
    return rows.map((row) => row.publicId);
  }
}
