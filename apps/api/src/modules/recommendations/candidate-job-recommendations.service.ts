import type {
  CandidateRecommendationItemsResponse,
  CandidateRecommendationItem,
  CandidateRecommendationRunView,
  EmbeddingProfileIdentity,
  RecommendationLlmProfile,
  RecommendationPairAssessmentRequest,
  RecommendationPairAssessmentResponse,
  RecommendationRelevance,
  RecommendationProfileResponse,
} from '@hiresense/types';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  Prisma,
  type CandidateJobRecommendationItem,
} from '../../generated/prisma/client';
import { joinLines } from '../../common/utils/lines';
import { AiRunPolicyService } from '../../infrastructure/ai/ai-run-policy.service';
import { RunHeartbeat } from '../../infrastructure/ai/run-heartbeat';
import { recommendationHash } from '../../infrastructure/ai/recommendation-validation';
import { EmbeddingPersistenceService } from '../../infrastructure/embeddings/embedding-persistence.service';
import { DomainRealtimePublisher } from '../../infrastructure/realtime/domain-realtime.publisher';
import { AsyncJobQueueService } from '../../infrastructure/queue/async-job-queue.service';
import { QueuedWorkloadError } from '../../infrastructure/queue/queued-workload.error';
import { CandidatesService } from '../candidates/candidates.service';
import { IndustriesRepository } from '../companies/repositories/industries.repository';
import {
  toPublicJobResponse,
  type PublicJobResponse,
} from '../jobs/mappers/public-job-response.mapper';
import { JobVersionsRepository } from '../jobs/repositories/job-versions.repository';
import { ResumeParseRunsRepository } from '../resume-parsing/repositories/resume-parse-runs.repository';
import { ResumeVersionsRepository } from '../resumes/repositories/resume-versions.repository';
import { ResumesRepository } from '../resumes/repositories/resumes.repository';
import {
  CandidateJobRecommendationRunsRepository,
  type CandidateJobRecommendationRunWithSource,
} from './candidate-job-recommendation-runs.repository';
import {
  CvJobAssessmentService,
  type CvJobAssessmentInput,
} from '../matching/assessments/cv-job-assessment.service';
import {
  RecommendationAssessmentService,
  recommendationAssessmentKey,
  toPublicRecommendationAssessment,
} from './recommendation-assessment.service';
import {
  RecommendationCorpusService,
  type RecommendationCorpusManifestEntry,
} from './recommendation-corpus.service';
import {
  buildRecommendationPairRequest,
  buildResumeRecommendationEvidence,
  sanitizeRecommendationText,
  type RecommendationEvidenceDocument,
} from './recommendation-evidence';
import {
  compareAssessedRecommendations,
  rankAssessedRecommendation,
  RECOMMENDATION_GENERATION_MARKER,
  RECOMMENDATION_POLICY_VERSION,
  RECOMMENDATION_PROMPT_VERSION,
  RECOMMENDATION_SCHEMA_VERSION,
} from './recommendation-ranking';

export interface RecommendationGenerationInput {
  resumeVersionId?: string;
  employmentType?: string;
  workplaceType?: string;
  locationId?: string;
  industryId?: string[];
}

type Run = CandidateJobRecommendationRunWithSource;
type Item = CandidateJobRecommendationItem;
type Filters = CandidateRecommendationRunView['filters'];
type AssessmentResult = {
  assessment: RecommendationPairAssessmentResponse;
  relevance: RecommendationRelevance;
  assessmentKey: string;
};
type PairSources = {
  request: RecommendationPairAssessmentRequest;
  jobEvidence: RecommendationEvidenceDocument;
};
const CACHE_MS = 15 * 60 * 1000;
const RETRYABLE: Record<string, true> = {
  LLM_BUSY: true,
  LLM_RUNTIME_LOADING: true,
  LLM_TIMEOUT: true,
  AI_UNAVAILABLE: true,
  AI_TIMEOUT: true,
  LLM_GENERATION_FAILED: true,
  RECOMMENDATION_LLM_PROFILE_CHANGED: true,
  RECOMMENDATION_EMBEDDING_PROFILE_CHANGED: true,
};
const MODEL_FATAL: Record<string, true> = {
  LLM_DISABLED: true,
  LLM_CONFIG_INVALID: true,
  LLM_MODEL_LOAD_FAILED: true,
};
const PAIR_FAILURES: Record<string, true> = {
  LLM_INVALID_JSON: true,
  PAIR_ASSESSMENT_INVALID_OUTPUT: true,
  PAIR_ASSESSMENT_INVALID_EVIDENCE: true,
  RECOMMENDATION_CONTEXT_TOO_LARGE: true,
};
const SAFE_CODES: Record<string, true> = {
  ...RETRYABLE,
  ...MODEL_FATAL,
  ...PAIR_FAILURES,
  RECOMMENDATION_PIPELINE_SUPERSEDED: true,
  RECOMMENDATIONS_OPTED_OUT: true,
  RECOMMENDATION_SOURCE_UNAVAILABLE: true,
  RECOMMENDATION_SOURCE_CHANGED: true,
  RECOMMENDATION_SOURCE_TEXT_MISSING: true,
  RECOMMENDATION_CORPUS_CHANGED: true,
  RECOMMENDATION_CORPUS_INVALID: true,
  RECOMMENDATION_INDEX_INCOMPLETE: true,
  RECOMMENDATION_RETRIEVAL_INCOMPLETE: true,
  RECOMMENDATION_RETRIEVAL_INVALID: true,
  RECOMMENDATION_EMBEDDING_PROFILE_INVALID: true,
  RECOMMENDATION_JOB_CONTEXTS_EMPTY: true,
  RECOMMENDATION_ASSESSMENT_FAILED: true,
  RECOMMENDATION_FAILED: true,
};
const SAFE_WARNINGS: Record<string, true> = {
  RECOMMENDATION_CONTEXT_OMITTED: true,
  RECOMMENDATION_EMPTY_JOB_CONTEXTS: true,
  RECOMMENDATION_PARTIAL_ASSESSMENT: true,
  RECOMMENDATION_ASSESSMENT_UNAVAILABLE: true,
  RESUME_VERSION_NOT_CURRENT: true,
  RESUME_PARSE_NOT_LATEST: true,
  RECOMMENDATION_SOURCE_CHANGED: true,
  RECOMMENDATION_CORPUS_CHANGED: true,
  RECOMMENDATION_CACHE_EXPIRED: true,
};
const json = (value: unknown): Prisma.InputJsonObject =>
  JSON.parse(JSON.stringify(value)) as Prisma.InputJsonObject;
