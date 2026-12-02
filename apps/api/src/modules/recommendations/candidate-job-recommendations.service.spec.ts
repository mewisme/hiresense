import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from '@jest/globals';
import { joinLines } from '../../common/utils/lines';
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import type {
  RecommendationPairAssessmentRequest,
  RecommendationPairAssessmentResponse,
  RecommendationProfileResponse,
} from '@hiresense/types';
import { AiClientError } from '../../infrastructure/ai/ai-client.error';
import type { ConfigService } from '@nestjs/config';
import type { AiInferenceService } from '../../infrastructure/ai/ai-inference.service';
import type { AiRunPolicyService } from '../../infrastructure/ai/ai-run-policy.service';
import { recommendationHash } from '../../infrastructure/ai/recommendation-validation';
import type { EmbeddingPersistenceService } from '../../infrastructure/embeddings/embedding-persistence.service';
import type { AsyncJobQueueService } from '../../infrastructure/queue/async-job-queue.service';
import type { DomainRealtimePublisher } from '../../infrastructure/realtime/domain-realtime.publisher';
import type { CandidatesService } from '../candidates/candidates.service';
import type { IndustriesRepository } from '../companies/repositories/industries.repository';
import type { JobVersionsRepository } from '../jobs/repositories/job-versions.repository';
import type { ResumeParseRunsRepository } from '../resume-parsing/repositories/resume-parse-runs.repository';
import type { ResumeVersionsRepository } from '../resumes/repositories/resume-versions.repository';
import type { ResumesRepository } from '../resumes/repositories/resumes.repository';
import type { CandidateJobRecommendationRunsRepository } from './candidate-job-recommendation-runs.repository';
import { CandidateJobRecommendationsService } from './candidate-job-recommendations.service';
import type { RecommendationRequirementVerifier } from './recommendation-requirement-verifier.service';
import type {
  CvJobAssessmentInput,
  CvJobAssessmentService,
} from '../matching/assessments/cv-job-assessment.service';
import {
  recommendationAssessmentKey,
  RecommendationAssessmentService,
} from './recommendation-assessment.service';
import type { RecommendationCorpusService } from './recommendation-corpus.service';
import {
  buildJobRecommendationEvidence,
  buildRecommendationPairRequest,
  type RecommendationEvidenceDocument,
} from './recommendation-evidence';

type Row = Record<string, any>;

/** Recommendation sources carry multi-line fields as text, not line lists. */
function jobSource<T extends { requirements: readonly string[] }>(job: T) {
  return { ...job, requirements: joinLines(job.requirements) };
}

