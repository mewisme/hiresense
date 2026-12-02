import {
  BadRequestException,
  ConflictException,
  forwardRef,
  Inject,
  Injectable,
  Logger,
  InternalServerErrorException,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import type { RecruiterResumeProfileView } from '@hiresense/types';
import { NotificationPublisher } from '../notifications/notification.publisher';
import { DomainRealtimePublisher } from '../../infrastructure/realtime/domain-realtime.publisher';
import { AuditService } from '../audit/audit.service';
import { ResumeParseProfilesRepository } from '../resume-profiles/repositories/resume-parse-profiles.repository';
import { ResumeProfileReaderService } from '../resume-profiles/resume-profile-reader.service';
import {
  recruiterNotices,
  toRecruiterProfileView,
} from '../resume-profiles/resume-profile-merge.util';
import { isPrismaUniqueConstraintError } from '../../common/utils/prisma-error.util';
import type { CompanyMembershipRole } from '../companies/types/company-membership.type';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import {
  CompanyAccessService,
  type CompanyActor,
} from '../companies/company-access.service';
import {
  APPLICATION_MANAGE_MEMBERSHIP_ROLES,
  APPLICATION_VIEW_MEMBERSHIP_ROLES,
} from './policies/application-access.policy';
import {
  ApplicationListQueryDto,
  CandidateApplicationsQueryDto,
  assertApplicationDateRange,
} from './dto/application-list-query.dto';
import { FileStorageService } from '../files/file-storage.service';
import { MATCHING_HYBRID_PIPELINE_CODE } from '../matching/constants/matching.constants';
import { ApplicationMatchingService } from '../matching/application-matching.service';
import { ApplyJobDto } from './dto/apply-job.dto';
import { ChangeApplicationStageDto } from './dto/change-application-stage.dto';
import { RecruiterApplicationsQueryDto } from './dto/recruiter-applications-query.dto';
import { ApplicationCandidatesRepository } from './repositories/application-candidates.repository';
import { ApplicationJobsRepository } from './repositories/application-jobs.repository';
import { ApplicationStageHistoryRepository } from './repositories/application-stage-history.repository';
import { ApplicationsRepository } from './repositories/applications.repository';
import type { Prisma } from '../../generated/prisma/client';
import { InterviewsRepository } from '../interviews/interviews.repository';
import { RecruitmentStagesRepository } from './repositories/recruitment-stages.repository';
import { isSystemRecruitmentStageCode } from './types/recruitment-stage.type';
import { canRecruiterTransitionApplicationStage } from './utils/application-stage-transition.util';

const MIN_REJECTION_REASON_LENGTH = 10;

@Injectable()
export class ApplicationsService {
  private readonly logger = new Logger(ApplicationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly fileStorageService: FileStorageService,
    private readonly companyAccessService: CompanyAccessService,
    private readonly applicationsRepository: ApplicationsRepository,
    private readonly recruitmentStagesRepository: RecruitmentStagesRepository,
    private readonly applicationStageHistoryRepository: ApplicationStageHistoryRepository,
    private readonly applicationCandidatesRepository: ApplicationCandidatesRepository,
    private readonly applicationJobsRepository: ApplicationJobsRepository,
    private readonly auditService: AuditService,
    private readonly resumeParseProfilesRepository: ResumeParseProfilesRepository,
    private readonly resumeProfileReader: ResumeProfileReaderService,
    private readonly realtime: DomainRealtimePublisher,
    private readonly interviewsRepository: InterviewsRepository,
    @Optional()
    @Inject(forwardRef(() => ApplicationMatchingService))
    private readonly applicationMatchingService?: ApplicationMatchingService,
    @Optional()
    private readonly notificationPublisher?: NotificationPublisher,
  ) {}

  async apply(jobId: string, userId: bigint, dto: ApplyJobDto) {
    // Submitting an application automatically triggers matching execution
    // in the background worker so recruiters receive match insights.
    try {
      const applied = await this.prisma.$transaction(async (tx) => {
        const candidateProfile =
          await this.applicationCandidatesRepository.findProfileByUserId(
            userId,
            tx,
          );
        if (!candidateProfile)
          throw new NotFoundException('Candidate profile not found');

        const job =
          await this.applicationJobsRepository.lockPublishedByPublicId(
            jobId,
            tx,
          );
        if (!job)
          throw new NotFoundException('Job is not available for applications');

        const resumeVersionId =
          await this.applicationCandidatesRepository.lockOwnedResumeVersion(
            candidateProfile.id,
            dto.resumeVersionId,
            tx,
          );
        if (!resumeVersionId)
          throw new NotFoundException('Resume version not found');

        const existing =
          await this.applicationsRepository.findByJobAndCandidate(
            job.id,
            candidateProfile.id,
            tx,
          );
        if (existing)
          throw new ConflictException('You have already applied to this job');

        const appliedStage =
          await this.recruitmentStagesRepository.findActiveSystemByCode(
            'APPLIED',
            tx,
          );
        if (!appliedStage)
          throw new InternalServerErrorException(
            'System APPLIED recruitment stage is not configured',
          );

        const resumeParseRunId =
          await this.applicationCandidatesRepository.findLatestSucceededParseRunId(
            resumeVersionId,
            tx,
          );

        const application = await this.applicationsRepository.create(
          {
            jobId: job.id,
            jobVersionId: job.currentPublishedVersionId,
            candidateProfileId: candidateProfile.id,
            resumeVersionId,
            resumeParseRunId,
            currentStageId: appliedStage.id,
            source: 'DIRECT',
            coverLetter: dto.coverLetter ?? null,
          },
          tx,
        );

        // Reuse a preview/shared pair assessment of this exact pin if one
        // exists. Apply never waits for or starts an assessment.
        await this.applicationsRepository.attachLatestAssessmentRun(
          application,
          tx,
        );

        const stageHistory =
          await this.applicationStageHistoryRepository.create(
            {
              applicationId: application.id,
              fromStageId: null,
              toStageId: appliedStage.id,
              changedByUserId: userId,
              note: null,
            },
            tx,
          );

        await this.notificationPublisher?.recordEvent(
          {
            eventKey: `application-history/${stageHistory.publicId}/APPLICATION_SUBMITTED`,
            type: 'APPLICATION_SUBMITTED',
            actorUserId: userId,
            companyId: job.companyId,
            jobId: job.id,
            applicationId: application.id,
            payload: { stageCode: appliedStage.code },
          },
          tx,
        );
        return { application, currentStage: appliedStage };
      });

      await this.publishChange(applied.application.publicId);
      if (this.applicationMatchingService) {
        void this.applicationMatchingService
          .enqueue(
            {
              id: applied.application.id,
              jobVersionId: applied.application.jobVersionId,
              resumeVersionId: applied.application.resumeVersionId,
            },
            'hybrid',
          )
          .catch((error: unknown) => {
            this.logger.warn({
              event: 'application_match_enqueue_failed',
              applicationPublicId: applied.application.publicId,
              errorName: error instanceof Error ? error.name : 'UnknownError',
              message:
                'Automatic matching could not be enqueued; the queue reconciler will retry',
            });
          });
      }

      return applied;
    } catch (error) {
      if (isPrismaUniqueConstraintError(error)) {
        throw new ConflictException('You have already applied to this job');
      }

      throw error;
    }
  }

  async listMine(userId: bigint, query: CandidateApplicationsQueryDto) {
    assertApplicationDateRange(query);
    const candidateProfile =
      await this.applicationCandidatesRepository.findProfileByUserId(userId);
    if (!candidateProfile)
      throw new NotFoundException('Candidate profile not found');
    // Selections are resolved within ownership, never via global administrator access.
    for (const companyId of query.companyIds ?? []) {
      const found = await this.prisma.application.findFirst({
        where: {
          candidateProfileId: candidateProfile.id,
          candidateProfile: { userId },
          job: { company: { publicId: companyId } },
        },
        select: { id: true },
      });
      if (!found) throw new NotFoundException('Company not found');
    }
    for (const jobId of query.jobIds ?? []) {
      const found = await this.prisma.application.findFirst({
        where: {
          candidateProfileId: candidateProfile.id,
          candidateProfile: { userId },
          job: { publicId: jobId },
        },
        select: {
          job: { select: { company: { select: { publicId: true } } } },
        },
      });
      if (!found) throw new NotFoundException('Job not found');
      if (
        query.companyIds?.length &&
        !query.companyIds.includes(found.job.company.publicId)
      ) {
        throw new BadRequestException(
          'Selected jobs must belong to selected companies',
        );
      }
    }
    const repositoryQuery = {
      ...query,
      actor: { id: userId, roles: [] },
      candidateProfileId: candidateProfile.id,
      sortBy: 'APPLIED_AT' as const,
      sortDirection: query.sortDirection ?? 'desc',
      rankingPipelineCode: MATCHING_HYBRID_PIPELINE_CODE,
      now: new Date(),
      skip: ((query.page ?? 1) - 1) * (query.limit ?? 20),
      take: query.limit ?? 20,
    };
    const [items, total, summary] = await Promise.all([
      this.applicationsRepository.findRecruiterApplications(repositoryQuery),
      this.applicationsRepository.countRecruiterApplications(repositoryQuery),
      this.applicationsRepository.summarizeApplications(repositoryQuery),
    ]);
    return {
      items,
      summary: { ...summary, unseen: null },
      pagination: this.applicationPagination(query, total),
    };
  }

  async getMine(applicationId: string, userId: bigint) {
    const candidateProfile =
      await this.applicationCandidatesRepository.findProfileByUserId(userId);
    if (!candidateProfile)
      throw new NotFoundException('Candidate profile not found');

    const application =
      await this.applicationsRepository.findCandidateOwnedByPublicIdWithDetail(
        applicationId,
        candidateProfile.id,
      );
    if (!application) throw new NotFoundException('Application not found');

    const history =
      await this.applicationStageHistoryRepository.findCandidateVisibleByApplicationId(
        application.id,
      );

    return { application, history };
  }

  /** Post-commit hint for an application list/detail/activity change. */
  private async publishChange(applicationPublicId: string) {
    await this.realtime.applicationChanged(applicationPublicId, 'applications');
    await this.realtime.applicationChanged(applicationPublicId, 'activity');
  }

  /**
   * Closing an application (withdrawn or terminal stage) cancels its future
   * scheduled interviews inside the same transaction, after the application
   * lock the caller already holds, and records the usual cancellation
   * notification for each. Returns how many interviews were cancelled.
   */
  private async cancelFutureInterviews(
    applicationId: bigint,
    actorUserId: bigint,
    companyId: bigint,
    tx: Prisma.TransactionClient,
  ): Promise<number> {
    const cancelled =
      await this.interviewsRepository.cancelFutureScheduledForApplication(
        applicationId,
        actorUserId,
        new Date(),
        tx,
      );
    for (const interview of cancelled)
      await this.notificationPublisher?.recordEvent(
        {
          eventKey: `interview-event/${interview.eventPublicId}/CANCELLED`,
          type: 'INTERVIEW_CANCELLED',
          actorUserId,
          companyId,
          applicationId,
          interviewId: interview.interviewId,
          payload: { scheduleRevision: interview.scheduleRevision },
        },
        tx,
      );
    return cancelled.length;
  }

  async withdraw(applicationId: string, userId: bigint) {
    const withdrawn = await this.prisma.$transaction(async (tx) => {
      const candidateProfile =
        await this.applicationCandidatesRepository.findProfileByUserId(
          userId,
          tx,
        );
      if (!candidateProfile)
        throw new NotFoundException('Candidate profile not found');

      const locked =
        await this.applicationsRepository.lockCandidateOwnedByPublicId(
          applicationId,
          candidateProfile.id,
          tx,
        );
      if (!locked) throw new NotFoundException('Application not found');

      const application =
        await this.applicationsRepository.findCandidateOwnedByPublicIdWithStage(
          applicationId,
          candidateProfile.id,
          tx,
        );
      if (!application) throw new NotFoundException('Application not found');

      if (
        application.withdrawnAt ||
        application.currentStage.code === 'WITHDRAWN'
      ) {
        throw new ConflictException('Application has already been withdrawn');
      }

      if (application.currentStage.isTerminal) {
        throw new BadRequestException('Application can no longer be withdrawn');
      }

      const withdrawnStage =
        await this.recruitmentStagesRepository.findActiveSystemByCode(
          'WITHDRAWN',
          tx,
        );
      if (!withdrawnStage)
        throw new InternalServerErrorException(
          'System WITHDRAWN recruitment stage is not configured',
        );

      const withdrawnAt = new Date();
      const updated = await this.applicationsRepository.withdraw(
        application.id,
        withdrawnStage.id,
        withdrawnAt,
        tx,
      );

      const stageHistory = await this.applicationStageHistoryRepository.create(
        {
          applicationId: application.id,
          fromStageId: application.currentStageId,
          toStageId: withdrawnStage.id,
          changedByUserId: userId,
          note: null,
        },
        tx,
      );

      await this.notificationPublisher?.recordEvent(
        {
          eventKey: `application-history/${stageHistory.publicId}/APPLICATION_WITHDRAWN`,
          type: 'APPLICATION_WITHDRAWN',
          actorUserId: userId,
          companyId: application.job.companyId,
          jobId: application.jobId,
          applicationId: application.id,
          payload: { stageCode: withdrawnStage.code },
        },
        tx,
      );

      const cancelledInterviews = await this.cancelFutureInterviews(
        application.id,
        userId,
        application.job.companyId,
        tx,
      );

      return {
        result: { application: updated, currentStage: withdrawnStage },
        cancelledInterviews,
      };
    });
    await this.publishChange(applicationId);
    if (withdrawn.cancelledInterviews > 0)
      await this.realtime.applicationChanged(applicationId, 'interviews');
    return withdrawn.result;
  }

  async listForRecruiter(
    actor: CompanyActor,
    query: RecruiterApplicationsQueryDto,
  ) {
    assertApplicationDateRange(query);
    for (const companyId of query.companyIds ?? []) {
      await this.companyAccessService.requireCompanyAccess(
        actor,
        companyId,
        APPLICATION_VIEW_MEMBERSHIP_ROLES,
      );
    }
    const jobs = [];
    for (const jobId of query.jobIds ?? []) {
      const found = await this.prisma.job.findFirst({
        where: { publicId: jobId },
        select: { company: { select: { publicId: true } } },
      });
      if (!found) throw new NotFoundException('Job not found');
      const access = await this.companyAccessService.requireCompanyAccess(
        actor,
        found.company.publicId,
        APPLICATION_VIEW_MEMBERSHIP_ROLES,
      );
      if (
        query.companyIds?.length &&
        !query.companyIds.includes(found.company.publicId)
      ) {
        throw new BadRequestException(
          'Selected jobs must belong to selected companies',
        );
      }
      const job = await this.applicationJobsRepository.findCompanyJobByPublicId(
        jobId,
        access.company.id,
      );
      if (!job) throw new NotFoundException('Job not found');
      jobs.push(job);
    }
    const job = jobs.length === 1 ? jobs[0] : null;
    if (
      (query.minScore != null ||
        query.sortBy === 'MATCH_SCORE' ||
        query.jobVersionId) &&
      (!job || !query.jobVersionId)
    ) {
      throw new BadRequestException(
        'Exactly one job and an explicit jobVersionId are required for scoring',
      );
    }
    const selectedVersion = query.jobVersionId
      ? job?.versions.find((version) => version.publicId === query.jobVersionId)
      : null;
    if (query.jobVersionId && !selectedVersion)
      throw new BadRequestException('Job version does not belong to this job');
    const repositoryQuery = {
      ...query,
      actor,
      jobVersionId: selectedVersion?.id,
      sortBy: query.sortBy ?? 'APPLIED_AT',
      sortDirection: query.sortDirection ?? 'desc',
      rankingPipelineCode: MATCHING_HYBRID_PIPELINE_CODE,
      now: new Date(),
      skip: ((query.page ?? 1) - 1) * (query.limit ?? 20),
      take: query.limit ?? 20,
    };
    const [items, total, summary] = await Promise.all([
      this.applicationsRepository.findRecruiterApplications(repositoryQuery),
      this.applicationsRepository.countRecruiterApplications(repositoryQuery),
      this.applicationsRepository.summarizeApplications(repositoryQuery),
    ]);
    return {
      items,
      summary,
      jobVersions: job?.versions ?? [],
      ranking: {
        enabled: !!selectedVersion,
        jobVersionId: selectedVersion?.publicId ?? null,
        pipelineCode: MATCHING_HYBRID_PIPELINE_CODE,
        sortDirection: repositoryQuery.sortDirection,
      },
      pagination: this.applicationPagination(query, total),
    };
  }

  private applicationPagination(
    query: Pick<ApplicationListQueryDto, 'page' | 'limit'>,
    total: number,
  ) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    return {
      page,
      limit,
      total,
      totalPages: total ? Math.ceil(total / limit) : 0,
    };
  }

  async markViewed(
    companyId: string,
    applicationId: string,
    actor: CompanyActor & { publicId: string },
  ) {
    const access = await this.companyAccessService.requireCompanyAccess(
      actor,
      companyId,
      APPLICATION_VIEW_MEMBERSHIP_ROLES,
    );
    const application =
      await this.applicationsRepository.findRecruiterOwnedByPublicIdWithStage(
        applicationId,
        access.company.id,
      );
    if (!application) throw new NotFoundException('Application not found');
    const viewed = await this.applicationsRepository.markViewed(
      application.id,
      actor.id,
      new Date(),
    );
    // Seen state is personal: only this actor's other tabs/devices are hinted.
    await this.realtime.publish({
      resource: 'applications',
      entityId: applicationId,
      audience: { kind: 'user', userId: actor.publicId },
    });
    return viewed;
  }

  async changeStage(
    companyId: string,
    applicationId: string,
    actor: CompanyActor,
    dto: ChangeApplicationStageDto,
  ) {
    const changed = await this.prisma.$transaction(async (tx) => {
      const access = await this.companyAccessService.requireCompanyAccess(
        actor,
        companyId,
        APPLICATION_MANAGE_MEMBERSHIP_ROLES,
        tx,
      );

      const locked =
        await this.applicationsRepository.lockRecruiterOwnedByPublicId(
          applicationId,
          access.company.id,
          tx,
        );
      if (!locked) throw new NotFoundException('Application not found');

      const application =
        await this.applicationsRepository.findRecruiterOwnedByPublicIdWithStage(
          applicationId,
          access.company.id,
          tx,
        );
      if (!application) throw new NotFoundException('Application not found');

      if (!isSystemRecruitmentStageCode(application.currentStage.code)) {
        throw new BadRequestException('Unsupported current recruitment stage');
      }

      if (
        application.currentStage.isTerminal ||
        application.currentStage.code === 'WITHDRAWN'
      ) {
        throw new ConflictException(
          'Application is already in a terminal stage',
        );
      }

      const targetStage =
        await this.recruitmentStagesRepository.findActiveSystemByPublicId(
          dto.stageId,
          tx,
        );
      if (!targetStage)
        throw new BadRequestException(
          'Target recruitment stage is invalid or inactive',
        );

      if (!isSystemRecruitmentStageCode(targetStage.code)) {
        throw new BadRequestException('Unsupported target recruitment stage');
      }

      if (application.currentStageId === targetStage.id) {
        throw new ConflictException(
          'Application is already in the requested stage',
        );
      }

      if (targetStage.code === 'WITHDRAWN') {
        throw new BadRequestException(
          'WITHDRAWN stage can only be set by the candidate',
        );
      }

      if (
        !canRecruiterTransitionApplicationStage(
          application.currentStage.code,
          targetStage.code,
        )
      ) {
        throw new BadRequestException(
          `Invalid application stage transition: ${application.currentStage.code} -> ${targetStage.code}`,
        );
      }

      const rejectionReason =
        targetStage.code === 'REJECTED' ? (dto.note?.trim() ?? '') : null;
      if (
        rejectionReason !== null &&
        rejectionReason.length < MIN_REJECTION_REASON_LENGTH
      ) {
        throw new BadRequestException(
          `A rejection reason of at least ${MIN_REJECTION_REASON_LENGTH} characters is required`,
        );
      }

      const updated = await this.applicationsRepository.updateCurrentStage(
        application.id,
        targetStage.id,
        tx,
      );

      const stageHistory = await this.applicationStageHistoryRepository.create(
        {
          applicationId: application.id,
          fromStageId: application.currentStageId,
          toStageId: targetStage.id,
          changedByUserId: actor.id,
          note: dto.note ?? null,
        },
        tx,
      );

      await this.notificationPublisher?.recordEvent(
        {
          eventKey: `application-history/${stageHistory.publicId}/APPLICATION_STAGE_CHANGED`,
          type: 'APPLICATION_STAGE_CHANGED',
          actorUserId: actor.id,
          companyId: access.company.id,
          jobId: application.jobId,
          applicationId: application.id,
          payload: {
            stageCode: targetStage.code,
            ...(rejectionReason ? { rejectionReason } : {}),
          },
        },
        tx,
      );

      const cancelledInterviews = targetStage.isTerminal
        ? await this.cancelFutureInterviews(
            application.id,
            actor.id,
            access.company.id,
            tx,
          )
        : 0;

      return {
        result: { application: updated, currentStage: targetStage },
        cancelledInterviews,
      };
    });
    await this.publishChange(applicationId);
    if (changed.cancelledInterviews > 0)
      await this.realtime.applicationChanged(applicationId, 'interviews');
    return changed.result;
  }

  async listStagesForRecruiter(companyId: string, actor: CompanyActor) {
    await this.companyAccessService.requireCompanyAccess(
      actor,
      companyId,
      APPLICATION_VIEW_MEMBERSHIP_ROLES,
    );
    const stages = await this.recruitmentStagesRepository.findActiveSystem();
    return stages.map((stage) => ({
      id: stage.publicId,
      code: stage.code,
      name: stage.name,
      ordinal: stage.ordinal,
      isTerminal: stage.isTerminal,
      terminalOutcome: stage.terminalOutcome,
      companyId: null,
    }));
  }

  async getForRecruiter(
    companyId: string,
    applicationId: string,
    actor: CompanyActor,
  ) {
    const application = await this.findRecruiterApplication(
      companyId,
      applicationId,
      actor,
      APPLICATION_VIEW_MEMBERSHIP_ROLES,
    );

    const history =
      await this.applicationStageHistoryRepository.findByApplicationId(
        application.id,
      );

    return { application, history };
  }

  /** Tenant-scoped lookup for mutations: requires a manage-capable membership. */
  getForRecruiterManage(
    companyId: string,
    applicationId: string,
    actor: CompanyActor,
  ) {
    return this.findRecruiterApplication(
      companyId,
      applicationId,
      actor,
      APPLICATION_MANAGE_MEMBERSHIP_ROLES,
    );
  }

  private async findRecruiterApplication(
    companyId: string,
    applicationId: string,
    actor: CompanyActor,
    roles: readonly CompanyMembershipRole[],
  ) {
    const access = await this.companyAccessService.requireCompanyAccess(
      actor,
      companyId,
      roles,
    );

    const application =
      await this.applicationsRepository.findRecruiterOwnedByPublicIdWithDetail(
        applicationId,
        access.company.id,
      );
    if (!application) throw new NotFoundException('Application not found');
    return application;
  }

  async openRecruiterResume(
    companyId: string,
    applicationId: string,
    actor: CompanyActor,
  ) {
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

    await this.auditService.record({
      actorUserId: actor.id,
      action: 'CV_VIEWED',
      entityType: 'APPLICATION',
      entityId: target.publicId,
      metadata: { kind: 'PDF' },
    });

    const stored = await this.fileStorageService.open(
      target.resumeVersion.fileObjectId,
    );

    return {
      applicationId: target.publicId,
      resumeVersion: target.resumeVersion,
      ...stored,
    };
  }

  async getRecruiterResumeProfile(
    companyId: string,
    applicationId: string,
    actor: CompanyActor,
  ): Promise<RecruiterResumeProfileView> {
    const access = await this.companyAccessService.requireCompanyAccess(
      actor,
      companyId,
      APPLICATION_VIEW_MEMBERSHIP_ROLES,
    );

    const target = await this.applicationsRepository.findRecruiterProfileTarget(
      applicationId,
      access.company.id,
    );
    if (!target) throw new NotFoundException('Application not found');

    await this.auditService.record({
      actorUserId: actor.id,
      action: 'CV_VIEWED',
      entityType: 'APPLICATION',
      entityId: target.publicId,
      metadata: { kind: 'PROFILE' },
    });

    const pointer = target.resumeParseRunId
      ? await this.resumeParseProfilesRepository.findByParseRunId(
          target.resumeParseRunId,
        )
      : null;
    // Only the profile of the pinned analysis is shown: a later analysis of the
    // same CV is a different snapshot until the recruiter explicitly adopts it.
    if (!pointer) return { status: 'UNAVAILABLE' };

    try {
      // Corrections made after the candidate applied are never shown.
      const resolved = await this.resumeProfileReader.read(pointer, {
        correctionCreatedAtLte: target.appliedAt,
      });
      return {
        status: 'READY',
        profile: toRecruiterProfileView(resolved.profile),
        notices: recruiterNotices(resolved.profile),
      };
    } catch (error) {
      this.logger.error(
        `Resume profile for application ${target.publicId} could not be read: ${
          error instanceof Error ? error.message : 'unknown error'
        }`,
      );
      return { status: 'UNAVAILABLE' };
    }
  }
}
