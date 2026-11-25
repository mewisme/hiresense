import { Injectable } from '@nestjs/common';
import type { RealtimeTopic } from '@hiresense/types';
import { APPLICATION_VIEW_MEMBERSHIP_ROLES } from '../../../modules/applications/policies/application-access.policy';
import type { AuthenticatedUser } from '../../../modules/auth/types/authenticated-user.type';
import { hasRoleAccess } from '../../../modules/auth/utils/role.util';
import { CompanyAccessService } from '../../../modules/companies/company-access.service';
import { RealtimeRoutingRepository } from '../realtime-routing.repository';
import type { RealtimeAudience } from '../realtime.types';

const JOB_INTELLIGENCE_ROLES = ['OWNER', 'ADMIN', 'RECRUITER'] as const;

export type TopicActor = Pick<AuthenticatedUser, 'id' | 'publicId' | 'roles'>;

/**
 * Authorization for realtime topics. Mirrors the REST rules; role guards alone
 * never replace ownership/company-membership checks.
 */
@Injectable()
export class RealtimeTopicPolicy {
  constructor(
    private readonly routing: RealtimeRoutingRepository,
    private readonly companyAccess: CompanyAccessService,
  ) {}

  /** Throws only on infrastructure errors; denial is `false`. */
  async canSubscribe(
    actor: TopicActor,
    topic: RealtimeTopic,
  ): Promise<boolean> {
    if (topic === 'me') return true;
    if (topic === 'recruiter:applications')
      return hasRoleAccess(actor.roles, 'RECRUITER');
    if (topic.startsWith('admin:')) return actor.roles.includes('ADMIN');
    if (topic.startsWith('application:'))
      return this.canViewApplication(actor, topic.slice('application:'.length));
    if (topic.startsWith('job:'))
      return this.canManageJob(actor, topic.slice('job:'.length));
    return false;
  }

  /** Re-checked right before delivery for company-scoped aggregate topics. */
  async canReceive(
    actor: TopicActor,
    topic: RealtimeTopic,
    audience: RealtimeAudience,
  ): Promise<boolean> {
    if (topic === 'recruiter:applications') {
      if (audience.kind !== 'application') return false;
      if (!hasRoleAccess(actor.roles, 'RECRUITER')) return false;
      return this.hasCompanyAccess(
        actor,
        audience.companyId,
        APPLICATION_VIEW_MEMBERSHIP_ROLES,
      );
    }
    return this.canSubscribe(actor, topic);
  }

  private async canViewApplication(
    actor: TopicActor,
    applicationId: string,
  ): Promise<boolean> {
    const route = await this.routing.findApplicationRoute(applicationId);
    if (!route) return false;
    if (route.candidateUserId === actor.publicId) return true;
    if (!hasRoleAccess(actor.roles, 'RECRUITER')) return false;
    return this.hasCompanyAccess(
      actor,
      route.companyId,
      APPLICATION_VIEW_MEMBERSHIP_ROLES,
    );
  }

  private async canManageJob(
    actor: TopicActor,
    jobId: string,
  ): Promise<boolean> {
    if (!hasRoleAccess(actor.roles, 'RECRUITER')) return false;
    const route = await this.routing.findJobRoute(jobId);
    if (!route) return false;
    return this.hasCompanyAccess(
      actor,
      route.companyId,
      JOB_INTELLIGENCE_ROLES,
    );
  }

  private async hasCompanyAccess(
    actor: TopicActor,
    companyId: string,
    roles: readonly ('OWNER' | 'ADMIN' | 'RECRUITER' | 'REVIEWER')[],
  ): Promise<boolean> {
    try {
      await this.companyAccess.requireCompanyAccess(actor, companyId, roles);
      return true;
    } catch (error) {
      const status = (error as { getStatus?: () => number }).getStatus?.();
      if (status === 403 || status === 404) return false;
      throw error;
    }
  }
}