const same = (left: unknown, right: unknown) =>
  recommendationHash(left) === recommendationHash(right);
const message = 'Job recommendations are temporarily unavailable.';
function safeCode(error: unknown): string {
  const code =
    error && typeof error === 'object' && 'code' in error ? error.code : null;
  return typeof code === 'string' && SAFE_CODES[code]
    ? code
    : 'RECOMMENDATION_FAILED';
}
function warnings(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [
    ...new Set(
      value.flatMap((entry: unknown) => {
        if (typeof entry !== 'string') return [];
        const code = entry.split(':', 1)[0];
        return SAFE_WARNINGS[code] ? [code] : [];
      }),
    ),
  ];
}
function hasCurrentGeneration(manifest: unknown): boolean {
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest))
    return false;
  const generation = (manifest as Record<string, unknown>).generation;
  return (
    !!generation &&
    typeof generation === 'object' &&
    same(generation, RECOMMENDATION_GENERATION_MARKER)
  );
}
function fail(code: string): never {
  throw new QueuedWorkloadError(code, message, !!RETRYABLE[code]);
}
class LostClaim extends Error {}

@Injectable()
export class CandidateJobRecommendationsService {
  private readonly logger = new Logger(CandidateJobRecommendationsService.name);

  constructor(
    private readonly candidatesService: CandidatesService,
    private readonly resumesRepository: ResumesRepository,
    private readonly resumeVersionsRepository: ResumeVersionsRepository,
    private readonly resumeParseRunsRepository: ResumeParseRunsRepository,
    private readonly jobVersionsRepository: JobVersionsRepository,
    private readonly industriesRepository: IndustriesRepository,
    private readonly runs: CandidateJobRecommendationRunsRepository,
    private readonly corpus: RecommendationCorpusService,
    private readonly assessment: RecommendationAssessmentService,
    private readonly embeddingPersistence: EmbeddingPersistenceService,
    private readonly queue: AsyncJobQueueService,
    private readonly realtime: DomainRealtimePublisher,
    private readonly pairAssessments: CvJobAssessmentService,
    private readonly aiRunPolicy: AiRunPolicyService,
  ) {}

