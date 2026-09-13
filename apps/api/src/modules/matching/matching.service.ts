import { Injectable, NotFoundException } from '@nestjs/common';
import { ApplicationsService } from '../applications/applications.service';
import { ApplicationMatchRunsRepository } from './repositories/application-match-runs.repository';
import { ApplicationBaselineMatchingService } from './services/application-baseline-matching.service';
import { ApplicationHybridMatchingService } from './services/application-hybrid-matching.service';
import { ApplicationSemanticSkillMatchingService } from './services/application-semantic-skill-matching.service';

@Injectable()
export class MatchingService {
  constructor(
    private readonly applicationsService: ApplicationsService,
    private readonly applicationMatchRunsRepository: ApplicationMatchRunsRepository,
    private readonly applicationBaselineMatchingService: ApplicationBaselineMatchingService,
    private readonly applicationHybridMatchingService: ApplicationHybridMatchingService,
    private readonly applicationSemanticSkillMatchingService: ApplicationSemanticSkillMatchingService,
  ) {}

  async runForRecruiter(
    companyId: string,
    applicationId: string,
    userId: bigint,
  ) {
    const application = await this.requireRecruiterApplicationAccess(
      companyId,
      applicationId,
      userId,
    );
    return this.applicationBaselineMatchingService.run(application.id);
  }

  async runSemanticForRecruiter(
    companyId: string,
    applicationId: string,
    userId: bigint,
  ) {
    const application = await this.requireRecruiterApplicationAccess(
      companyId,
      applicationId,
      userId,
    );
    return this.applicationSemanticSkillMatchingService.run(application.id);
  }

  async runHybridForRecruiter(
    companyId: string,
    applicationId: string,
    userId: bigint,
  ) {
    const application = await this.requireRecruiterApplicationAccess(
      companyId,
      applicationId,
      userId,
    );
    return this.applicationHybridMatchingService.run(application.id);
  }

  async getCurrentForRecruiter(
    companyId: string,
    applicationId: string,
    userId: bigint,
  ) {
    const application = await this.requireRecruiterApplicationAccess(
      companyId,
      applicationId,
      userId,
    );
    const run =
      await this.applicationMatchRunsRepository.findCurrentByApplicationId(
        application.id,
      );
    if (!run) throw new NotFoundException('Application match result not found');
    return run;
  }

  async getCurrentForCandidate(applicationId: string, userId: bigint) {
    const application = (
      await this.applicationsService.getMine(applicationId, userId)
    ).application;
    const run =
      await this.applicationMatchRunsRepository.findCurrentByApplicationId(
        application.id,
      );
    if (!run) throw new NotFoundException('Application match result not found');
    return run;
  }

  async getRunForRecruiter(
    companyId: string,
    applicationId: string,
    matchRunId: string,
    userId: bigint,
  ) {
    const application = await this.requireRecruiterApplicationAccess(
      companyId,
      applicationId,
      userId,
    );
    const run =
      await this.applicationMatchRunsRepository.findByPublicIdForApplication(
        matchRunId,
        application.id,
      );
    if (!run) throw new NotFoundException('Application match run not found');
    return run;
  }

  private async requireRecruiterApplicationAccess(
    companyId: string,
    applicationId: string,
    userId: bigint,
  ) {
    return (
      await this.applicationsService.getForRecruiter(
        companyId,
        applicationId,
        userId,
      )
    ).application;
  }
}
