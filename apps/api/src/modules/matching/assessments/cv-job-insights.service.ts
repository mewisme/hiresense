import type {
  CvJobInsightsView,
  RecruiterCvJobInsightsView,
} from '@hiresense/types';
import { Injectable, NotFoundException } from '@nestjs/common';
import { AiClientError } from '../../../infrastructure/ai/ai-client.error';
import { ApplicationCandidatesRepository } from '../../applications/repositories/application-candidates.repository';
import {
  APPLICATION_MANAGE_MEMBERSHIP_ROLES,
  APPLICATION_VIEW_MEMBERSHIP_ROLES,
} from '../../applications/policies/application-access.policy';
import {
  CompanyAccessService,
  type CompanyActor,
} from '../../companies/company-access.service';
import {
  CvJobAssessmentRunsRepository,
  type ApplicationAssessmentTarget,
  type CvJobAssessmentRun,
} from './cv-job-assessment-runs.repository';
import {
  CvJobAssessmentService,
  PROFILE_CHANGED_CODE,
  isTransientCvJobAssessmentCode,
  type CvJobAssessmentRefs,
} from './cv-job-assessment.service';
import {
  mapCvJobInsights,
  toCvJobInsightsView,
  toRecruiterCvJobInsightsView,
  type CvJobInsightsAudience,
  type CvJobInsightsViewInput,
} from './cv-job-insights.mapper';

interface ViewIds {
  jobVersionId: string;
  resumeVersionId: string;
}

type Pair = Pick<
  CvJobAssessmentRefs,
  'candidateProfileId' | 'jobVersionId' | 'resumeParseRunId'
>;

/**
 * Product orchestration of the shared pair assessment: preview before apply,
 * the candidate application view and the recruiter view all read the same
 * durable row. GET paths never create, reset or enqueue anything.
 */
@Injectable()
export class CvJobInsightsService {
  constructor(
    private readonly assessments: CvJobAssessmentService,
    private readonly runs: CvJobAssessmentRunsRepository,
    private readonly candidates: ApplicationCandidatesRepository,
    private readonly companyAccess: CompanyAccessService,
  ) {}

  // ----------------------------------------------------------- preview

  async getPreview(
    userId: bigint,
    jobPublicId: string,
    resumeVersionPublicId: string,
  ): Promise<CvJobInsightsView> {
    const target = await this.previewTarget(
      userId,
      jobPublicId,
      resumeVersionPublicId,
    );
    if (!target.parseRunId) return this.status(target.ids, 'WAITING_FOR_CV');
    const latest = await this.runs.findLatestForPair(target.pair);
    return latest
      ? this.candidateView(latest, target.ids)
      : this.status(target.ids, 'NOT_REQUESTED');
  }

  async requestPreview(
    userId: bigint,
    jobPublicId: string,
    resumeVersionPublicId: string,
  ): Promise<CvJobInsightsView> {
    const target = await this.previewTarget(
      userId,
      jobPublicId,
      resumeVersionPublicId,
    );
    if (!target.parseRunId) return this.status(target.ids, 'WAITING_FOR_CV');
    const run = await this.ensureRun(target.refs(target.parseRunId));
    return run
      ? this.candidateView(run, target.ids)
      : this.status(target.ids, 'UNAVAILABLE');
  }

  // --------------------------------------------------------- candidate

  async getForCandidate(
    userId: bigint,
    applicationPublicId: string,
  ): Promise<CvJobInsightsView> {
    const application = await this.candidateApplication(
      userId,
      applicationPublicId,
    );
    const ids = this.applicationIds(application);
    if (!application.resumeParseRunId)
      return this.status(ids, 'WAITING_FOR_CV');
    const current = await this.runs.findCurrentForApplication(application.id);
    return current
      ? this.candidateView(current, ids)
      : this.status(ids, 'NOT_REQUESTED');
  }

  async requestForCandidate(
    userId: bigint,
    applicationPublicId: string,
  ): Promise<CvJobInsightsView> {
    const application = await this.candidateApplication(
      userId,
      applicationPublicId,
    );
    const ids = this.applicationIds(application);
    const run = await this.ensureForApplication(application);
    if (run === 'WAITING') return this.status(ids, 'WAITING_FOR_CV');
    if (!run) return this.status(ids, 'UNAVAILABLE');
    return this.candidateView(run, ids);
  }

  // --------------------------------------------------------- recruiter