  async createRun(
    userId: bigint,
    input: RecommendationGenerationInput,
    requestId?: string,
  ): Promise<{ run: CandidateRecommendationRunView; reused: boolean }> {
    const candidate = await this.candidate(userId);
    const filters = this.normalizeFilters(input);
    const source = await this.resolveSource(
      candidate.id,
      input.resumeVersionId,
    );
    const parse =
      await this.resumeParseRunsRepository.findLatestSucceededByResumeVersionId(
        source.version.id,
      );
    if (!parse)
      throw new BadRequestException({
        code: 'RECOMMENDATION_PARSE_REQUIRED',
        message: 'Parse this resume before requesting recommendations.',
      });
    let resumeEvidence: RecommendationEvidenceDocument;
    try {
      resumeEvidence = buildResumeRecommendationEvidence(parse);
    } catch {
      throw new BadRequestException({
        code: 'RECOMMENDATION_SOURCE_TEXT_MISSING',
        message: 'Resume source text is unavailable. Parse the resume again.',
      });
    }
    const [manifest, llm, embedding] = await Promise.all([
      this.corpus.getManifest(this.query(candidate.id, filters)),
      this.assessment.getProfile({ requestId }).catch(() => null),
      this.embeddingPersistence.getProfile().catch(() => null),
    ]);
    const requestHash = recommendationHash({
      candidateProfileId: candidate.id.toString(),
      resumeId: source.resume.id.toString(),
      resumeVersionId: source.version.id.toString(),
      resumeParseRunId: parse.id.toString(),
      sourceHash: resumeEvidence.sourceHash,
      resumeContextHash: recommendationHash(resumeEvidence.retrievalText),
      corpusHash: manifest.corpusHash,
      filters,
      policyVersion: RECOMMENDATION_POLICY_VERSION,
      promptVersion: RECOMMENDATION_PROMPT_VERSION,
      schemaVersion: RECOMMENDATION_SCHEMA_VERSION,
      configuredModelFingerprint: llm?.configuredFingerprint ?? null,
    });
    const prepared = await this.runs.prepare(candidate.id, async (tx) => {
      // Metadata and the complete corpus were fetched before taking the candidate lock.
      const current = await tx.candidateProfile.findUnique({
        where: { id: candidate.id },
      });
      if (!current || current.userId !== userId)
        throw new NotFoundException('Candidate profile not found');
      this.assertOptIn(current);
      const owned = await this.resolveSource(
        candidate.id,
        input.resumeVersionId,
        tx,
      );
      const latest =
        await this.resumeParseRunsRepository.findLatestSucceededByResumeVersionId(
          owned.version.id,
          tx,
        );
      if (
        owned.resume.id !== source.resume.id ||
        owned.version.id !== source.version.id ||
        latest?.id !== parse.id ||
        !same(buildResumeRecommendationEvidence(latest), resumeEvidence)
      ) {
        throw new BadRequestException({
          code: 'RECOMMENDATION_SOURCE_CHANGED',
          message: 'The resume changed. Request recommendations again.',
        });
      }
      const existing = await this.runs.findReusable(
        candidate.id,
        requestHash,
        tx,
      );
      if (
        existing &&
        (existing.status !== 'SUCCEEDED' ||
          this.canReuseSuccess(existing, llm, embedding))
      ) {
        return {
          publicId: existing.publicId,
          reused: true,
          enqueue: existing.status === 'PENDING',
        };
      }
      // At most one non-terminal run per candidate; the candidate row is locked.
      const inFlight = await this.runs.findNonTerminal(candidate.id, tx);
      if (inFlight)
        throw new ConflictException({
          code: 'RECOMMENDATION_RUN_IN_PROGRESS',
          message:
            'Another recommendation run is still in progress. Wait for it to finish.',
          runId: inFlight.publicId,
        });
      const created = await this.runs.create(
        {
          candidateProfileId: candidate.id,
          resumeId: owned.resume.id,
          resumeVersionId: owned.version.id,
          resumeParseRunId: parse.id,
          requestHash,
          sourceHash: resumeEvidence.sourceHash,
          corpusHash: manifest.corpusHash,
          policyVersion: RECOMMENDATION_POLICY_VERSION,
          filters: json(filters),
          sourceManifest: json({
            resumeEvidence,
            resumeParseRunId: parse.publicId,
            resumeVersionId: owned.version.publicId,
            generation: RECOMMENDATION_GENERATION_MARKER,
          }),
          corpusManifest: manifest.entries as unknown as Prisma.InputJsonArray,
          configuredModelFingerprint: llm?.configuredFingerprint ?? null,
          warnings: [],
          eligibleTotal: manifest.entries.length,
          expiresAt: new Date(Date.now() + CACHE_MS),
        },
        tx,
      );
      return { publicId: created.publicId, reused: false, enqueue: true };
    });
    // A newly created PENDING run is committed even if enqueue fails below.
    if (!prepared.reused)
      await this.realtime.recommendationChanged(prepared.publicId);
    if (prepared.enqueue) {
      try {
        await this.queue.enqueueCandidateJobRecommendations(
          prepared.publicId,
          requestId,
        );
      } catch {
        throw new ServiceUnavailableException({
          code: 'QUEUE_UNAVAILABLE',
          message: 'Recommendations are queued. Please try again shortly.',
        });
      }
    }
    return {
      run: await this.getRun(userId, prepared.publicId),
      reused: prepared.reused,
    };
  }

