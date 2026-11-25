import {
  ConflictException,
  forwardRef,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { ResumeAnalysisState } from '@hiresense/types';
import { DomainRealtimePublisher } from '../../infrastructure/realtime/domain-realtime.publisher';
import { AuditService } from '../audit/audit.service';
import {
  CompanyAccessService,
  type CompanyActor,
} from '../companies/company-access.service';
import { ApplicationMatchingService } from '../matching/application-matching.service';
import { ResumeParsingService } from '../resume-parsing/resume-parsing.service';
import {
  APPLICATION_MANAGE_MEMBERSHIP_ROLES,
  APPLICATION_VIEW_MEMBERSHIP_ROLES,
} from './policies/application-access.policy';
import { ApplicationsRepository } from './repositories/applications.repository';

/**
 * Recruiter view of the CV analysis of an application. It reads and drives the
 * same parse run state the candidate sees, scoped to the resume version the
 * application was submitted with.
 */
@Injectable()
export class RecruiterResumeAnalysisService {
  constructor(
    private readonly companyAccessService: CompanyAccessService,
    private readonly applicationsRepository: ApplicationsRepository,
    private readonly resumeParsingService: ResumeParsingService,
    private readonly auditService: AuditService,
    @Inject(forwardRef(() => ApplicationMatchingService))
    private readonly applicationMatchingService: ApplicationMatchingService,
    private readonly realtime: DomainRealtimePublisher,
  ) {}

  async getState(
    companyId: string,
    applicationId: string,
    actor: CompanyActor,
  ): Promise<ResumeAnalysisState> {
    const access = await this.companyAccessService.requireCompanyAccess(
      actor,
      companyId,
      APPLICATION_VIEW_MEMBERSHIP_ROLES,
    );
    const target = await this.applicationsRepository.findRecruiterResumeTarget(
      applicationId,
      access.company.id,
    );
    if (!target) throw new NotFoundException('Application not found');
    return this.resumeParsingService.getAnalysisState(
      target.resumeVersionId,
      target.resumeParseRunId,
    );
  }

  async request(
    companyId: string,
    applicationId: string,
    actor: CompanyActor,
  ): Promise<ResumeAnalysisState> {
    const access = await this.companyAccessService.requireCompanyAccess(
      actor,
      companyId,
      APPLICATION_MANAGE_MEMBERSHIP_ROLES,
    );
    const target = await this.applicationsRepository.findRecruiterResumeTarget(
      applicationId,
      access.company.id,
    );
    if (!target) throw new NotFoundException('Application not found');

    const before = await this.resumeParsingService.getAnalysisState(
      target.resumeVersionId,
      target.resumeParseRunId,
    );
    // Nothing to redo: an analysis is already running or already produced a profile.
    if (!before.canRetry) return before;

    const state =
      await this.resumeParsingService.requestAnalysisForResumeVersion(
        target.resumeVersionId,
        target.resumeParseRunId,
      );
    await this.auditService.record({
      actorUserId: actor.id,
      action: 'RESUME_ANALYSIS_REQUESTED',
      entityType: 'APPLICATION',
      entityId: target.publicId,
      metadata: { previousStatus: before.status },
    });
    return state;
  }

  /**
   * Explicit action that moves the application's profile and score snapshot to
   * the latest completed analysis of its CV (a snapshot is otherwise never
   * replaced once it succeeded with a profile) and re-runs matching on it.
   */
  async adoptLatest(
    companyId: string,
    applicationId: string,
    actor: CompanyActor,
  ): Promise<ResumeAnalysisState> {
    const access = await this.companyAccessService.requireCompanyAccess(
      actor,
      companyId,
      APPLICATION_MANAGE_MEMBERSHIP_ROLES,
    );
    const target = await this.applicationsRepository.findRecruiterResumeTarget(
      applicationId,
      access.company.id,
    );
    if (!target) throw new NotFoundException('Application not found');

    const before = await this.resumeParsingService.getAnalysisState(
      target.resumeVersionId,
      target.resumeParseRunId,
    );
    if (!before.newerAnalysisAvailable) throw noNewerAnalysis();

    const run = await this.applicationMatchingService.adoptLatestParseRun({
      id: target.id,
      jobVersionId: target.jobVersionId,
      resumeVersionId: target.resumeVersionId,
    });
    // Lost a race with another adoption: nothing newer is left to adopt.
    if (!run) throw noNewerAnalysis();

    await this.auditService.record({
      actorUserId: actor.id,
      action: 'RESUME_ANALYSIS_ADOPTED',
      entityType: 'APPLICATION',
      entityId: target.publicId,
      metadata: { matchRunId: run.publicId },
    });
    // Matching already hinted resume-analysis and matching when the pin moved;
    // the application's activity timeline changes with the new snapshot.
    await this.realtime.applicationChanged(target.publicId, 'activity');
    return this.resumeParsingService.getAnalysisState(
      target.resumeVersionId,
      run.resumeParseRunId,
    );
  }
}

function noNewerAnalysis() {
  return new ConflictException(
    'No newer analysis is available for this application',
  );
}
