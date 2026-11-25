import { Inject, Injectable, Logger } from '@nestjs/common';
import { REALTIME_PUBLISHER } from './realtime.tokens';
import {
  RealtimeRoutingRepository,
  type ApplicationRoute,
} from './realtime-routing.repository';
import type {
  AdminRealtimeStream,
  RealtimePublication,
  RealtimePublisher,
} from './realtime.types';

export type ApplicationRealtimeResource =
  'applications' | 'matching' | 'interviews' | 'activity' | 'resume-analysis';

export type UserRealtimeResource =
  'notifications' | 'account' | 'access' | 'applications';

/**
 * Post-commit publishing entrypoints. Callers invoke these AFTER the outermost
 * transaction resolves. Every method is best-effort and never throws.
 */
@Injectable()
export class DomainRealtimePublisher {
  private readonly logger = new Logger(DomainRealtimePublisher.name);

  constructor(
    @Inject(REALTIME_PUBLISHER) private readonly publisher: RealtimePublisher,
    private readonly routing: RealtimeRoutingRepository,
  ) {}

  private async safely(label: string, work: () => Promise<void>) {
    try {
      await work();
    } catch (error) {
      this.logger.warn({
        event: 'realtime_domain_publish_failed',
        label,
        reason: error instanceof Error ? error.name : 'unknown',
      });
    }
  }

  private publishApplication(
    route: ApplicationRoute,
    resource: ApplicationRealtimeResource,
  ) {
    return this.publisher.publish({
      resource,
      entityId: route.applicationId,
      audience: {
        kind: 'application',
        applicationId: route.applicationId,
        companyId: route.companyId,
        candidateUserId: route.candidateUserId,
      },
    });
  }

  resumeParseChanged(runPublicId: string): Promise<void> {
    return this.safely('resume-parse', async () => {
      const owner = await this.routing.findResumeParseRunOwner(runPublicId);
      if (owner) {
        await this.publisher.publish({
          resource: 'resume-analysis',
          entityId: owner.resumePublicId,
          audience: { kind: 'user', userId: owner.userPublicId },
        });
        let after: bigint | undefined;
        do {
          const page = await this.routing.findApplicationRoutesByResumeVersion(
            owner.resumeVersionId,
            after,
          );
          for (const route of page.routes)
            await this.publishApplication(route, 'resume-analysis');
          after = page.next;
        } while (after !== undefined);
      }
      await this.adminChanged('ai-runs');
    });
  }

  applicationChanged(
    applicationPublicId: string,
    resource: ApplicationRealtimeResource,
  ): Promise<void> {
    return this.safely('application', async () => {
      const route =
        await this.routing.findApplicationRoute(applicationPublicId);
      if (route) await this.publishApplication(route, resource);
      if (resource === 'matching') await this.adminChanged('ai-runs');
    });
  }

  jobIntelligenceChanged(runPublicId: string): Promise<void> {
    return this.safely('job-intelligence', async () => {
      const route = await this.routing.findJobIntelligenceRunRoute(runPublicId);
      if (route)
        await this.publisher.publish({
          resource: 'job-intelligence',
          entityId: route.jobId,
          audience: {
            kind: 'job',
            jobId: route.jobId,
            companyId: route.companyId,
          },
        });
      await this.adminChanged('ai-runs');
    });
  }

  recommendationChanged(runPublicId: string): Promise<void> {
    return this.safely('recommendation', async () => {
      const userId = await this.routing.findRecommendationRunUser(runPublicId);
      if (userId)
        await this.publisher.publish({
          resource: 'recommendations',
          entityId: runPublicId,
          audience: { kind: 'user', userId },
        });
      await this.adminChanged('ai-runs');
    });
  }

  /**
   * Preview runs only hint the owner; applications that already point at the
   * run also hint their candidate/company audience. Never keyed by run ID access.
   */
  cvJobAssessmentChanged(runPublicId: string): Promise<void> {
    return this.safely('cv-job-assessment', async () => {
      const route = await this.routing.findCvJobAssessmentRoute(runPublicId);
      if (route) {
        await this.publisher.publish({
          resource: 'applications',
          entityId: runPublicId,
          audience: { kind: 'user', userId: route.userId },
        });
        for (const publicId of route.applicationPublicIds) {
          const applicationRoute =
            await this.routing.findApplicationRoute(publicId);
          if (applicationRoute)
            await this.publishApplication(applicationRoute, 'matching');
        }
      }
      await this.adminChanged('ai-runs');
    });
  }

  userChanged(
    userPublicId: string,
    resource: UserRealtimeResource,
    entityId?: string,
  ): Promise<void> {
    return this.safely('user', () =>
      this.publisher.publish({
        resource,
        entityId,
        audience: { kind: 'user', userId: userPublicId },
      }),
    );
  }

  adminChanged(stream: AdminRealtimeStream): Promise<void> {
    return this.safely('admin', () =>
      this.publisher.publish({
        resource: stream,
        audience: { kind: 'admin', stream },
      }),
    );
  }

  /** Tells every active member that company-scoped access may have changed. */
  companyAccessChanged(companyPublicId: string): Promise<void> {
    return this.safely('company-access', async () => {
      const userIds =
        await this.routing.findActiveMemberUserIds(companyPublicId);
      for (const userId of userIds)
        await this.publisher.publish({
          resource: 'access',
          audience: { kind: 'user', userId },
        });
    });
  }

  /** Hints each distinct user who owns an in-app notification of the event. */
  notificationRecipientsChanged(eventId: bigint): Promise<void> {
    return this.safely('notification-recipients', async () => {
      const userIds =
        await this.routing.findUserPublicIdsOfNotifications(eventId);
      for (const userId of userIds)
        await this.publisher.publish({
          resource: 'notifications',
          audience: { kind: 'user', userId },
        });
    });
  }

  sessionRevoked(sessionPublicId: string): Promise<void> {
    return this.safely('session', () =>
      this.publisher.publish({
        resource: 'access',
        audience: { kind: 'session', sessionId: sessionPublicId },
      }),
    );
  }

  emailVerified(userPublicId: string): Promise<void> {
    return this.safely('email-verified', () =>
      this.publisher.publish({
        resource: 'account',
        audience: { kind: 'verification', userId: userPublicId },
      }),
    );
  }

  /** Escape hatch for already-routed publications (e.g. personal markViewed). */
  publish(input: RealtimePublication): Promise<void> {
    return this.safely('direct', () => this.publisher.publish(input));
  }
}