  async getRun(
    userId: bigint,
    publicId: string,
  ): Promise<CandidateRecommendationRunView> {
    const run = await this.ownedRun(userId, publicId);
    const filters = this.readFilters(run.filters);
    const [latest, latestSuccessful, manifest, industries] = await Promise.all([
      this.resumeParseRunsRepository.findLatestByResumeVersionId(
        run.resumeVersionId,
      ),
      this.resumeParseRunsRepository.findLatestSucceededByResumeVersionId(
        run.resumeVersionId,
      ),
      this.corpus.getManifest(this.query(run.candidateProfileId, filters)),
      this.industriesRepository.findAllActive(),
    ]);
    const sourceWarnings: string[] = [];
    if (run.resume.currentVersionId !== run.resumeVersionId)
      sourceWarnings.push('RESUME_VERSION_NOT_CURRENT');
    if (
      latest?.id !== run.resumeParseRunId ||
      latestSuccessful?.id !== run.resumeParseRunId
    )
      sourceWarnings.push('RESUME_PARSE_NOT_LATEST');
    const currentResume = buildResumeRecommendationEvidence(run.resumeParseRun);
    const snapshot = run.sourceManifest;
    const snapshotResume =
      snapshot && typeof snapshot === 'object' && !Array.isArray(snapshot)
        ? snapshot.resumeEvidence
        : null;
    const snapshotContext =
      snapshotResume &&
      typeof snapshotResume === 'object' &&
      !Array.isArray(snapshotResume) &&
      typeof snapshotResume.retrievalText === 'string'
        ? snapshotResume.retrievalText
        : null;
    if (
      currentResume.sourceHash !== run.sourceHash ||
      snapshotContext !== currentResume.retrievalText
    )
      sourceWarnings.push('RECOMMENDATION_SOURCE_CHANGED');
    const staleReasons = [...sourceWarnings];
    if (manifest.corpusHash !== run.corpusHash)
      staleReasons.push('RECOMMENDATION_CORPUS_CHANGED');
    if (run.status === 'SUCCEEDED' && run.expiresAt <= new Date())
      staleReasons.push('RECOMMENDATION_CACHE_EXPIRED');
    const status = this.status(run.status);
    return {
      id: run.publicId,
      status,
      phase: this.phase(run.phase),
      completion:
        run.completion === 'COMPLETE' || run.completion === 'PARTIAL'
          ? run.completion
          : null,
      source: {
        resume: {
          id: run.resume.publicId,
          name: run.resume.name,
          isDefault: run.resume.isDefault,
        },
        resumeVersion: {
          id: run.resumeVersion.publicId,
          versionNo: run.resumeVersion.versionNo,
          isCurrent: run.resume.currentVersionId === run.resumeVersionId,
        },
        staleWarnings: sourceWarnings,
      },
      filters,
      filterOptions: {
        industries: industries.map((industry) => ({
          id: industry.publicId,
          name: industry.name,
        })),
      },
      coverage: this.coverage(run),
      stale: staleReasons.length > 0,
      staleReasons,
      createdAt: run.createdAt.toISOString(),
      startedAt: run.startedAt?.toISOString() ?? null,
      completedAt: run.completedAt?.toISOString() ?? null,
      error: run.errorCode
        ? {
            code: SAFE_CODES[run.errorCode]
              ? run.errorCode
              : 'RECOMMENDATION_FAILED',
            message,
          }
        : null,
      warnings: warnings(run.warnings),
    };
  }

  async listItems(
    userId: bigint,
    publicId: string,
    page = 1,
    limit = 20,
  ): Promise<CandidateRecommendationItemsResponse<PublicJobResponse>> {
    if (
      !Number.isSafeInteger(page) ||
      page < 1 ||
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      limit > 50
    )
      throw new BadRequestException('Invalid recommendation pagination');
    const run = await this.ownedRun(userId, publicId);
    const cached = await this.runs.listItems(run.id);
    const versions = await this.liveVersions(run, cached);
    const byId = new Map(versions.map((version) => [version.id, version]));
    const assessed = run.status === 'SUCCEEDED';
    const resume = assessed
      ? buildResumeRecommendationEvidence(run.resumeParseRun)
      : null;
    const visible = cached.flatMap<
      CandidateRecommendationItem<PublicJobResponse>
    >((item) => {
      const version = byId.get(item.jobVersionId);
      if (!version) return [];
      if (!assessed)
        return [
          {
            ...toPublicJobResponse(version.job, version),
            recommendation: {
              state: 'PROVISIONAL' as const,
              relevance: null,
              explanation: null,
              warnings: [],
            },
          },
        ];
      if (
        item.rank === null ||
        item.assessmentStatus !== 'SUCCEEDED' ||
        !resume
      )
        return [];
      const sources = this.pairSources(
        item,
        resume,
        run.resumeParseRun.publicId,
        version.publicId,
      );
      this.validateJobSource(sources.jobEvidence, version, item.jobSourceHash);
      const validated = this.assessment.validate(
        item.assessment,
        sources.request,
        resume,
        sources.jobEvidence,
      );
      if (
        !run.llmProfile ||
        !same(run.llmProfile, validated.assessment.profile) ||
        item.assessmentKey !== validated.assessmentKey
      )
        fail('PAIR_ASSESSMENT_INVALID_EVIDENCE');
      const recommendation = toPublicRecommendationAssessment(
        validated.assessment,
        sources.request,
      );
      return recommendation
        ? [{ ...toPublicJobResponse(version.job, version), recommendation }]
        : [];
    });
    return {
      runId: run.publicId,
      status: this.status(run.status),
      mode: assessed ? 'ASSESSED' : 'PROVISIONAL',
      items: visible.slice((page - 1) * limit, page * limit),
      pagination: {
        page,
        limit,
        total: visible.length,
        totalPages: visible.length ? Math.ceil(visible.length / limit) : 0,
      },
      coverage: this.coverage(run),
      warnings: warnings([
        ...warnings(run.warnings),
        ...(!assessed && run.status === 'FAILED'
          ? ['RECOMMENDATION_ASSESSMENT_UNAVAILABLE']
          : []),
      ]),
    };
  }

