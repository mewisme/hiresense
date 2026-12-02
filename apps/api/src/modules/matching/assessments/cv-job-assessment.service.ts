import type {
  RecommendationLlmProfile,
  RecommendationPairAssessmentRequest,
} from '@hiresense/types';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '../../../generated/prisma/client';
import { AiClientError } from '../../../infrastructure/ai/ai-client.error';
import { recommendationHash } from '../../../infrastructure/ai/recommendation-validation';
import { PrismaService } from '../../../infrastructure/database/prisma.service';
import { AsyncJobQueueService } from '../../../infrastructure/queue/async-job-queue.service';
import { QueuedWorkloadError } from '../../../infrastructure/queue/queued-workload.error';
import { DomainRealtimePublisher } from '../../../infrastructure/realtime/domain-realtime.publisher';
import { isTransientAiErrorCode } from '../../ai-run-recovery/ai-run-recovery.constants';
import { RunHeartbeat } from '../../../infrastructure/ai/run-heartbeat';
import { JobVersionsRepository } from '../../jobs/repositories/job-versions.repository';
import { CandidateJobRecommendationRunsRepository } from '../../recommendations/candidate-job-recommendation-runs.repository';
import {
  RecommendationAssessmentService,
  recommendationAssessmentKey,
  type ValidatedRecommendationAssessment,
} from '../../recommendations/recommendation-assessment.service';
import {
  buildJobRecommendationEvidence,
  buildRecommendationPairRequest,
  buildResumeRecommendationEvidence,
  jobIntelligenceSourceHash,
  type RecommendationEvidenceDocument,
} from '../../recommendations/recommendation-evidence';
import {
  CvJobAssessmentRunsRepository,
  type CvJobAssessmentRun,
} from './cv-job-assessment-runs.repository';

export type { CvJobAssessmentRun } from './cv-job-assessment-runs.repository';

export interface CvJobAssessmentRefs {
  candidateProfileId: bigint;
  resumeId: bigint;
  resumeVersionId: bigint;
  resumeParseRunId: bigint;
  jobVersionId: bigint;
}

export interface CvJobAssessmentInput extends CvJobAssessmentRefs {
  request: RecommendationPairAssessmentRequest;
  resumeEvidence: RecommendationEvidenceDocument;
  jobEvidence: RecommendationEvidenceDocument;
  expectedProfile: RecommendationLlmProfile;
}

/** Internal type, never a public wire contract. */
export interface ValidatedCvJobAssessment extends ValidatedRecommendationAssessment {
  run: CvJobAssessmentRun;
}

export const PROFILE_CHANGED_CODE = 'RECOMMENDATION_LLM_PROFILE_CHANGED';
const GENERIC_FAILURE_CODE = 'CV_JOB_ASSESSMENT_FAILED';
const SAFE_MESSAGE = 'CV and job assessment is temporarily unavailable.';

/** Retried automatically (queue backoff) and re-queueable by an explicit, bounded request. */
const TRANSIENT_CODES: readonly string[] = [
  'LLM_GENERATION_FAILED',
  PROFILE_CHANGED_CODE,
  GENERIC_FAILURE_CODE,
];
const NON_RETRYABLE_AI_CODES: readonly string[] = [
  'LLM_DISABLED',
  'LLM_CONFIG_INVALID',
  'LLM_MODEL_LOAD_FAILED',
];
const KNOWN_CODES: readonly string[] = [
  'LLM_INVALID_JSON',
  'PAIR_ASSESSMENT_INVALID_OUTPUT',
  'PAIR_ASSESSMENT_INVALID_EVIDENCE',
  'RECOMMENDATION_CONTEXT_TOO_LARGE',
  'CV_JOB_SOURCE_UNAVAILABLE',
  ...NON_RETRYABLE_AI_CODES,
];

export function isTransientCvJobAssessmentCode(
  code: string | null | undefined,
): boolean {
  return (
    code != null &&
    (TRANSIENT_CODES.includes(code) || isTransientAiErrorCode(code))
  );
}