function harness(jobCount = 1) {
  const candidate = { id: 1n, userId: 10n, recommendationsOptOut: false };
  const resume = {
    id: 2n,
    publicId: 'Resume000001',
    name: 'Owned source',
    isDefault: true,
    currentVersionId: 3n,
    candidateProfileId: 1n,
    deletedAt: null,
  };
  const version = {
    id: 3n,
    publicId: 'Version00001',
    versionNo: 1,
    resumeId: 2n,
  };
  let parse: Row | null = {
    id: 4n,
    publicId: 'ParseRun0001',
    resumeVersionId: 3n,
    status: 'SUCCEEDED',
    rawText: 'Backend Engineer\nBuild reliable APIs.',
    rawOutput: {},
  };
  const jobs = Array.from({ length: jobCount }, (_, index) => ({
    id: BigInt(20 + index),
    publicId: `JobVer00000${index}`,
    versionNo: 1,
    title: 'Backend Engineer',
    summary: null,
    description: 'Build reliable services.',
    responsibilities: 'Build APIs.',
    requirements: [],
    benefits: [],
    publishedAt: new Date('2026-01-01T00:00:00Z'),
    applicationDeadline: null,
    employmentType: 'FULL_TIME',
    workplaceType: 'REMOTE',
    experienceMinMonths: null,
    experienceMaxMonths: null,
    educationMinDegree: null,
    salaryMin: null,
    salaryMax: null,
    salaryCurrency: null,
    seniorityLevel: null,
    seniorityLabel: null,
    openings: null,
    genderRequirement: null,
    ageMin: null,
    ageMax: null,
    requirementTags: [],
    salaryNegotiable: false,
    salaryPeriod: null,
    salaryBasis: null,
    workingTime: [],
    howToApply: [],
    managementExperienceMonths: null,
    locations: [],
    skills: [],
    categories: [],
    industries: [],
    benefitTags: [],
    job: {
      publicId: `Job00000000${index}`,
      slug: `job-${index}`,
      status: 'PUBLISHED',
      firstPublishedAt: new Date('2026-01-01T00:00:00Z'),
      company: {
        publicId: 'Company00001',
        name: 'Source company',
        slug: 'company',
        description: null,
        websiteUrl: null,
        headquartersAddress: null,
        logoFileObjectId: null,
        logoFile: null,
      },
    },
  }));
  const profile = {
    provider: 'fake',
    model: 'boundary-only',
    revision: 'a'.repeat(64),
    device: 'cpu',
    dtype: 'float32',
    configHash: 'b'.repeat(64),
    promptVersion: 'recommendation-pair-v8',
    schemaVersion: '1',
    maxContextLength: 8192,
    maxNewTokens: 3072,
    temperature: 0 as const,
  };
  const embedding = {
    provider: 'fake',
    model: 'boundary-only',
    revision: 'c'.repeat(64),
    device: 'cpu',
    dtype: 'float32',
    configHash: 'd'.repeat(64),
    outputDimension: 1024,
    maxLength: 8192,
    normalized: true,
  };
  const state = {
    candidate,
    resume,
    version,
    jobs,
    profile,
    embedding,
    rows: [] as Row[],
    items: [] as Row[],
    queued: [] as string[],
    generations: [] as string[],
    indexing: 0,
    visibleIds: new Set(jobs.map((job) => job.id)),
    metadataUnavailable: false,
    queueUnavailable: false,
    llmState: 'READY',
    relevance: 'DIRECT' as 'DIRECT' | 'UNRELATED' | 'UNKNOWN',
    generationError: null as
      ((input: RecommendationPairAssessmentRequest) => string | null) | null,
    afterGeneration: null as (() => void) | null,
    get parse() {
      return parse;
    },
    set parse(value: Row | null) {
      parse = value;
    },
    manifest: jobs.map((job) => ({
      jobVersionId: job.id.toString(),
      jobVersionPublicId: job.publicId,
      publishedAt: job.publishedAt.toISOString(),
      sourceHash: buildJobRecommendationEvidence(jobSource(job)).sourceHash,
    })),
  };
  const snapshot = (row: Row | undefined) =>
    row
      ? {
          ...row,
          candidateProfile: candidate,
          resume,
          resumeVersion: version,
          resumeParseRun: parse,
        }
      : null;
  const counts = (row: Row) => {
    const items = state.items.filter((item) => item.runId === row.id);
    row.assessedTotal = items.filter(
      (item) => item.assessmentStatus === 'SUCCEEDED',
    ).length;
    row.assessmentFailedTotal = items.filter(
      (item) => item.assessmentStatus === 'FAILED',
    ).length;
  };
  const owned = (id: bigint, token: string) =>
    state.rows.find(
      (row) =>
        row.id === id &&
        row.claimToken === token &&
        row.status === 'PROCESSING',
    );
  let serial = Promise.resolve();
  const runs = {
    async prepare(_id: bigint, callback: (tx: unknown) => Promise<unknown>) {
      const next = serial.then(() =>
        callback({ candidateProfile: { findUnique: async () => candidate } }),
      );
      serial = next.then(
        () => undefined,
        () => undefined,
      );
      return next;
    },
    async create(input: Row) {
      const row = {
        ...input,
        id: BigInt(state.rows.length + 1),
        publicId: `RecoRun${String(state.rows.length + 1).padStart(5, '0')}`,
        status: 'PENDING',
        phase: 'RETRIEVING',
        completion: null,
        createdAt: new Date(),
        startedAt: null,
        completedAt: null,
        heartbeatAt: null,
        claimToken: null,
        indexedTotal: 0,
        retrievedTotal: 0,
        assessedTotal: 0,
        assessmentFailedTotal: 0,
        rankedTotal: 0,
        errorCode: null,
        errorMessage: null,
        embeddingProfile: null,
        llmProfile: null,
      };
      state.rows.push(row);
      return row;
    },
    async findReusable(candidateId: bigint, hash: string) {
      return snapshot(
        [...state.rows]
          .reverse()
          .find(
            (row) =>
              row.candidateProfileId === candidateId &&
              row.requestHash === hash &&
              (['PENDING', 'PROCESSING'].includes(row.status) ||
                (row.status === 'SUCCEEDED' && row.expiresAt > new Date())),
          ),
      );
    },
    async findNonTerminal(candidateId: bigint) {
      const row = [...state.rows]
        .reverse()
        .find(
          (entry) =>
            entry.candidateProfileId === candidateId &&
            ['PENDING', 'PROCESSING'].includes(entry.status),
        );
      return row ? { id: row.id, publicId: row.publicId } : null;
    },
    async findOwned(id: string, candidateId: bigint) {
      return snapshot(
        state.rows.find(
          (row) =>
            row.publicId === id && row.candidateProfileId === candidateId,
        ),
      );
    },
    async findByPublicId(id: string) {
      return snapshot(state.rows.find((row) => row.publicId === id));
    },
    async claim(id: string) {
      const row = state.rows.find(
        (entry) => entry.publicId === id && entry.status === 'PENDING',
      );
      if (!row) return null;
      Object.assign(row, {
        status: 'PROCESSING',
        claimToken: randomUUID(),
        startedAt: new Date(),
        errorCode: null,
      });
      return snapshot(row);
    },
    async heartbeat(id: bigint, token: string) {
      return !!owned(id, token);
    },
    async checkpointIndexing(id: bigint, token: string, value: Row) {
      const row = owned(id, token);
      if (!row) return false;
      Object.assign(row, value);
      return true;
    },
    async checkpointRetrieval(id: bigint, token: string, value: Row) {
      const row = owned(id, token);
      if (!row) return false;
      state.items = state.items.filter((item) => item.runId !== id);
      state.items.push(
        ...value.items.map((item: Row) => ({
          ...item,
          id: BigInt(state.items.length + 1),
          runId: id,
          assessmentStatus: 'PENDING',
          rank: null,
          assessment: null,
          assessmentKey: null,
        })),
      );
      Object.assign(row, {
        ...value,
        phase: 'ASSESSING',
        retrievedTotal: value.items.length,
      });
      delete row.items;
      return true;
    },
    async listItems(id: bigint) {
      return state.items
        .filter((item) => item.runId === id)
        .map((item) => ({ ...item }))
        .sort(
          (a, b) =>
            (a.rank ?? 100) - (b.rank ?? 100) ||
            b.retrievalSimilarity - a.retrievalSimilarity,
        );
    },
    async updateProfiles(id: bigint, token: string, value: Row) {
      const row = owned(id, token);
      if (!row) return false;
      Object.assign(row, value);
      return true;
    },
    async resetAssessmentsForProfile(
      id: bigint,
      token: string,
      llmProfile: Row,
    ) {
      const row = owned(id, token);
      if (!row) return false;
      for (const item of state.items.filter((item) => item.runId === id))
        Object.assign(item, {
          assessmentStatus: 'PENDING',
          assessment: null,
          assessmentKey: null,
          rank: null,
          relevance: null,
        });
      Object.assign(row, {
        llmProfile,
        assessedTotal: 0,
        assessmentFailedTotal: 0,
        rankedTotal: 0,
        phase: 'ASSESSING',
      });
      return true;
    },
    async findSuccessfulAssessment(candidateId: bigint, key: string) {
      return (
        state.items.find(
          (item) =>
            item.assessmentStatus === 'SUCCEEDED' &&
            item.assessmentKey === key &&
            state.rows.find((row) => row.id === item.runId)
              ?.candidateProfileId === candidateId,
        ) ?? null
      );
    },
    async checkpointAssessment(
      id: bigint,
      token: string,
      jobVersionId: bigint,
      value: Row,
    ) {
      const row = owned(id, token);
      if (!row) return false;
      Object.assign(
        state.items.find(
          (item) => item.runId === id && item.jobVersionId === jobVersionId,
        )!,
        value,
      );
      counts(row);
      return true;
    },
    async markRetryPending(id: bigint, token: string, value: Row) {
      const row = owned(id, token);
      if (!row) return false;
      Object.assign(row, value, { status: 'PENDING', claimToken: null });
      return true;
    },
    async finalize(id: bigint, token: string, value: Row) {
      const row = owned(id, token);
      if (!row) return false;
      for (const item of state.items.filter((item) => item.runId === id))
        item.rank =
          value.ranks.find(
            (rank: Row) => rank.jobVersionId === item.jobVersionId,
          )?.rank ?? null;
      Object.assign(row, value, {
        phase: 'COMPLETE',
        completedAt: new Date(),
        claimToken: null,
        rankedTotal: value.ranks.length,
        completion: value.status === 'SUCCEEDED' ? value.completion : null,
      });
      counts(row);
      return true;
    },
  };
  /** Stands in for the model behind the assessment service; no provider protocol is involved. */
  const model = {
    async profile() {
      if (state.metadataUnavailable)
        throw new AiClientError('AI_UNAVAILABLE', 'Unavailable');
      return {
        state: state.llmState,
        configuredFingerprint: 'e'.repeat(64),
        profile: state.llmState === 'READY' ? state.profile : null,
      };
    },
    async assess(
      input: RecommendationPairAssessmentRequest,
    ): Promise<RecommendationPairAssessmentResponse> {
      state.generations.push(input.jobVersionId);
      const code = state.generationError?.(input);
      if (code) throw new AiClientError(code, 'Unavailable');
      const citations =
        state.relevance === 'UNKNOWN'
          ? []
          : [
              {
                source: 'RESUME' as const,
                unitId: input.resumeEvidence[0]!.id,
                quote: input.resumeEvidence[0]!.text,
              },
              {
                source: 'JOB' as const,
                unitId: input.jobEvidence[0]!.id,
                quote: input.jobEvidence[0]!.text,
              },
            ];
      const result: RecommendationPairAssessmentResponse = {
        version: '1',
        resumeParseRunId: input.resumeParseRunId,
        jobVersionId: input.jobVersionId,
        inputHash: input.inputHash,
        profile: { ...state.profile },
        role: { status: state.relevance, citations },
        responsibilities: { status: state.relevance, citations },
        domain: { status: 'UNKNOWN', citations: [] },
        requirements: [],
        context: {
          omittedResumeUnits:
            input.sourceCoverage.totalResumeUnits - input.resumeEvidence.length,
          omittedJobUnits:
            input.sourceCoverage.totalJobUnits - input.jobEvidence.length,
          omittedRequirements: 0,
          selectedResumeUnitIds: input.resumeEvidence.map((unit) => unit.id),
          selectedJobUnitIds: input.jobEvidence.map((unit) => unit.id),
          selectedRequirementIds: [],
        },
        warnings: [],
      };
      state.afterGeneration?.();
      return result;
    },
  };
  const corpus = {
    async getManifest() {
      return {
        entries: state.manifest,
        corpusHash: recommendationHash(state.manifest),
      };
    },
    async retrieve(input: Row) {
      state.indexing++;
      const items = jobs
        .filter((job) =>
          state.manifest.some(
            (entry) => entry.jobVersionId === job.id.toString(),
          ),
        )
        .map((job, index) => {
          const jobEvidence = buildJobRecommendationEvidence(jobSource(job));
          return {
            jobVersionId: job.id,
            jobVersionPublicId: job.publicId,
            publishedAt: job.publishedAt.getTime(),
            retrievalSimilarity: 0.9 - index * 0.1,
            jobSourceHash: jobEvidence.sourceHash,
            jobEvidence,
            request: buildRecommendationPairRequest(
              input.parseRun.publicId,
              job.publicId,
              input.resumeEvidence,
              jobEvidence,
            ),
          };
        });
      await input.onProgress?.({
        eligibleTotal: items.length,
        indexedTotal: items.length,
      });
      return {
        items,
        eligibleTotal: items.length,
        indexedTotal: items.length,
        retrievedTotal: items.length,
        embeddingProfile: items.length ? embedding : null,
        warnings: [],
      };
    },
  };
  const assessmentService: RecommendationAssessmentService = Object.assign(
    new RecommendationAssessmentService(
      {} as AiInferenceService,
      {} as ConfigService,
      { identity: null } as RecommendationRequirementVerifier,
    ),
    {
      // Inference is faked at the profile/assess boundary; validate() stays the real gate.
      getProfile: async () =>
        (await model.profile()) as RecommendationProfileResponse,
      assess: async (
        input: RecommendationPairAssessmentRequest,
        resumeEvidence: RecommendationEvidenceDocument,
        jobEvidence: RecommendationEvidenceDocument,
      ) =>
        assessmentService.validate(
          await model.assess(input),
          input,
          resumeEvidence,
          jobEvidence,
        ),
    },
  );
  /** Records the persisted run status at the instant each hint is published. */
  const realtime = {
    statuses: [] as Array<string | undefined>,
    recommendationChanged: async (): Promise<void> => {
      realtime.statuses.push(state.rows[0]?.status);
    },
  };
  /** In-memory stand-in for the durable pair gateway: cache, checkpoints, then the engine. */
  const pairCache = new Map<string, RecommendationPairAssessmentResponse>();
  const pairLookup = async (input: CvJobAssessmentInput) => {
    const key = recommendationAssessmentKey(
      input.request.inputHash,
      input.expectedProfile,
    );
    const cached =
      pairCache.get(key) ??
      (await runs.findSuccessfulAssessment(input.candidateProfileId, key))
        ?.assessment;
    if (!cached) return null;
    try {
      const validated = assessmentService.validate(
        cached,
        input.request,
        input.resumeEvidence,
        input.jobEvidence,
      );
      return validated.assessmentKey === key &&
        recommendationHash(validated.assessment.profile) ===
          recommendationHash(input.expectedProfile)
        ? validated
        : null;
    } catch {
      return null;
    }
  };
  const pairAssessments = {
    prepare: async () => null,
    getCached: pairLookup,
    getOrAssess: async (input: CvJobAssessmentInput) => {
      const hit = await pairLookup(input);
      if (hit) return hit;
      const result = await assessmentService.assess(
        input.request,
        input.resumeEvidence,
        input.jobEvidence,
      );
      pairCache.set(result.assessmentKey, result.assessment);
      return result;
    },
  };
  const service = new CandidateJobRecommendationsService(
    {
      getMyProfile: async (userId: bigint) =>
        userId === 10n ? candidate : { ...candidate, id: 9n, userId },
    } as unknown as CandidatesService,
    {
      findDefaultActive: async (candidateId: bigint) =>
        candidateId === candidate.id ? resume : null,
    } as unknown as ResumesRepository,
    {
      findById: async () => version,
      findOwnedByPublicIdForCandidate: async (
        id: string,
        candidateId: bigint,
      ) =>
        id === version.publicId &&
        candidateId === candidate.id &&
        !resume.deletedAt
          ? { ...version, resume }
          : null,
    } as unknown as ResumeVersionsRepository,
    {
      findLatestByResumeVersionId: async () => parse,
      findLatestSucceededByResumeVersionId: async () => parse,
    } as unknown as ResumeParseRunsRepository,
    {
      findFrozenRecommendationCorpusPage: async () => jobs.map(jobSource),
      findCandidateRecommendationVersions: async (query: Row) =>
        jobs.filter(
          (job) =>
            state.visibleIds.has(job.id) && query.versionIds.includes(job.id),
        ),
    } as unknown as JobVersionsRepository,
    { findAllActive: async () => [] } as unknown as IndustriesRepository,
    runs as unknown as CandidateJobRecommendationRunsRepository,
    corpus as unknown as RecommendationCorpusService,
    assessmentService,
    {
      getProfile: async () => {
        if (state.metadataUnavailable)
          throw new AiClientError('AI_UNAVAILABLE', 'Unavailable');
        return state.embedding;
      },
    } as unknown as EmbeddingPersistenceService,
    {
      enqueueCandidateJobRecommendations: async (id: string) => {
        if (state.queueUnavailable) throw new Error('Queue offline');
        state.queued.push(id);
      },
    } as unknown as AsyncJobQueueService,
    realtime as unknown as DomainRealtimePublisher,
    pairAssessments as unknown as CvJobAssessmentService,
    { heartbeatIntervalMs: () => 10_000 } as unknown as AiRunPolicyService,
  );
  return { state, service, realtime };
}