  async processQueuedRun(
    publicId: string,
    options: { finalAttempt?: boolean } = {},
  ): Promise<void> {
    let run = await this.runs.claim(publicId);
    if (!run || !run.claimToken) return;
    await this.realtime.recommendationChanged(publicId);
    const token = run.claimToken;
    const runId = run.id;
    const heartbeat = new RunHeartbeat(
      this.aiRunPolicy.heartbeatIntervalMs(),
      () => this.runs.heartbeat(runId, token),
      (error) =>
        this.logger.warn({
          event: 'recommendation_heartbeat_failed',
          runPublicId: publicId,
          errorName: error instanceof Error ? error.name : 'UnknownError',
          message:
            'Heartbeat write failed; ownership is re-verified by the next heartbeat and fenced final writes',
        }),
    );
    const requireClaim = (owned: boolean) => {
      if (!owned || heartbeat.lost) throw new LostClaim();
    };
    try {
      run = await this.workerSource(run);
      // A run queued before backend generation must never be judged under the new prompt.
      if (!hasCurrentGeneration(run.sourceManifest))
        fail('RECOMMENDATION_PIPELINE_SUPERSEDED');
      const resume = buildResumeRecommendationEvidence(run.resumeParseRun);
      if (resume.sourceHash !== run.sourceHash)
        fail('RECOMMENDATION_SOURCE_CHANGED');
      const frozen = this.manifest(run);
      if (run.phase === 'RETRIEVING') {
        const retrieved = await this.corpus.retrieve({
          parseRun: run.resumeParseRun,
          resumeEvidence: resume,
          query: this.query(
            run.candidateProfileId,
            this.readFilters(run.filters),
          ),
          manifest: frozen,
          onProgress: async (counts) => {
            requireClaim(
              await this.runs.checkpointIndexing(run!.id, token, counts),
            );
            await this.realtime.recommendationChanged(publicId);
          },
        });
        requireClaim(
          await this.runs.checkpointRetrieval(run.id, token, {
            items: retrieved.items.map((item) => ({
              jobVersionId: item.jobVersionId,
              jobSourceHash: item.jobSourceHash,
              inputHash: item.request.inputHash,
              retrievalSimilarity: item.retrievalSimilarity,
              sourceEvidence: json({
                request: item.request,
                jobEvidence: item.jobEvidence,
              }),
            })),
            eligibleTotal: retrieved.eligibleTotal,
            indexedTotal: retrieved.indexedTotal,
            embeddingProfile: retrieved.embeddingProfile
              ? json(retrieved.embeddingProfile)
              : undefined,
            sourceManifest: json({
              resumeEvidence: resume,
              resumeParseRunId: run.resumeParseRun.publicId,
              resumeVersionId: run.resumeVersion.publicId,
              generation: RECOMMENDATION_GENERATION_MARKER,
            }),
            warnings: warnings(retrieved.warnings),
          }),
        );
        await this.realtime.recommendationChanged(publicId);
        run = await this.workerSource(run);
      }
      let items = await this.runs.listItems(run.id);
      if (items.length === 0) {
        await this.workerSource(run);
        requireClaim(
          await this.runs.finalize(run.id, token, {
            status: 'SUCCEEDED',
            completion: 'COMPLETE',
            ranks: [],
            eligibleJobVersionIds: [],
            expiresAt: new Date(Date.now() + CACHE_MS),
          }),
        );
        await this.realtime.recommendationChanged(publicId);
        return;
      }
      // Only shortlisted immutable sources are loaded on retries, never the full index.
      const jobSources =
        await this.jobVersionsRepository.findFrozenRecommendationCorpusPage(
          items.map((item) => item.jobVersionId),
          null,
          50,
        );
      const jobs = new Map(jobSources.map((job) => [job.id, job]));
      const profileMetadata = await this.assessment
        .getProfile({ signal: heartbeat.signal }, true)
        .catch((error: unknown) => {
          if (heartbeat.lost) throw new LostClaim();
          if (MODEL_FATAL[safeCode(error)]) throw error;
          return null;
        });
      if (profileMetadata?.state === 'DISABLED') fail('LLM_DISABLED');
      const pinnedProfile: RecommendationLlmProfile | null =
        profileMetadata?.profile ?? null;
      if (
        pinnedProfile &&
        run.llmProfile &&
        !same(run.llmProfile, pinnedProfile)
      ) {
        requireClaim(
          await this.runs.resetAssessmentsForProfile(
            run.id,
            token,
            json(pinnedProfile),
          ),
        );
        items = await this.runs.listItems(run.id);
      } else if (pinnedProfile) {
        requireClaim(
          await this.runs.updateProfiles(run.id, token, {
            llmProfile: json(pinnedProfile),
          }),
        );
      }
      let assessmentUnavailable: string | null = null;
      for (const item of items) {
        if (heartbeat.lost) throw new LostClaim();
        if (item.assessmentStatus === 'FAILED') continue;
        const job = jobs.get(item.jobVersionId);
        if (!job) fail('RECOMMENDATION_CORPUS_CHANGED');
        try {
          const sources = this.pairSources(
            item,
            resume,
            run.resumeParseRun.publicId,
            job.publicId,
          );
          this.validateJobSource(sources.jobEvidence, job, item.jobSourceHash);
          // Without a concrete loaded profile there is no assessment identity.
          if (!pinnedProfile) fail('LLM_RUNTIME_LOADING');
          const key = recommendationAssessmentKey(
            item.inputHash,
            pinnedProfile,
          );
          const pair: CvJobAssessmentInput = {
            candidateProfileId: run.candidateProfileId,
            resumeId: run.resumeId,
            resumeVersionId: run.resumeVersionId,
            resumeParseRunId: run.resumeParseRunId,
            jobVersionId: item.jobVersionId,
            request: sources.request,
            resumeEvidence: resume,
            jobEvidence: sources.jobEvidence,
            expectedProfile: pinnedProfile,
          };
          let result: AssessmentResult | null = null;
          if (
            item.assessmentStatus === 'SUCCEEDED' &&
            item.assessmentKey === key
          ) {
            try {
              const validated = this.assessment.validate(
                item.assessment,
                sources.request,
                resume,
                sources.jobEvidence,
              );
              if (
                validated.assessmentKey === key &&
                same(validated.assessment.profile, pinnedProfile)
              )
                result = validated;
            } catch {
              /* A rejected checkpoint must never retain a positive judgment. */
            }
            // Fold the existing judgment into the durable pair cache; no inference.
            if (result)
              await this.pairAssessments.prepare(pair).catch(() => null);
          }
          if (!result) {
            // Cached pair judgments are still reused during a shared outage.
            result = assessmentUnavailable
              ? await this.pairAssessments.getCached(pair)
              : await this.pairAssessments.getOrAssess(pair, {
                  finalAttempt: !!options.finalAttempt,
                  signal: heartbeat.signal,
                });
          }
          if (!result) {
            requireClaim(
              await this.runs.checkpointAssessment(
                run.id,
                token,
                item.jobVersionId,
                {
                  assessmentStatus: 'FAILED',
                  errorCode: assessmentUnavailable ?? 'LLM_BUSY',
                },
              ),
            );
            await this.realtime.recommendationChanged(publicId);
            continue;
          }
          if (!same(pinnedProfile, result.assessment.profile)) {
            // Do not write a result produced by a different model into this attempt.
            fail('RECOMMENDATION_LLM_PROFILE_CHANGED');
          }
          requireClaim(
            await this.runs.checkpointAssessment(
              run.id,
              token,
              item.jobVersionId,
              {
                assessmentStatus: 'SUCCEEDED',
                assessmentKey: result.assessmentKey,
                relevance: result.relevance,
                assessment: json(result.assessment),
                selectedUnitManifest: json(result.assessment.context),
              },
            ),
          );
          await this.realtime.recommendationChanged(publicId);
        } catch (error) {
          if (error instanceof LostClaim) throw error;
          if (heartbeat.lost) throw new LostClaim();
          const code = safeCode(error);
          if (
            MODEL_FATAL[code] ||
            code === 'RECOMMENDATION_LLM_PROFILE_CHANGED'
          )
            throw error;
          if (RETRYABLE[code]) {
            if (!options.finalAttempt) throw error;
            assessmentUnavailable = code;
          }
          if (!PAIR_FAILURES[code] && !RETRYABLE[code]) throw error;
          requireClaim(
            await this.runs.checkpointAssessment(
              run.id,
              token,
              item.jobVersionId,
              { assessmentStatus: 'FAILED', errorCode: code },
            ),
          );
          await this.realtime.recommendationChanged(publicId);
        }
      }
      run = await this.workerSource(run);
      items = await this.runs.listItems(run.id);
      const valid = items.filter(
        (item) => item.assessmentStatus === 'SUCCEEDED',
      );
      const failed = items.filter((item) => item.assessmentStatus === 'FAILED');
      if (valid.length === 0) fail('RECOMMENDATION_ASSESSMENT_FAILED');
      const live = await this.liveVersions(run, items);
      const eligibleIds = new Set(live.map((job) => job.id));
      const published = new Map(
        frozen.map((entry) => [
          BigInt(entry.jobVersionId),
          Date.parse(entry.publishedAt),
        ]),
      );
      const ranked = valid
        .flatMap((item) => {
          const job = jobs.get(item.jobVersionId);
          if (!job) fail('RECOMMENDATION_CORPUS_CHANGED');
          const sources = this.pairSources(
            item,
            resume,
            run!.resumeParseRun.publicId,
            job.publicId,
          );
          const validated = this.assessment.validate(
            item.assessment,
            sources.request,
            resume,
            sources.jobEvidence,
          );
          if (
            !pinnedProfile ||
            !same(validated.assessment.profile, pinnedProfile) ||
            validated.assessmentKey !== item.assessmentKey
          )
            fail('RECOMMENDATION_LLM_PROFILE_CHANGED');
          const rank = rankAssessedRecommendation({
            jobVersionId: item.jobVersionId,
            publishedAt: published.get(item.jobVersionId) ?? 0,
            retrievalSimilarity: item.retrievalSimilarity,
            assessment: validated.assessment,
            requiredRequirementIds: new Set(
              sources.request.requirements
                .filter((unit) => unit.priority === 'REQUIRED')
                .map((unit) => unit.id),
            ),
          });
          return eligibleIds.has(item.jobVersionId) && rank.relevanceBand > 0
            ? [rank]
            : [];
        })
        .sort(compareAssessedRecommendations);
      // Ownership/opt-out is rechecked after all model and eligibility work, immediately before publication.
      await this.workerSource(run);
      requireClaim(
        await this.runs.finalize(run.id, token, {
          status: 'SUCCEEDED',
          completion: failed.length > 0 ? 'PARTIAL' : 'COMPLETE',
          ranks: ranked.map((item, index) => ({
            jobVersionId: item.jobVersionId,
            rank: index + 1,
          })),
          eligibleJobVersionIds: [...eligibleIds],
          expiresAt: new Date(Date.now() + CACHE_MS),
          warnings: warnings([
            ...warnings(run.warnings),
            ...(failed.length ? ['RECOMMENDATION_PARTIAL_ASSESSMENT'] : []),
          ]),
        }),
      );
      await this.realtime.recommendationChanged(publicId);
    } catch (error) {
      if (error instanceof LostClaim || heartbeat.lost) return;
      const code = safeCode(error);
      if (RETRYABLE[code] && !options.finalAttempt) {
        requireClaim(
          await this.runs.markRetryPending(run.id, token, {
            errorCode: code,
            errorMessage: message,
          }),
        );
        await this.realtime.recommendationChanged(publicId);
        throw new QueuedWorkloadError(code, message, true);
      }
      requireClaim(
        await this.runs.finalize(run.id, token, {
          status: 'FAILED',
          ranks: [],
          errorCode: code,
          errorMessage: message,
          warnings: warnings([
            ...warnings(run.warnings),
            'RECOMMENDATION_ASSESSMENT_UNAVAILABLE',
          ]),
        }),
      );
      await this.realtime.recommendationChanged(publicId);
    } finally {
      heartbeat.stop();
    }
  }