function safeCode(error: unknown): string {
  const code =
    error && typeof error === 'object' && 'code' in error ? error.code : null;
  if (typeof code !== 'string') return GENERIC_FAILURE_CODE;
  return KNOWN_CODES.includes(code) || isTransientCvJobAssessmentCode(code)
    ? code
    : GENERIC_FAILURE_CODE;
}

const same = (left: unknown, right: unknown) =>
  recommendationHash(left) === recommendationHash(right);
const toJson = (value: unknown): Prisma.InputJsonObject =>
  JSON.parse(JSON.stringify(value)) as Prisma.InputJsonObject;

interface StoredSources {
  request: RecommendationPairAssessmentRequest;
  resumeEvidence: RecommendationEvidenceDocument;
  jobEvidence: RecommendationEvidenceDocument;
}

/**
 * Durable, cached gateway around the grounded pair-assessment engine. One row
 * per (candidate, assessment key); preview, application and recommendations
 * all converge on it so a pair is generated once.
 */
@Injectable()
export class CvJobAssessmentService {
  private readonly logger = new Logger(CvJobAssessmentService.name);

  constructor(
    private readonly runs: CvJobAssessmentRunsRepository,
    private readonly engine: RecommendationAssessmentService,
    private readonly checkpoints: CandidateJobRecommendationRunsRepository,
    private readonly jobVersions: JobVersionsRepository,
    private readonly prisma: PrismaService,
    private readonly queue: AsyncJobQueueService,
    private readonly realtime: DomainRealtimePublisher,
    private readonly config: ConfigService,
  ) {}

  /**
   * Builds the canonical sources from the frozen parse run and job version and
   * pins the loaded model profile. Null when no concrete READY profile exists.
   */
  async resolveInput(
    refs: CvJobAssessmentRefs,
    options: { initializeProfile: boolean },
  ): Promise<CvJobAssessmentInput | null> {
    const parse = await this.prisma.resumeParseRun.findFirst({
      where: {
        id: refs.resumeParseRunId,
        resumeVersionId: refs.resumeVersionId,
        status: 'SUCCEEDED',
      },
      select: { publicId: true, rawText: true, rawOutput: true },
    });
    const [source] = await this.jobVersions.findFrozenRecommendationCorpusPage(
      [refs.jobVersionId],
      null,
      1,
    );
    if (!parse || !source)
      throw new AiClientError(
        'CV_JOB_SOURCE_UNAVAILABLE',
        'Assessment source is unavailable',
      );
    const [intelligence] =
      await this.jobVersions.findSuccessfulRecommendationIntelligence([
        {
          jobVersionId: source.id,
          sourceHash: jobIntelligenceSourceHash(source),
        },
      ]);
    const resumeEvidence = buildResumeRecommendationEvidence(parse);
    const jobEvidence = buildJobRecommendationEvidence(source, intelligence);
    const request = buildRecommendationPairRequest(
      parse.publicId,
      source.publicId,
      resumeEvidence,
      jobEvidence,
    );
    const expectedProfile = await this.readProfile(options.initializeProfile);
    if (!expectedProfile) return null;
    return { ...refs, request, resumeEvidence, jobEvidence, expectedProfile };
  }

  /** INSERT-or-find on the pair key; imports a validated historical checkpoint. */
  async prepare(input: CvJobAssessmentInput): Promise<CvJobAssessmentRun> {
    this.validateInput(input);
    const assessmentKey = recommendationAssessmentKey(
      input.request.inputHash,
      input.expectedProfile,
    );
    const run = await this.runs.createOrFind({
      candidateProfileId: input.candidateProfileId,
      resumeId: input.resumeId,
      resumeVersionId: input.resumeVersionId,
      resumeParseRunId: input.resumeParseRunId,
      jobVersionId: input.jobVersionId,
      assessmentKey,
      inputHash: input.request.inputHash,
      expectedProfile: toJson(input.expectedProfile),
      sourceEvidence: toJson({
        request: input.request,
        resumeEvidence: input.resumeEvidence,
        jobEvidence: input.jobEvidence,
      }),
    });
    if (run.status !== 'PENDING') return run;
    const imported = await this.importCheckpoint(run, input, assessmentKey);
    return imported ? ((await this.runs.findById(run.id)) ?? run) : run;
  }

