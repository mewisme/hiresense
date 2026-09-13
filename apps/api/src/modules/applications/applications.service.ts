import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client';
import { isPrismaUniqueConstraintError } from '../../common/utils/prisma-error.util';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { FileStorageService } from '../files/file-storage.service';
import { MATCHING_HYBRID_PIPELINE_CODE } from '../matching/constants/matching.constants';
import { ApplyJobDto } from './dto/apply-job.dto';
import { ChangeApplicationStageDto } from './dto/change-application-stage.dto';
import { RecruiterApplicationsQueryDto } from './dto/recruiter-applications-query.dto';
import { ApplicationCandidatesRepository } from './repositories/application-candidates.repository';
import { ApplicationCompanyMembershipsRepository } from './repositories/application-company-memberships.repository';
import { ApplicationJobsRepository } from './repositories/application-jobs.repository';
import { ApplicationStageHistoryRepository } from './repositories/application-stage-history.repository';
import { ApplicationsRepository } from './repositories/applications.repository';
import { RecruitmentStagesRepository } from './repositories/recruitment-stages.repository';
import { isSystemRecruitmentStageCode } from './types/recruitment-stage.type';
import { canRecruiterTransitionApplicationStage } from './utils/application-stage-transition.util';

const APPLICATION_VIEW_MEMBERSHIP_ROLES = new Set([
  'OWNER',
  'ADMIN',
  'RECRUITER',
  'REVIEWER',
]);
const APPLICATION_MANAGE_MEMBERSHIP_ROLES = new Set([
  'OWNER',
  'ADMIN',
  'RECRUITER',
]);