  private normalizeFilters(input: RecommendationGenerationInput): Filters {
    const allowed: Record<string, true> = {
      resumeVersionId: true,
      employmentType: true,
      workplaceType: true,
      locationId: true,
      industryId: true,
    };
    if (Object.keys(input).some((key) => !allowed[key]))
      throw new BadRequestException(
        'Unsupported recommendation generation input',
      );
    return {
      employmentType: input.employmentType?.trim().toUpperCase() || null,
      workplaceType: input.workplaceType?.trim().toUpperCase() || null,
      locationId: input.locationId?.trim() || null,
      industryId: [
        ...new Set(
          (input.industryId ?? []).map((id) => id.trim()).filter(Boolean),
        ),
      ].sort(),
    };
  }
  private readFilters(value: unknown): Filters {
    return this.normalizeFilters(value as RecommendationGenerationInput);
  }
  private query(candidateProfileId: bigint, filters: Filters) {
    return {
      candidateProfileId,
      employmentType: filters.employmentType ?? undefined,
      workplaceType: filters.workplaceType ?? undefined,
      locationId: filters.locationId ?? undefined,
      industryId: filters.industryId,
      now: new Date(),
    };
  }
  private assertOptIn(candidate: { recommendationsOptOut: boolean | null }) {
    if (candidate.recommendationsOptOut)
      throw new ForbiddenException({
        code: 'RECOMMENDATIONS_OPTED_OUT',
        message: 'Job recommendations are disabled in your preferences.',
      });
  }
  private async candidate(userId: bigint) {
    const candidate = await this.candidatesService.getMyProfile(userId);
    this.assertOptIn(candidate);
    return candidate;
  }
  private async resolveSource(
    candidateId: bigint,
    publicVersionId?: string,
    tx?: Prisma.TransactionClient,
  ) {
    if (publicVersionId) {
      const version =
        await this.resumeVersionsRepository.findOwnedByPublicIdForCandidate(
          publicVersionId.trim(),
          candidateId,
          tx,
        );
      if (!version) throw new NotFoundException('Resume version not found');
      return { resume: version.resume, version };
    }
    const resume = await this.resumesRepository.findDefaultActive(
      candidateId,
      tx,
    );
    if (!resume?.currentVersionId)
      throw new BadRequestException({
        code: 'RECOMMENDATION_RESUME_REQUIRED',
        message: 'Set a default resume before requesting recommendations.',
      });
    const version = await this.resumeVersionsRepository.findById(
      resume.currentVersionId,
      tx,
    );
    if (!version || version.resumeId !== resume.id)
      throw new BadRequestException('Default resume version is unavailable');
    return { resume, version };
  }
  private assertSource(run: Run) {
    if (
      run.resume.deletedAt ||
      run.resume.candidateProfileId !== run.candidateProfileId ||
      run.resumeVersion.resumeId !== run.resumeId ||
      run.resumeParseRun.resumeVersionId !== run.resumeVersionId ||
      run.resumeParseRun.status !== 'SUCCEEDED'
    )
      throw new NotFoundException('Recommendation source not found');
  }
  private async ownedRun(userId: bigint, publicId: string) {
    const candidate = await this.candidate(userId);
    const run = await this.runs.findOwned(publicId, candidate.id);
    if (!run) throw new NotFoundException('Recommendation run not found');
    this.assertOptIn(run.candidateProfile);
    this.assertSource(run);
    return run;
  }
  private async workerSource(run: Run): Promise<Run> {
    const current = await this.runs.findByPublicId(run.publicId);
    if (!current || current.candidateProfileId !== run.candidateProfileId)
      fail('RECOMMENDATION_SOURCE_UNAVAILABLE');
    if (current.candidateProfile.recommendationsOptOut)
      fail('RECOMMENDATIONS_OPTED_OUT');
    try {
      this.assertSource(current);
    } catch {
      fail('RECOMMENDATION_SOURCE_UNAVAILABLE');
    }
    if (
      current.claimToken !== run.claimToken ||
      current.status !== 'PROCESSING'
    )
      throw new LostClaim();
    return current;
  }
  private canReuseSuccess(
    run: Run,
    llm: RecommendationProfileResponse | null,
    embedding: EmbeddingProfileIdentity | null,
  ) {
    if (
      run.expiresAt <= new Date() ||
      run.policyVersion !== RECOMMENDATION_POLICY_VERSION
    )
      return false;
    // An empty eligible corpus contains no model judgments to verify or invalidate.
    if (run.eligibleTotal === 0 && run.retrievedTotal === 0) return true;
    return (
      llm?.state === 'READY' &&
      !!llm.profile &&
      !!embedding &&
      embedding.device !== 'auto' &&
      embedding.dtype !== 'auto' &&
      !!run.llmProfile &&
      !!run.embeddingProfile &&
      same(llm.profile, run.llmProfile) &&
      same(embedding, run.embeddingProfile)
    );
  }
  private coverage(run: Run) {
    return {
      eligibleTotal: run.eligibleTotal,
      indexedTotal: run.indexedTotal,
      retrievedTotal: run.retrievedTotal,
      assessedTotal: run.assessedTotal,
      assessmentFailedTotal: run.assessmentFailedTotal,
      rankedTotal: run.rankedTotal,
      truncated: run.indexedTotal > run.retrievedTotal,
    };
  }
  private status(value: string): CandidateRecommendationRunView['status'] {
    if (
      value === 'PENDING' ||
      value === 'PROCESSING' ||
      value === 'SUCCEEDED' ||
      value === 'FAILED'
    )
      return value;
    fail('RECOMMENDATION_FAILED');
  }
  private phase(value: string): CandidateRecommendationRunView['phase'] {
    if (value === 'RETRIEVING' || value === 'ASSESSING' || value === 'COMPLETE')
      return value;
    fail('RECOMMENDATION_FAILED');
  }
  private manifest(run: Run): RecommendationCorpusManifestEntry[] {
    if (
      !Array.isArray(run.corpusManifest) ||
      !same(
        run.corpusManifest,
        run.corpusManifest.filter(
          (entry) =>
            entry &&
            typeof entry === 'object' &&
            !Array.isArray(entry) &&
            typeof entry.jobVersionId === 'string' &&
            /^[1-9]\d*$/.test(entry.jobVersionId) &&
            typeof entry.jobVersionPublicId === 'string' &&
            typeof entry.sourceHash === 'string' &&
            /^[a-f0-9]{64}$/.test(entry.sourceHash) &&
            typeof entry.publishedAt === 'string' &&
            Number.isFinite(Date.parse(entry.publishedAt)),
        ),
      ) ||
      recommendationHash(run.corpusManifest) !== run.corpusHash
    )
      fail('RECOMMENDATION_CORPUS_INVALID');
    return run.corpusManifest as unknown as RecommendationCorpusManifestEntry[];
  }
  private pairSources(
    item: Item,
    resume: RecommendationEvidenceDocument,
    parseId: string,
    jobId: string,
  ): PairSources {
    const value = item.sourceEvidence as unknown as PairSources;
    if (
      !value?.request ||
      !value.jobEvidence?.units ||
      !value.jobEvidence.requirements ||
      !value.jobEvidence.spans ||
      value.request.inputHash !== item.inputHash ||
      !same(
        value.request,
        buildRecommendationPairRequest(
          parseId,
          jobId,
          resume,
          value.jobEvidence,
        ),
      )
    )
      fail('PAIR_ASSESSMENT_INVALID_EVIDENCE');
    return value;
  }
  private validateJobSource(
    document: RecommendationEvidenceDocument,
    version: {
      title: string;
      summary: string | null;
      description: string;
      responsibilities: string | null;
      requirements: string | readonly string[] | null;
    },
    expectedHash: string,
  ) {
    const job = {
      ...version,
      requirements:
        typeof version.requirements === 'string' ||
        version.requirements === null
          ? version.requirements
          : joinLines(version.requirements),
    };
    const hash = recommendationHash({
      title: job.title,
      summary: job.summary,
      description: job.description,
      responsibilities: job.responsibilities,
      requirements: job.requirements,
    });
    if (hash !== expectedHash || document.sourceHash !== hash)
      fail('RECOMMENDATION_CORPUS_CHANGED');
    for (const unit of document.units) {
      const span = document.spans[unit.id];
      if (!span || span.sourceField === 'rawText')
        fail('PAIR_ASSESSMENT_INVALID_EVIDENCE');
      const text = (job[span.sourceField] ?? '').replace(/\r\n?/g, '\n');
      if (
        text.slice(span.start, span.end) !== span.original ||
        sanitizeRecommendationText(text).slice(span.start, span.end) !==
          span.sanitized ||
        span.sanitized !== unit.text
      )
        fail('PAIR_ASSESSMENT_INVALID_EVIDENCE');
    }
  }
  private liveVersions(run: Run, items: Item[]) {
    return this.jobVersionsRepository.findCandidateRecommendationVersions({
      ...this.query(run.candidateProfileId, this.readFilters(run.filters)),
      versionIds: items.map((item) => item.jobVersionId),
      take: 50,
    });
  }
}