describe('CandidateJobRecommendationsService durable behavior', () => {
  it('rejects foreign sources/runs and opt-out without exposing a nullable fake source', async () => {
    const { state, service } = harness();
    await expect(
      service.createRun(10n, { resumeVersionId: 'Foreign00001' }),
    ).rejects.toBeInstanceOf(NotFoundException);
    const created = await service.createRun(10n, {});
    await expect(service.getRun(20n, created.run.id)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    state.candidate.recommendationsOptOut = true;
    await expect(service.getRun(10n, created.run.id)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(service.listItems(10n, created.run.id)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(service.createRun(10n, {})).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });
  it('requires a successful parse with actual source text', async () => {
    const { state, service } = harness();
    state.parse = null;
    await expect(service.createRun(10n, {})).rejects.toBeInstanceOf(
      BadRequestException,
    );
    state.parse = { id: 4n, rawText: null };
    await expect(service.createRun(10n, {})).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(state.rows).toEqual([]);
  });
  it('deduplicates normalized generation while leaving inference/indexing to the worker', async () => {
    const { state, service } = harness();
    const first = await service.createRun(10n, {
      employmentType: ' full_time ',
      workplaceType: 'remote',
      industryId: ['Industry0002', 'Industry0001', 'Industry0002'],
    });
    const second = await service.createRun(10n, {
      employmentType: 'FULL_TIME',
      workplaceType: 'REMOTE',
      industryId: ['Industry0001', 'Industry0002'],
    });
    expect(second).toMatchObject({
      reused: true,
      run: { id: first.run.id, status: 'PENDING' },
    });
    expect(state.rows).toHaveLength(1);
    expect(state.indexing).toBe(0);
    expect(state.generations).toEqual([]);
    expect(first.run.coverage.eligibleTotal).toBe(1);
  });
  it('rejects a different request while another run of the candidate is still non-terminal', async () => {
    const { state, service } = harness();
    const first = await service.createRun(10n, {});
    await expect(
      service.createRun(10n, { employmentType: 'FULL_TIME' }),
    ).rejects.toMatchObject({
      status: 409,
      response: {
        code: 'RECOMMENDATION_RUN_IN_PROGRESS',
        runId: first.run.id,
      },
    });
    expect(state.rows).toHaveLength(1);
    await service.processQueuedRun(first.run.id);
    const next = await service.createRun(10n, { employmentType: 'FULL_TIME' });
    expect(next.reused).toBe(false);
    expect(state.rows).toHaveLength(2);
  });
  it('keeps committed pending work recoverable when enqueue fails', async () => {
    const { state, service } = harness();
    state.queueUnavailable = true;
    await expect(service.createRun(10n, {})).rejects.toThrow();
    expect(state.rows).toHaveLength(1);
    expect(state.rows[0]!.status).toBe('PENDING');
    state.queueUnavailable = false;
    expect((await service.createRun(10n, {})).reused).toBe(true);
  });
  it('reuses completed work only with the same current resolved identities', async () => {
    const { state, service } = harness();
    const created = await service.createRun(10n, {});
    await service.processQueuedRun(created.run.id);
    expect((await service.createRun(10n, {})).run.id).toBe(created.run.id);
    state.profile.revision = 'f'.repeat(64);
    const changed = await service.createRun(10n, {});
    expect(changed.reused).toBe(false);
    expect(changed.run.id).not.toBe(created.run.id);
    expect(state.generations).toHaveLength(1);
  });
  it('does not verify an assessed cache when model metadata is unavailable', async () => {
    const { state, service } = harness();
    const created = await service.createRun(10n, {});
    await service.processQueuedRun(created.run.id);
    state.metadataUnavailable = true;
    expect((await service.createRun(10n, {})).reused).toBe(false);
  });
  it('invalidates source and complete corpus identities, not just the shortlist', async () => {
    const { state, service } = harness();
    const first = await service.createRun(10n, {});
    state.parse!.rawText += '\nOperate production services.';
    state.rows[0]!.status = 'FAILED';
    const sourceChanged = await service.createRun(10n, {});
    expect(sourceChanged.run.id).not.toBe(first.run.id);
    state.manifest = [
      ...state.manifest,
      {
        jobVersionId: '999',
        jobVersionPublicId: 'AnotherJob01',
        sourceHash: 'f'.repeat(64),
        publishedAt: new Date().toISOString(),
      },
    ];
    state.rows.at(-1)!.status = 'FAILED';
    const corpusChanged = await service.createRun(10n, {});
    expect(corpusChanged.run.id).not.toBe(sourceChanged.run.id);
    expect((await service.getRun(10n, first.run.id)).stale).toBe(true);
  });
  it('serves the whole provisional shortlist through retries and switches atomically on success', async () => {
    const { state, service } = harness(2);
    const created = await service.createRun(10n, {});
    state.generationError = (input) =>
      input.jobVersionId === state.jobs[1]!.publicId ? 'LLM_BUSY' : null;
    await expect(
      service.processQueuedRun(created.run.id),
    ).rejects.toMatchObject({ code: 'LLM_BUSY', retryable: true });
    const preliminary = await service.listItems(10n, created.run.id);
    expect(preliminary).toMatchObject({
      mode: 'PROVISIONAL',
      pagination: { total: 2 },
    });
    expect(
      preliminary.items.every(
        (item) => item.recommendation.state === 'PROVISIONAL',
      ),
    ).toBe(true);
    state.generationError = null;
    await service.processQueuedRun(created.run.id);
    const final = await service.listItems(10n, created.run.id);
    expect(final).toMatchObject({ mode: 'ASSESSED', pagination: { total: 2 } });
    expect(state.indexing).toBe(1);
    expect(
      state.generations.filter((id) => id === state.jobs[0]!.publicId),
    ).toHaveLength(1);
  });
  it.each(['UNRELATED', 'UNKNOWN'] as const)(
    'keeps successful %s assessments empty instead of semantic backfill',
    async (status) => {
      const { state, service } = harness();
      state.relevance = status;
      const created = await service.createRun(10n, {});
      await service.processQueuedRun(created.run.id);
      expect(await service.listItems(10n, created.run.id)).toMatchObject({
        status: 'SUCCEEDED',
        mode: 'ASSESSED',
        items: [],
        pagination: { total: 0, totalPages: 0 },
      });
    },
  );
  it('retains preliminary cards when every pair fails or the model is disabled', async () => {
    for (const disabled of [false, true]) {
      const { state, service } = harness();
      const created = await service.createRun(10n, {});
      if (disabled) state.llmState = 'DISABLED';
      else state.generationError = () => 'PAIR_ASSESSMENT_INVALID_EVIDENCE';
      await service.processQueuedRun(created.run.id, { finalAttempt: true });
      expect(await service.listItems(10n, created.run.id)).toMatchObject({
        status: 'FAILED',
        mode: 'PROVISIONAL',
        pagination: { total: 1 },
      });
    }
  });
  it.each([
    'LLM_BUSY',
    'LLM_RUNTIME_LOADING',
    'LLM_TIMEOUT',
    'AI_TIMEOUT',
    'AI_UNAVAILABLE',
    'LLM_GENERATION_FAILED',
  ])(
    'stops fresh inference after final %s and publishes explicit partial coverage',
    async (code) => {
      const { state, service } = harness(4);
      const created = await service.createRun(10n, {});
      state.generationError = (input) =>
        input.jobVersionId === state.jobs[1]!.publicId ? code : null;
      await service.processQueuedRun(created.run.id, { finalAttempt: true });
      expect(await service.getRun(10n, created.run.id)).toMatchObject({
        status: 'SUCCEEDED',
        completion: 'PARTIAL',
        coverage: {
          assessedTotal: 1,
          assessmentFailedTotal: 3,
          rankedTotal: 1,
        },
        warnings: expect.arrayContaining(['RECOMMENDATION_PARTIAL_ASSESSMENT']),
      });
      expect(
        (await service.listItems(10n, created.run.id)).items.map(
          (item) => item.version.id,
        ),
      ).toEqual([state.jobs[0]!.publicId]);
      expect(state.generations).toEqual(
        state.jobs.slice(0, 2).map((job) => job.publicId),
      );
    },
  );
  it('reuses valid later checkpoints even after the final attempt becomes unavailable', async () => {
    const { state, service } = harness(3);
    const previous = await service.createRun(10n, {});
    state.generationError = (input) =>
      input.jobVersionId === state.jobs[2]!.publicId
        ? null
        : 'PAIR_ASSESSMENT_INVALID_OUTPUT';
    await service.processQueuedRun(previous.run.id, { finalAttempt: true });
    const current = await service.createRun(10n, {
      locationId: 'AbCdEfGhIjKl',
    });
    state.generations = [];
    state.generationError = () => 'LLM_BUSY';
    await service.processQueuedRun(current.run.id, { finalAttempt: true });
    expect(await service.getRun(10n, current.run.id)).toMatchObject({
      status: 'SUCCEEDED',
      completion: 'PARTIAL',
      coverage: { assessedTotal: 1, assessmentFailedTotal: 2, rankedTotal: 1 },
    });
    expect(
      (await service.listItems(10n, current.run.id)).items.map(
        (item) => item.version.id,
      ),
    ).toEqual([state.jobs[2]!.publicId]);
    expect(state.generations).toEqual([state.jobs[0]!.publicId]);
  });
  it('retains preliminary results when the final attempt cannot obtain any inference slot', async () => {
    const { state, service } = harness(4);
    const created = await service.createRun(10n, {});
    state.generationError = () => 'LLM_BUSY';
    await service.processQueuedRun(created.run.id, { finalAttempt: true });
    expect(await service.getRun(10n, created.run.id)).toMatchObject({
      status: 'FAILED',
      error: { code: 'RECOMMENDATION_ASSESSMENT_FAILED' },
      coverage: { assessedTotal: 0, assessmentFailedTotal: 4, rankedTotal: 0 },
    });
    expect(await service.listItems(10n, created.run.id)).toMatchObject({
      mode: 'PROVISIONAL',
      pagination: { total: 4 },
    });
    expect(state.generations).toEqual([state.jobs[0]!.publicId]);
  });
  it('continues after a pair-local invalid output rather than treating it as a service outage', async () => {
    const { state, service } = harness(2);
    const created = await service.createRun(10n, {});
    state.generationError = (input) =>
      input.jobVersionId === state.jobs[0]!.publicId
        ? 'PAIR_ASSESSMENT_INVALID_OUTPUT'
        : null;
    await service.processQueuedRun(created.run.id, { finalAttempt: true });
    expect(await service.listItems(10n, created.run.id)).toMatchObject({
      status: 'SUCCEEDED',
      mode: 'ASSESSED',
      pagination: { total: 1 },
    });
    expect(state.generations).toEqual(state.jobs.map((job) => job.publicId));
  });
  it('removes newly ineligible jobs and keeps page reads free of new generation', async () => {
    const { state, service } = harness(2);
    const created = await service.createRun(10n, {});
    await service.processQueuedRun(created.run.id);
    const generations = state.generations.length,
      enqueues = state.queued.length;
    state.visibleIds.delete(state.jobs[0]!.id);
    expect(await service.listItems(10n, created.run.id, 1, 1)).toMatchObject({
      pagination: { total: 1, totalPages: 1 },
    });
    expect(await service.listItems(10n, created.run.id, 2, 1)).toMatchObject({
      items: [],
      pagination: { total: 1, totalPages: 1 },
    });
    await service.getRun(10n, created.run.id);
    expect(state.generations).toHaveLength(generations);
    expect(state.queued).toHaveLength(enqueues);
  });
  it('resets old-profile judgments coherently without rebuilding the corpus', async () => {
    const { state, service } = harness(2);
    const created = await service.createRun(10n, {});
    state.generationError = (input) =>
      input.jobVersionId === state.jobs[1]!.publicId ? 'AI_UNAVAILABLE' : null;
    await expect(
      service.processQueuedRun(created.run.id),
    ).rejects.toMatchObject({ code: 'AI_UNAVAILABLE' });
    state.profile.revision = 'f'.repeat(64);
    state.generationError = null;
    await service.processQueuedRun(created.run.id);
    expect(
      state.items.every(
        (item) => item.assessment.profile.revision === state.profile.revision,
      ),
    ).toBe(true);
    expect(state.indexing).toBe(1);
    expect(state.generations).toHaveLength(4);
  });
  it('does not publish after losing its claim or after candidate opt-out during inference', async () => {
    const lost = harness();
    const first = await lost.service.createRun(10n, {});
    lost.state.afterGeneration = () => {
      lost.state.rows[0]!.claimToken = randomUUID();
    };
    await lost.service.processQueuedRun(first.run.id);
    expect(lost.state.rows[0]!.status).toBe('PROCESSING');
    expect(lost.state.items[0]!.assessmentStatus).toBe('PENDING');
    const optedOut = harness();
    const second = await optedOut.service.createRun(10n, {});
    optedOut.state.afterGeneration = () => {
      optedOut.state.candidate.recommendationsOptOut = true;
    };
    await optedOut.service.processQueuedRun(second.run.id);
    expect(optedOut.state.rows[0]).toMatchObject({
      status: 'FAILED',
      errorCode: 'RECOMMENDATIONS_OPTED_OUT',
      rankedTotal: 0,
    });
  });
  it('stamps every new run with the backend generation marker, including after retrieval', async () => {
    const { state, service } = harness();
    const created = await service.createRun(10n, {});
    const marker = {
      processingEngine: 'backend-ts-v1',
      promptVersion: 'recommendation-pair-v8',
      schemaVersion: '1',
    };
    expect(state.rows[0]!.sourceManifest.generation).toEqual(marker);
    await service.processQueuedRun(created.run.id);
    expect(state.rows[0]!.sourceManifest.generation).toEqual(marker);
    expect(state.rows[0]!.sourceManifest.resumeEvidence).toBeDefined();
  });
  it.each([
    ['missing', undefined],
    [
      'historical v7',
      {
        processingEngine: 'python-ai-v1',
        promptVersion: 'recommendation-pair-v7',
        schemaVersion: '1',
      },
    ],
  ])(
    'fails a queued run with a %s generation marker before any retrieval or model call',
    async (_name, generation) => {
      const { state, service } = harness();
      const created = await service.createRun(10n, {});
      const { generation: _current, ...rest } = state.rows[0]!.sourceManifest;
      state.rows[0]!.sourceManifest = generation
        ? { ...rest, generation }
        : rest;
      await service.processQueuedRun(created.run.id, { finalAttempt: false });
      expect(state.rows[0]).toMatchObject({
        status: 'FAILED',
        errorCode: 'RECOMMENDATION_PIPELINE_SUPERSEDED',
        rankedTotal: 0,
        claimToken: null,
      });
      expect(state.indexing).toBe(0);
      expect(state.generations).toEqual([]);
      expect((await service.getRun(10n, created.run.id)).error?.code).toBe(
        'RECOMMENDATION_PIPELINE_SUPERSEDED',
      );
    },
  );
  it('keeps historical v7 judgments readable but never reuses them for a fresh v8 request', async () => {
    const { state, service } = harness();
    state.profile.promptVersion = 'recommendation-pair-v7';
    const historical = await service.createRun(10n, {});
    await service.processQueuedRun(historical.run.id);
    expect(state.items[0]!.assessment.profile.promptVersion).toBe(
      'recommendation-pair-v7',
    );
    expect(
      (await service.listItems(10n, historical.run.id)).items,
    ).toHaveLength(1);
    state.profile.promptVersion = 'recommendation-pair-v8';
    const fresh = await service.createRun(10n, {});
    expect(fresh.reused).toBe(false);
    expect(fresh.run.id).not.toBe(historical.run.id);
    await service.processQueuedRun(fresh.run.id);
    expect(state.generations).toHaveLength(2);
  });
});

it('reuses a successful empty eligible corpus without requiring model judgments', async () => {
  const { state, service } = harness(0);
  const created = await service.createRun(10n, {});
  await service.processQueuedRun(created.run.id);
  const reused = await service.createRun(10n, {});
  expect(reused).toMatchObject({
    reused: true,
    run: { id: created.run.id, status: 'SUCCEEDED' },
  });
  expect(state.generations).toEqual([]);
  expect(await service.listItems(10n, created.run.id)).toMatchObject({
    mode: 'ASSESSED',
    items: [],
    pagination: { total: 0, totalPages: 0 },
  });
});

it('invalidates retrieval work when occupational query context changes without changing source text', async () => {
  const { state, service } = harness();
  state.parse!.rawText += '\nResearch on medieval trade networks.';
  const initial = await service.createRun(10n, {});
  state.parse!.rawOutput = {
    intelligence: {
      version: '2',
      sections: [],
      educations: [],
      experienceSummary: { summedMonths: 12, uniqueMonths: 12 },
      experiences: [
        {
          companyName: null,
          jobTitle: 'Backend Engineer',
          startDate: '2025-01-01',
          endDate: null,
          isCurrent: true,
          description: 'Build reliable APIs.',
          responsibilities: [],
          rawDateRange: '2025-present',
          experienceMonths: 12,
          ordinal: 0,
          confidence: 1,
        },
      ],
    },
  };
  // One non-terminal run per candidate: the first run is no longer in flight.
  state.rows[0]!.status = 'FAILED';
  const changed = await service.createRun(10n, {});
  expect(changed.reused).toBe(false);
  expect(changed.run.id).not.toBe(initial.run.id);
  expect(state.rows[0]!.sourceHash).toBe(state.rows[1]!.sourceHash);
  expect((await service.getRun(10n, initial.run.id)).staleReasons).toContain(
    'RECOMMENDATION_SOURCE_CHANGED',
  );
  expect(state.generations).toEqual([]);
});

describe('CandidateJobRecommendationsService realtime hints', () => {
  it('hints a new run after it is committed, even if enqueue fails, and not for reuse', async () => {
    const { state, service, realtime } = harness();
    state.queueUnavailable = true;
    await expect(service.createRun(10n, {})).rejects.toThrow();
    expect(realtime.statuses).toEqual(['PENDING']);

    state.queueUnavailable = false;
    expect((await service.createRun(10n, {})).reused).toBe(true);
    expect(realtime.statuses).toEqual(['PENDING']);
  });

  it('hints checkpoints while processing and the terminal state only after finalize persisted', async () => {
    const { service, realtime } = harness();
    const created = await service.createRun(10n, {});
    realtime.statuses.length = 0;
    await service.processQueuedRun(created.run.id);
    // claim, indexing, retrieval, assessment checkpoint, finalize
    expect(realtime.statuses.length).toBeGreaterThanOrEqual(4);
    expect(realtime.statuses[0]).toBe('PROCESSING');
    expect(realtime.statuses.slice(0, -1)).not.toContain('SUCCEEDED');
    expect(realtime.statuses.at(-1)).toBe('SUCCEEDED');
  });

  it('does not hint writes of a worker that lost its claim', async () => {
    const { state, service, realtime } = harness();
    const created = await service.createRun(10n, {});
    realtime.statuses.length = 0;
    state.afterGeneration = () => {
      state.rows[0]!.claimToken = randomUUID();
    };
    await service.processQueuedRun(created.run.id);
    // claim, indexing and retrieval only; the fenced assessment write was lost.
    expect(realtime.statuses).toEqual([
      'PROCESSING',
      'PROCESSING',
      'PROCESSING',
    ]);
  });

  it('hints a retry that returned the run to PENDING', async () => {
    const { state, service, realtime } = harness();
    const created = await service.createRun(10n, {});
    state.generationError = () => 'LLM_BUSY';
    realtime.statuses.length = 0;
    await expect(
      service.processQueuedRun(created.run.id),
    ).rejects.toMatchObject({ retryable: true });
    expect(realtime.statuses.at(-1)).toBe('PENDING');
  });
});