  async getForRecruiter(
    companyId: string,
    applicationPublicId: string,
    actor: CompanyActor,
  ): Promise<RecruiterCvJobInsightsView> {
    const { application, canRequest } = await this.recruiterApplication(
      companyId,
      applicationPublicId,
      actor,
    );
    const ids = this.applicationIds(application);
    if (!application.resumeParseRunId)
      return this.recruiterStatus(ids, 'WAITING_FOR_CV', canRequest);
    const current = await this.runs.findCurrentForApplication(application.id);
    return current
      ? this.recruiterView(current, ids, canRequest)
      : this.recruiterStatus(ids, 'NOT_REQUESTED', canRequest);
  }

  async requestForRecruiter(
    companyId: string,
    applicationPublicId: string,
    actor: CompanyActor,
  ): Promise<RecruiterCvJobInsightsView> {
    await this.companyAccess.requireCompanyAccess(
      actor,
      companyId,
      APPLICATION_MANAGE_MEMBERSHIP_ROLES,
    );
    const { application, canRequest } = await this.recruiterApplication(
      companyId,
      applicationPublicId,
      actor,
    );
    const ids = this.applicationIds(application);
    const run = await this.ensureForApplication(application);
    if (run === 'WAITING')
      return this.recruiterStatus(ids, 'WAITING_FOR_CV', canRequest);
    if (!run) return this.recruiterStatus(ids, 'UNAVAILABLE', canRequest);
    return this.recruiterView(run, ids, canRequest);
  }

  // ------------------------------------------------------------ shared

  /**
   * Finds or creates the pair run. An existing SUCCEEDED or in-flight run is
   * reused even when the configured model changed since. Null means no
   * concrete model profile or source is available right now.
   */
  private async ensureRun(
    refs: CvJobAssessmentRefs,
  ): Promise<CvJobAssessmentRun | null> {
    const latest = await this.runs.findLatestForPair(refs);
    if (latest && latest.status !== 'FAILED') {
      await this.assessments.ensureQueued(latest);
      return latest;
    }
    if (
      latest &&
      latest.errorCode !== PROFILE_CHANGED_CODE &&
      isTransientCvJobAssessmentCode(latest.errorCode) &&
      (await this.assessments.canRetry(latest))
    ) {
      const retried = await this.assessments.requestRetry(latest);
      await this.assessments.ensureQueued(retried);
      return retried;
    }
    let input;
    try {
      input = await this.assessments.resolveInput(refs, {
        initializeProfile: true,
      });
    } catch (error) {
      if (this.isSourceError(error)) return null;
      throw error;
    }
    if (!input) return null;
    const run = await this.assessments.prepare(input);
    await this.assessments.ensureQueued(run);
    return run;
  }

  /** Pointer first; otherwise ensure the pair of the application's own pin and attach it. */
  private async ensureForApplication(
    application: ApplicationAssessmentTarget,
  ): Promise<CvJobAssessmentRun | 'WAITING' | null> {
    const parseRunId = application.resumeParseRunId;
    if (parseRunId == null) return 'WAITING';
    const current = await this.runs.findCurrentForApplication(application.id);
    if (current && current.status !== 'FAILED') {
      await this.assessments.ensureQueued(current);
      return current;
    }
    const run = await this.ensureRun({
      candidateProfileId: application.candidateProfileId,
      resumeId: application.resumeVersion.resumeId,
      resumeVersionId: application.resumeVersionId,
      resumeParseRunId: parseRunId,
      jobVersionId: application.jobVersionId,
    });
    if (!run) return current;
    // The pin may have moved while preparing: attach only checks the exact tuple.
    await this.runs.attachToApplication(application.id, run);
    const pointed = await this.runs.findCurrentForApplication(application.id);
    return pointed ?? current;
  }

  private async previewTarget(
    userId: bigint,
    jobPublicId: string,
    resumeVersionPublicId: string,
  ) {
    const candidateProfileId = await this.runs.findCandidateProfileId(userId);
    if (candidateProfileId == null)
      throw new NotFoundException('Candidate profile not found');
    const target = await this.runs.findPreviewTarget(
      candidateProfileId,
      jobPublicId,
      resumeVersionPublicId,
    );
    if (!target) throw new NotFoundException('Job or resume not found');
    // Same snapshot rule as apply, so a preview is the run the application attaches.
    const parseRunId = await this.candidates.findLatestSucceededParseRunId(
      target.resumeVersionId,
    );
    const pair: Pair = {
      candidateProfileId,
      jobVersionId: target.jobVersionId,
      resumeParseRunId: parseRunId ?? 0n,
    };
    return {
      parseRunId,
      pair,
      ids: {
        jobVersionId: target.jobVersionPublicId,
        resumeVersionId: target.resumeVersionPublicId,
      },
      refs: (resumeParseRunId: bigint): CvJobAssessmentRefs => ({
        ...pair,
        resumeParseRunId,
        resumeId: target.resumeId,
        resumeVersionId: target.resumeVersionId,
      }),
    };
  }