@Injectable()
export class ApplicationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly fileStorageService: FileStorageService,
    private readonly applicationCompanyMembershipsRepository: ApplicationCompanyMembershipsRepository,
    private readonly applicationsRepository: ApplicationsRepository,
    private readonly recruitmentStagesRepository: RecruitmentStagesRepository,
    private readonly applicationStageHistoryRepository: ApplicationStageHistoryRepository,
    private readonly applicationCandidatesRepository: ApplicationCandidatesRepository,
    private readonly applicationJobsRepository: ApplicationJobsRepository,
  ) {}

  async apply(jobId: string, userId: bigint, dto: ApplyJobDto) {
    // Applying does not auto-run matching. Recruiter explicitly triggers the
    // current evidence-backed analysis workflow.
    try {
      return await this.prisma.$transaction(async (tx) => {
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

        const application = await this.applicationsRepository.create(
          {
            jobId: job.id,
            jobVersionId: job.currentPublishedVersionId,
            candidateProfileId: candidateProfile.id,
            resumeVersionId,
            currentStageId: appliedStage.id,
            source: 'DIRECT',
            coverLetter: dto.coverLetter ?? null,
          },
          tx,
        );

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

        return { application, currentStage: appliedStage };
      });
    } catch (error) {
      if (isPrismaUniqueConstraintError(error)) {
        throw new ConflictException('You have already applied to this job');
      }

      throw error;
    }
  }

  async listMine(userId: bigint) {
    const candidateProfile =
      await this.applicationCandidatesRepository.findProfileByUserId(userId);
    if (!candidateProfile)
      throw new NotFoundException('Candidate profile not found');

    return this.applicationsRepository.findByCandidateProfileId(
      candidateProfile.id,
    );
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

  async withdraw(applicationId: string, userId: bigint) {
    return this.prisma.$transaction(async (tx) => {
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

      await this.applicationStageHistoryRepository.create(
        {
          applicationId: application.id,
          fromStageId: application.currentStageId,
          toStageId: withdrawnStage.id,
          changedByUserId: userId,
          note: null,
        },
        tx,
      );

      return { application: updated, currentStage: withdrawnStage };
    });
  }

  async listForRecruiter(
    companyId: string,
    jobId: string,
    userId: bigint,
    query: RecruiterApplicationsQueryDto,
  ) {
    const membership = await this.requireCompanyViewMembership(
      companyId,
      userId,
    );

    const job = await this.applicationJobsRepository.findCompanyJobByPublicId(
      jobId,
      membership.company.id,
    );
    if (!job) throw new NotFoundException('Job not found');
    const sortBy = query.sortBy ?? 'APPLIED_AT';
    const sortDirection = query.sortDirection ?? 'desc';

    if (
      query.jobVersionId &&
      !job.versions.some((version) => version.publicId === query.jobVersionId)
    )
      throw new BadRequestException('Job version does not belong to this job');
    if (sortBy === 'MATCH_SCORE' && !query.jobVersionId)
      throw new BadRequestException(
        'jobVersionId is required when ranking by match score',
      );

    const stage = query.stageId
      ? await this.recruitmentStagesRepository.findActiveSystemByPublicId(
          query.stageId,
        )
      : null;
    if (query.stageId) {
      if (!stage)
        throw new BadRequestException(
          'Recruitment stage is invalid or inactive',
        );
    }

    const selectedVersion = query.jobVersionId
      ? (job.versions.find(
          (version) => version.publicId === query.jobVersionId,
        ) ?? null)
      : null;

    const page = query.page;
    const limit = query.limit;
    const repositoryQuery = {
      stageId: stage?.id,
      jobVersionId: selectedVersion?.id,
      sortBy,
      sortDirection,
      rankingPipelineCode: MATCHING_HYBRID_PIPELINE_CODE,
      skip: (page - 1) * limit,
      take: limit,
    };

    const [items, total] = await Promise.all([
      this.applicationsRepository.findRecruiterApplications(
        job.id,
        membership.company.id,
        repositoryQuery,
      ),
      this.applicationsRepository.countRecruiterApplications(
        job.id,
        membership.company.id,
        repositoryQuery,
      ),
    ]);

    return {
      items,
      jobVersions: job.versions,
      ranking: {
        enabled: sortBy === 'MATCH_SCORE',
        jobVersionId: query.jobVersionId ?? null,
        pipelineCode: MATCHING_HYBRID_PIPELINE_CODE,
        sortDirection,
      },
      pagination: {
        page,
        limit,
        total,
        totalPages: total === 0 ? 0 : Math.ceil(total / limit),
      },
    };
  }

  async changeStage(
    companyId: string,
    applicationId: string,
    userId: bigint,
    dto: ChangeApplicationStageDto,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const membership = await this.requireCompanyManageMembership(
        companyId,
        userId,
        tx,
      );

      const locked =
        await this.applicationsRepository.lockRecruiterOwnedByPublicId(
          applicationId,
          membership.company.id,
          tx,
        );
      if (!locked) throw new NotFoundException('Application not found');

      const application =
        await this.applicationsRepository.findRecruiterOwnedByPublicIdWithStage(
          applicationId,
          membership.company.id,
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

      const updated = await this.applicationsRepository.updateCurrentStage(
        application.id,
        targetStage.id,
        tx,
      );

      await this.applicationStageHistoryRepository.create(
        {
          applicationId: application.id,
          fromStageId: application.currentStageId,
          toStageId: targetStage.id,
          changedByUserId: userId,
          note: dto.note ?? null,
        },
        tx,
      );

      return { application: updated, currentStage: targetStage };
    });
  }

  async listStagesForRecruiter(companyId: string, userId: bigint) {
    await this.requireCompanyViewMembership(companyId, userId);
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
    userId: bigint,
  ) {
    const membership = await this.requireCompanyViewMembership(
      companyId,
      userId,
    );

    const application =
      await this.applicationsRepository.findRecruiterOwnedByPublicIdWithDetail(
        applicationId,
        membership.company.id,
      );
    if (!application) throw new NotFoundException('Application not found');

    const history =
      await this.applicationStageHistoryRepository.findByApplicationId(
        application.id,
      );

    return { application, history };
  }

  async openRecruiterResume(
    companyId: string,
    applicationId: string,
    userId: bigint,
  ) {
    const membership = await this.requireCompanyViewMembership(
      companyId,
      userId,
    );

    const target = await this.applicationsRepository.findRecruiterResumeTarget(
      applicationId,
      membership.company.id,
    );
    if (!target) throw new NotFoundException('Application not found');

    const stored = await this.fileStorageService.open(
      target.resumeVersion.fileObjectId,
    );

    return {
      applicationId: target.publicId,
      resumeVersion: target.resumeVersion,
      ...stored,
    };
  }

  private async requireCompanyViewMembership(
    companyId: string,
    userId: bigint,
  ) {
    const membership =
      await this.applicationCompanyMembershipsRepository.findByCompanyPublicIdAndUser(
        companyId,
        userId,
      );

    if (
      !membership ||
      membership.status !== 'ACTIVE' ||
      !APPLICATION_VIEW_MEMBERSHIP_ROLES.has(membership.role)
    ) {
      throw new ForbiddenException(
        'You do not have access to company applications',
      );
    }

    return membership;
  }

  private async requireCompanyManageMembership(
    companyId: string,
    userId: bigint,
    tx?: Prisma.TransactionClient,
  ) {
    const membership =
      await this.applicationCompanyMembershipsRepository.findByCompanyPublicIdAndUser(
        companyId,
        userId,
        tx,
      );

    if (
      !membership ||
      membership.status !== 'ACTIVE' ||
      !APPLICATION_MANAGE_MEMBERSHIP_ROLES.has(membership.role)
    ) {
      throw new ForbiddenException(
        'You do not have permission to manage company applications',
      );
    }

    return membership;
  }
}
