import { Injectable, NotFoundException } from '@nestjs/common';
import { ApplicationsService } from '../applications/applications.service';
import type { CompanyActor } from '../companies/company-access.service';
import { ApplicationMatchRunsRepository } from './repositories/application-match-runs.repository';

@Injectable()
export class MatchingService {
  constructor(
    private readonly applicationsService: ApplicationsService,
    private readonly applicationMatchRunsRepository: ApplicationMatchRunsRepository,
  ) {}

  async getCurrentForRecruiter(
    companyId: string,
    applicationId: string,
    actor: CompanyActor,
  ) {
    const application = await this.requireRecruiterApplicationAccess(
      companyId,
      applicationId,
      actor,
    );
    return this.applicationMatchRunsRepository.findCurrentByApplicationId(
      application.id,
    );
  }

  async getCurrentForCandidate(applicationId: string, userId: bigint) {
    const application = (
      await this.applicationsService.getMine(applicationId, userId)
    ).application;
    return this.applicationMatchRunsRepository.findCurrentByApplicationId(
      application.id,
    );
  }

  async getRunForRecruiter(
    companyId: string,
    applicationId: string,
    matchRunId: string,
    actor: CompanyActor,
  ) {
    const application = await this.requireRecruiterApplicationAccess(
      companyId,
      applicationId,
      actor,
    );
    const run =
      await this.applicationMatchRunsRepository.findByPublicIdForApplication(
        matchRunId,
        application.id,
      );
    if (!run) throw new NotFoundException('Application match run not found');
    return run;
  }

  async requireRecruiterApplicationAccess(
    companyId: string,
    applicationId: string,
    actor: CompanyActor,
  ) {
    return (
      await this.applicationsService.getForRecruiter(
        companyId,
        applicationId,
        actor,
      )
    ).application;
  }

  /** Mutation entry point: manage-capable membership only (REVIEWER excluded). */
  requireRecruiterApplicationManage(
    companyId: string,
    applicationId: string,
    actor: CompanyActor,
  ) {
    return this.applicationsService.getForRecruiterManage(
      companyId,
      applicationId,
      actor,
    );
  }
}