  private async candidateApplication(
    userId: bigint,
    applicationPublicId: string,
  ): Promise<ApplicationAssessmentTarget> {
    const candidateProfileId = await this.runs.findCandidateProfileId(userId);
    if (candidateProfileId == null)
      throw new NotFoundException('Candidate profile not found');
    const application = await this.runs.findCandidateApplicationTarget(
      applicationPublicId,
      candidateProfileId,
    );
    if (!application) throw new NotFoundException('Application not found');
    return application;
  }

  private async recruiterApplication(
    companyId: string,
    applicationPublicId: string,
    actor: CompanyActor,
  ) {
    const access = await this.companyAccess.requireCompanyAccess(
      actor,
      companyId,
      APPLICATION_VIEW_MEMBERSHIP_ROLES,
    );
    const application = await this.runs.findRecruiterApplicationTarget(
      applicationPublicId,
      access.company.id,
    );
    if (!application) throw new NotFoundException('Application not found');
    const role = access.membership?.role;
    const canRequest =
      access.scope === 'SYSTEM_ADMIN' ||
      (role != null &&
        (APPLICATION_MANAGE_MEMBERSHIP_ROLES as readonly string[]).includes(
          role,
        ));
    return { application, canRequest };
  }

  private applicationIds(application: ApplicationAssessmentTarget): ViewIds {
    return {
      jobVersionId: application.jobVersion.publicId,
      resumeVersionId: application.resumeVersion.publicId,
    };
  }

  private isSourceError(error: unknown): boolean {
    if (error instanceof AiClientError) return true;
    return (
      error instanceof Error &&
      'code' in error &&
      error.code === 'RECOMMENDATION_SOURCE_TEXT_MISSING'
    );
  }

  private status(
    ids: ViewIds,
    status: CvJobInsightsViewInput['status'],
  ): CvJobInsightsView {
    return toCvJobInsightsView({ ...ids, status });
  }

  private recruiterStatus(
    ids: ViewIds,
    status: CvJobInsightsViewInput['status'],
    canRequest: boolean,
  ): RecruiterCvJobInsightsView {
    return toRecruiterCvJobInsightsView({ ...ids, status, canRequest });
  }

  private async candidateView(
    run: CvJobAssessmentRun,
    ids: ViewIds,
  ): Promise<CvJobInsightsView> {
    return toCvJobInsightsView(await this.viewInput(run, ids, 'CANDIDATE'));
  }

  private async recruiterView(
    run: CvJobAssessmentRun,
    ids: ViewIds,
    canRequest: boolean,
  ): Promise<RecruiterCvJobInsightsView> {
    return toRecruiterCvJobInsightsView({
      ...(await this.viewInput(run, ids, 'RECRUITER')),
      canRequest,
    });
  }

  /** A stored success that no longer validates fails closed and shows nothing. */
  private async viewInput(
    run: CvJobAssessmentRun,
    ids: ViewIds,
    audience: CvJobInsightsAudience,
  ): Promise<CvJobInsightsViewInput> {
    const base = {
      jobVersionId: run.jobVersion.publicId || ids.jobVersionId,
      resumeVersionId: run.resumeVersion.publicId || ids.resumeVersionId,
      runPublicId: run.publicId,
      completedAt: run.completedAt,
    };
    if (run.status === 'SUCCEEDED') {
      try {
        const validated = this.assessments.readValidated(run);
        const sources = this.assessments.storedSources(run);
        return {
          ...base,
          status: 'SUCCEEDED',
          content: mapCvJobInsights(
            validated.assessment,
            sources.request,
            audience,
          ),
        };
      } catch {
        return { ...base, status: 'FAILED', canRetry: false };
      }
    }
    if (run.status === 'FAILED')
      return {
        ...base,
        status: 'FAILED',
        canRetry: await this.assessments.canRetry(run),
      };
    return {
      ...base,
      status: run.status === 'PROCESSING' ? 'PROCESSING' : 'PENDING',
    };
  }
}