  /**
   * Returns the validated judgment, generating it at most once. Only the
   * caller that wins the conditional claim runs inference; contenders get a
   * retryable LLM_BUSY and never wait on a child job.
   */
  async getOrAssess(
    input: CvJobAssessmentInput,
    options: { finalAttempt: boolean; signal?: AbortSignal },
  ): Promise<ValidatedCvJobAssessment> {
    let run = await this.prepare(input);
    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (run.status === 'SUCCEEDED') return this.readValidated(run);
      if (run.status === 'FAILED') {
        // Operator-fixable provider failures (bad key, disabled backend) must
        // not poison the pair forever: a corrected configuration re-runs it.
        if (
          !isTransientCvJobAssessmentCode(run.errorCode) &&
          !NON_RETRYABLE_AI_CODES.includes(run.errorCode ?? '')
        )
          throw new AiClientError(
            run.errorCode ?? GENERIC_FAILURE_CODE,
            SAFE_MESSAGE,
          );
        await this.runs.requeueFailed(run.id);
      }
      const claimed = await this.runs.claim({ id: run.id });
      if (claimed) {
        await this.realtime.cvJobAssessmentChanged(claimed.publicId);
        const result = await this.executeClaimed(
          claimed,
          {
            request: input.request,
            resumeEvidence: input.resumeEvidence,
            jobEvidence: input.jobEvidence,
          },
          options.finalAttempt,
          options.signal,
        );
        if (!result)
          throw new AiClientError('LLM_BUSY', 'Assessment is in progress', 429);
        return result;
      }
      // Lost the claim race: the row may have just completed.
      const current = await this.runs.findById(run.id);
      if (!current) break;
      run = current;
      if (run.status === 'SUCCEEDED') return this.readValidated(run);
      break;
    }
    throw new AiClientError('LLM_BUSY', 'Assessment is in progress', 429);
  }

  /** Read-only: a validated success for this exact identity, never creating a run. */
  async getCached(
    input: CvJobAssessmentInput,
  ): Promise<ValidatedCvJobAssessment | null> {
    const run = await this.runs.findOwnedByKey(
      input.candidateProfileId,
      recommendationAssessmentKey(
        input.request.inputHash,
        input.expectedProfile,
      ),
    );
    if (run?.status !== 'SUCCEEDED') return null;
    try {
      return this.readValidated(run);
    } catch {
      return null;
    }
  }

  /** Worker entry point for a durable PENDING run. */
  async processQueuedRun(
    runPublicId: string,
    options: { finalAttempt: boolean },
  ): Promise<void> {
    const claimed = await this.runs.claim({ publicId: runPublicId });
    if (!claimed) {
      if (!(await this.runs.findByPublicId(runPublicId)))
        throw new QueuedWorkloadError(
          'CV_JOB_ASSESSMENT_RUN_NOT_FOUND',
          'CV and job assessment run does not exist',
          false,
        );
      return;
    }
    await this.realtime.cvJobAssessmentChanged(claimed.publicId);
    let sources: StoredSources;
    try {
      sources = this.storedSources(claimed);
      this.engine.validateInputSources(
        sources.request,
        sources.resumeEvidence,
        sources.jobEvidence,
      );
    } catch (error) {
      await this.runs.markFailed(claimed.id, claimed.claimToken, {
        errorCode: 'PAIR_ASSESSMENT_INVALID_EVIDENCE',
        errorMessage: SAFE_MESSAGE,
      });
      await this.realtime.cvJobAssessmentChanged(claimed.publicId);
      throw new QueuedWorkloadError(
        safeCode(error) === GENERIC_FAILURE_CODE
          ? 'PAIR_ASSESSMENT_INVALID_EVIDENCE'
          : safeCode(error),
        SAFE_MESSAGE,
        false,
      );
    }
    try {
      await this.executeClaimed(claimed, sources, options.finalAttempt);
    } catch (error) {
      const code = safeCode(error);
      throw new QueuedWorkloadError(
        code,
        SAFE_MESSAGE,
        isTransientCvJobAssessmentCode(code) && !options.finalAttempt,
      );
    }
  }

  /** Revalidates a stored success against its frozen sources; throws when it fails closed. */
  readValidated(run: CvJobAssessmentRun): ValidatedCvJobAssessment {
    const sources = this.storedSources(run);
    const validated = this.engine.validate(
      run.assessment,
      sources.request,
      sources.resumeEvidence,
      sources.jobEvidence,
    );
    if (
      validated.assessmentKey !== run.assessmentKey ||
      !same(validated.assessment.profile, run.expectedProfile)
    )
      throw new AiClientError(
        'PAIR_ASSESSMENT_INVALID_EVIDENCE',
        'Stored assessment does not match its identity',
      );
    return { ...validated, run };
  }

  /** Frozen request/evidence of a run, for projections that need source text. */
  storedSources(run: CvJobAssessmentRun): StoredSources {
    const value = run.sourceEvidence as unknown as Partial<StoredSources>;
    if (!value?.request || !value.resumeEvidence || !value.jobEvidence)
      throw new AiClientError(
        'PAIR_ASSESSMENT_INVALID_EVIDENCE',
        'Stored assessment sources are invalid',
      );
    return value as StoredSources;
  }

  /** Durable publish: a failed enqueue leaves PENDING for the reconciler. */
  async ensureQueued(run: CvJobAssessmentRun): Promise<void> {
    if (run.status !== 'PENDING') return;
    try {
      await this.queue.enqueueCvJobAssessment(run.publicId);
    } catch (error) {
      this.logger.warn({
        event: 'cv_job_assessment_enqueue_failed',
        runPublicId: run.publicId,
        errorName: error instanceof Error ? error.name : 'UnknownError',
        message:
          'Assessment could not be enqueued; the queue reconciler will retry',
      });
    }
  }

  /** Transient FAILED rows may be retried within the recovery attempt cap. */
  async canRetry(run: CvJobAssessmentRun): Promise<boolean> {
    if (run.status !== 'FAILED') return false;
    if (run.errorCode === PROFILE_CHANGED_CODE) return true;
    if (!isTransientCvJobAssessmentCode(run.errorCode)) return false;
    const state = await this.runs.getRecoveryState(run.id);
    return !state.gaveUp && state.attempts < this.maxRecoveryAttempts();
  }

  /** Explicit retry; bounded by queue.recovery.maxAttempts. Returns the fresh row. */
  async requestRetry(run: CvJobAssessmentRun): Promise<CvJobAssessmentRun> {
    if (
      run.status !== 'FAILED' ||
      run.errorCode === PROFILE_CHANGED_CODE ||
      !(await this.canRetry(run))
    )
      return run;
    const state = await this.runs.getRecoveryState(run.id);
    await this.runs.recordRetryAttempt(
      run.id,
      state.attempts + 1,
      run.errorCode,
    );
    if (await this.runs.requeueFailed(run.id)) {
      await this.realtime.cvJobAssessmentChanged(run.publicId);
    }
    return (await this.runs.findById(run.id)) ?? run;
  }

  private maxRecoveryAttempts(): number {
    return (
      this.config.get<{ maxAttempts?: number }>('queue.recovery')
        ?.maxAttempts ?? 3
    );
  }

  private async readProfile(
    initialize: boolean,
  ): Promise<RecommendationLlmProfile | null> {
    try {
      const response = await this.engine.getProfile(undefined, initialize);
      return response.state === 'READY' ? response.profile : null;
    } catch (error) {
      if (error instanceof AiClientError) return null;
      throw error;
    }
  }

  private validateInput(input: CvJobAssessmentInput): void {
    this.engine.validateInputSources(
      input.request,
      input.resumeEvidence,
      input.jobEvidence,
    );
    if (
      !same(
        input.request,
        buildRecommendationPairRequest(
          input.request.resumeParseRunId,
          input.request.jobVersionId,
          input.resumeEvidence,
          input.jobEvidence,
        ),
      )
    )
      throw new AiClientError(
        'PAIR_ASSESSMENT_INVALID_EVIDENCE',
        'Assessment request does not match its sources',
      );
  }

  private async importCheckpoint(
    run: CvJobAssessmentRun,
    input: CvJobAssessmentInput,
    assessmentKey: string,
  ): Promise<boolean> {
    const cached = await this.checkpoints.findSuccessfulAssessment(
      run.candidateProfileId,
      assessmentKey,
    );
    if (!cached) return false;
    try {
      const validated = this.engine.validate(
        cached.assessment,
        input.request,
        input.resumeEvidence,
        input.jobEvidence,
      );
      if (
        validated.assessmentKey !== assessmentKey ||
        !same(validated.assessment.profile, input.expectedProfile)
      )
        return false;
      return await this.runs.markSucceededFromCheckpoint(
        run.id,
        toJson(validated.assessment),
      );
    } catch {
      // A rejected checkpoint never becomes a success.
      return false;
    }
  }

  /**
   * Runs inference for a run this process owns. Returns the validated result,
   * or null when the claim was lost before a fenced write.
   */
  private async executeClaimed(
    run: CvJobAssessmentRun & { claimToken: string },
    sources: StoredSources,
    finalAttempt: boolean,
    outer?: AbortSignal,
  ): Promise<ValidatedCvJobAssessment | null> {
    const staleMs = this.config.get<number>('ai.staleRunAfterMs') ?? 30_000;
    const interval = Math.max(1, Math.min(10_000, Math.floor(staleMs / 3)));
    const heartbeat = new RunHeartbeat(
      interval,
      () => this.runs.heartbeat(run.id, run.claimToken),
      (error) =>
        this.logger.warn({
          event: 'cv_job_assessment_heartbeat_failed',
          runPublicId: run.publicId,
          errorName: error instanceof Error ? error.name : 'UnknownError',
          message:
            'Heartbeat write failed; ownership is re-verified by the next heartbeat and fenced final writes',
        }),
    );
    try {
      const result = await this.engine.assess(
        sources.request,
        sources.resumeEvidence,
        sources.jobEvidence,
        {
          signal: outer
            ? AbortSignal.any([heartbeat.signal, outer])
            : heartbeat.signal,
        },
      );
      if (!same(result.assessment.profile, run.expectedProfile)) {
        throw new AiClientError(
          PROFILE_CHANGED_CODE,
          'Model profile changed during assessment',
        );
      }
      if (heartbeat.lost) return null;
      const persisted = await this.runs.markSucceeded(
        run.id,
        run.claimToken,
        toJson(result.assessment),
      );
      if (!persisted) return null;
      await this.realtime.cvJobAssessmentChanged(run.publicId);
      const stored = await this.runs.findById(run.id);
      return { ...result, run: stored ?? run };
    } catch (error) {
      if (heartbeat.lost) return null;
      if (outer?.aborted) {
        // The caller's own claim changed: hand this run back instead of failing it.
        await this.runs.markRetryPending(run.id, run.claimToken, {
          errorCode: 'AI_ABORTED',
          errorMessage: SAFE_MESSAGE,
        });
        return null;
      }
      const code = safeCode(error);
      const failure = { errorCode: code, errorMessage: SAFE_MESSAGE };
      const transient = isTransientCvJobAssessmentCode(code);
      if (transient && !finalAttempt && code !== PROFILE_CHANGED_CODE)
        await this.runs.markRetryPending(run.id, run.claimToken, failure);
      else await this.runs.markFailed(run.id, run.claimToken, failure);
      await this.realtime.cvJobAssessmentChanged(run.publicId);
      throw error instanceof AiClientError
        ? error
        : new AiClientError(code, SAFE_MESSAGE);
    } finally {
      heartbeat.stop();
    }
  }
}
