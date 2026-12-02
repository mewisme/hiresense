import type {
  EmbeddingProfileIdentity,
  RecommendationPairAssessmentRequest,
} from '@hiresense/types';
import { ConfigService } from '@nestjs/config';
import { Injectable } from '@nestjs/common';
import { recommendationHash } from '../../infrastructure/ai/recommendation-validation';
import { EmbeddingPersistenceService } from '../../infrastructure/embeddings/embedding-persistence.service';
import {
  embeddingIdentityHash,
  sha256,
  type EmbeddingOwner,
  type EmbeddingRecordRef,
  type EmbeddingUnit,
} from '../../infrastructure/embeddings/embedding.types';
import {
  JobVersionsRepository,
  type RecommendationCorpusManifestEntry,
  type RecommendationCorpusQuery,
  type RecommendationCorpusSource,
} from '../jobs/repositories/job-versions.repository';
import {
  buildJobRecommendationEvidence,
  buildRecommendationPairRequest,
  jobIntelligenceSourceHash,
  type RecommendationEvidenceDocument,
} from './recommendation-evidence';

export type {
  RecommendationCorpusManifestEntry,
  RecommendationCorpusQuery,
} from '../jobs/repositories/job-versions.repository';

const PAGE_SIZE = 32;
const SHORTLIST_SIZE = 50;
const JOB_KEY = 'recommendation:job-context:v2';
const RESUME_KEY = 'recommendation:resume-context:v2';
const GRANULARITY = 'RECOMMENDATION_CONTEXT';

export const RECOMMENDATION_RETRIEVAL_POLICY = {
  version: 'recommendation-exact-cosine-v1',
  jobKey: JOB_KEY,
  resumeKey: RESUME_KEY,
  granularity: GRANULARITY,
  shortlistSize: SHORTLIST_SIZE,
} as const;

export interface RecommendationPreparedCorpus {
  readonly embeddingProfile: Readonly<EmbeddingProfileIdentity> | null;
  readonly manifest: readonly Readonly<RecommendationCorpusManifestEntry>[];
  readonly candidates: readonly {
    readonly jobVersionId: bigint;
    readonly sourceHash: string;
  }[];
  readonly eligibleTotal: number;
  readonly indexedTotal: number;
  readonly warnings: readonly string[];
  readonly indexHash: string;
}

export interface RecommendationPreparedRetrievalInput {
  parseRun: RecommendationCorpusRetrievalInput['parseRun'];
  resumeEvidence: RecommendationEvidenceDocument;
  preparedCorpus: RecommendationPreparedCorpus;
}

export interface RecommendationCorpusManifest {
  entries: RecommendationCorpusManifestEntry[];
  corpusHash: string;
}

export interface RecommendationCorpusRetrievalInput {
  parseRun: {
    id: bigint;
    publicId: string;
    rawText: string | null;
    rawOutput?: unknown;
  };
  resumeEvidence: RecommendationEvidenceDocument;
  query: RecommendationCorpusQuery;
  manifest: RecommendationCorpusManifestEntry[];
  onProgress?: (counts: {
    eligibleTotal: number;
    indexedTotal: number;
  }) => Promise<void>;
}

export interface RecommendationCorpusRetrievedItem {
  jobVersionId: bigint;
  jobVersionPublicId: string;
  publishedAt: number;
  retrievalSimilarity: number;
  jobSourceHash: string;
  jobEvidence: RecommendationEvidenceDocument;
  request: RecommendationPairAssessmentRequest;
}

export interface RecommendationCorpusRetrievalResult {
  embeddingProfile: EmbeddingProfileIdentity | null;
  eligibleTotal: number;
  indexedTotal: number;
  retrievedTotal: number;
  warnings: string[];
  items: RecommendationCorpusRetrievedItem[];
}

export class RecommendationRetrievalError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = 'RecommendationRetrievalError';
  }
}

function fail(code: string): never {
  throw new RecommendationRetrievalError(code);
}

@Injectable()
export class RecommendationCorpusService {
  private readonly maxJobs: number;

  constructor(
    private readonly jobVersions: JobVersionsRepository,
    private readonly embeddings: EmbeddingPersistenceService,
    config: ConfigService,
  ) {
    this.maxJobs = config.getOrThrow<number>('ai.recommendationCorpusMaxJobs');
  }

  async getManifest(
    query: RecommendationCorpusQuery,
  ): Promise<RecommendationCorpusManifest> {
    const entries = await this.jobVersions.findRecommendationCorpusManifest(
      query,
      this.maxJobs,
    );
    return { entries, corpusHash: recommendationHash(entries) };
  }

  retrieve(
    input: RecommendationCorpusRetrievalInput,
  ): Promise<RecommendationCorpusRetrievalResult> {
    return this.retrieveFrozenManifest(input);
  }

  /** Internal/offline entry point: callers supply an already-frozen read-only corpus.
   * No public eligibility override exists. Production revalidates eligibility before publication.
   */
  async retrieveFrozenManifest(
    input: Omit<RecommendationCorpusRetrievalInput, 'query'>,
  ): Promise<RecommendationCorpusRetrievalResult> {
    if (
      input.manifest.length > 0 &&
      (!input.parseRun.rawText?.trim() ||
        !input.resumeEvidence.retrievalText.trim())
    ) {
      fail('RECOMMENDATION_SOURCE_TEXT_MISSING');
    }
    const preparedCorpus = await this.prepareFrozenCorpus(
      input.manifest,
      input.onProgress,
    );
    return this.retrieveFromPreparedCorpus({ ...input, preparedCorpus });
  }

  /** Construct once per frozen source/profile identity; retain hashes, never vectors. */
  async prepareFrozenCorpus(
    manifest: readonly RecommendationCorpusManifestEntry[],
    onProgress?: RecommendationCorpusRetrievalInput['onProgress'],
  ): Promise<RecommendationPreparedCorpus> {
    const frozenManifest = Object.freeze(
      manifest.map((entry) => Object.freeze({ ...entry })),
    );
    const eligibleTotal = frozenManifest.length;
    let previousId = 0n;
    for (const entry of frozenManifest) {
      if (
        !/^[1-9]\d*$/.test(entry.jobVersionId) ||
        BigInt(entry.jobVersionId) <= previousId ||
        !/^[a-f0-9]{64}$/.test(entry.sourceHash) ||
        !Number.isFinite(Date.parse(entry.publishedAt))
      ) {
        fail('RECOMMENDATION_CORPUS_INVALID');
      }
      previousId = BigInt(entry.jobVersionId);
    }

    const profile = eligibleTotal
      ? Object.freeze({ ...(await this.embeddings.prepareProfile()) })
      : null;
    if (
      profile &&
      (profile.outputDimension !== 1024 ||
        profile.device === 'auto' ||
        profile.dtype === 'auto')
    )
      fail('RECOMMENDATION_EMBEDDING_PROFILE_INVALID');
    const candidates: Array<{ jobVersionId: bigint; sourceHash: string }> = [];
    let emptyContexts = 0;
    for (let offset = 0; offset < frozenManifest.length; offset += PAGE_SIZE) {
      if (!profile) fail('RECOMMENDATION_EMBEDDING_PROFILE_INVALID');
      const page = frozenManifest.slice(offset, offset + PAGE_SIZE);
      const documents = await this.loadDocuments(page);
      const entries = documents.flatMap(({ source, evidence }) => {
        if (!evidence.retrievalText.trim()) {
          emptyContexts += 1;
          return [];
        }
        return [
          {
            owner: {
              sourceType: 'JOB_VERSION' as const,
              jobVersionId: source.id,
              resumeParseRunId: null,
            },
            unit: {
              sourceKey: JOB_KEY,
              granularity: GRANULARITY,
              text: evidence.retrievalText,
            },
          },
        ];
      });
      const records = await this.embeddings.ensureMany(
        entries,
        'retrieval_document',
        profile,
      );
      if (records.length !== entries.length)
        fail('RECOMMENDATION_INDEX_INCOMPLETE');
      entries.forEach(({ owner, unit }, index) => {
        this.validateRecord(
          records[index],
          owner,
          unit,
          'retrieval_document',
          profile,
        );
        candidates.push({
          jobVersionId: owner.jobVersionId,
          sourceHash: sha256(unit.text),
        });
      });
      await onProgress?.({ eligibleTotal, indexedTotal: candidates.length });
    }
    const warnings =
      emptyContexts > 0
        ? [`RECOMMENDATION_EMPTY_JOB_CONTEXTS:${emptyContexts}`]
        : [];
    if (eligibleTotal > 0 && candidates.length === 0) {
      fail('RECOMMENDATION_JOB_CONTEXTS_EMPTY');
    }
    if (
      profile &&
      recommendationHash(await this.embeddings.getProfile()) !==
        recommendationHash(profile)
    ) {
      fail('RECOMMENDATION_EMBEDDING_PROFILE_CHANGED');
    }
    return Object.freeze({
      embeddingProfile: profile,
      manifest: frozenManifest,
      candidates: Object.freeze(
        candidates.map((entry) => Object.freeze(entry)),
      ),
      eligibleTotal,
      indexedTotal: candidates.length,
      warnings: Object.freeze(warnings),
      indexHash: recommendationHash({
        manifest: frozenManifest,
        embeddingProfile: profile,
        documents: candidates.map(({ jobVersionId, sourceHash }) => ({
          jobVersionId: jobVersionId.toString(),
          sourceHash,
        })),
        retrievalPolicy: RECOMMENDATION_RETRIEVAL_POLICY,
      }),
    });
  }

  async retrieveFromPreparedCorpus(
    input: RecommendationPreparedRetrievalInput,
  ): Promise<RecommendationCorpusRetrievalResult> {
    const { parseRun, resumeEvidence, preparedCorpus } = input;
    const { manifest, candidates, eligibleTotal, warnings } = preparedCorpus;
    const profile = preparedCorpus.embeddingProfile;
    if (eligibleTotal === 0) {
      return {
        embeddingProfile: null,
        eligibleTotal: 0,
        indexedTotal: 0,
        retrievedTotal: 0,
        warnings: [],
        items: [],
      };
    }
    if (!parseRun.rawText?.trim() || !resumeEvidence.retrievalText.trim()) {
      fail('RECOMMENDATION_SOURCE_TEXT_MISSING');
    }
    if (!profile || profile.outputDimension !== 1024)
      fail('RECOMMENDATION_EMBEDDING_PROFILE_INVALID');
    if (
      recommendationHash(await this.embeddings.getProfile()) !==
      recommendationHash(profile)
    ) {
      fail('RECOMMENDATION_EMBEDDING_PROFILE_CHANGED');
    }

    const queryOwner = {
      sourceType: 'RESUME_PARSE_RUN' as const,
      resumeParseRunId: parseRun.id,
      jobVersionId: null,
    };
    const queryUnit = {
      sourceKey: RESUME_KEY,
      granularity: GRANULARITY,
      text: resumeEvidence.retrievalText,
    };
    const queryRecords = await this.embeddings.ensure(
      queryOwner,
      [queryUnit],
      'retrieval_query',
      profile,
    );
    if (queryRecords.length !== 1) fail('RECOMMENDATION_INDEX_INCOMPLETE');
    const queryRecord = queryRecords[0];
    this.validateRecord(
      queryRecord,
      queryOwner,
      queryUnit,
      'retrieval_query',
      profile,
    );
    if (
      recommendationHash(await this.embeddings.getProfile()) !==
      recommendationHash(profile)
    ) {
      fail('RECOMMENDATION_EMBEDDING_PROFILE_CHANGED');
    }
    const neighbors = await this.embeddings.findRecommendationNeighbors(
      queryRecord.id,
      candidates,
      profile,
      SHORTLIST_SIZE,
    );
    const candidateHashes = new Map(
      candidates.map((entry) => [entry.jobVersionId, entry.sourceHash]),
    );
    const seen = new Set<bigint>();
    if (neighbors.length !== Math.min(SHORTLIST_SIZE, candidates.length)) {
      fail('RECOMMENDATION_RETRIEVAL_INCOMPLETE');
    }
    for (const neighbor of neighbors) {
      if (
        !candidateHashes.has(neighbor.jobVersionId) ||
        seen.has(neighbor.jobVersionId) ||
        !Number.isFinite(neighbor.similarity) ||
        neighbor.similarity < -1 ||
        neighbor.similarity > 1
      ) {
        fail('RECOMMENDATION_RETRIEVAL_INVALID');
      }
      seen.add(neighbor.jobVersionId);
    }

    // Reload only the shortlist. No all-corpus evidence or vectors remain in memory.
    const manifestById = new Map(
      manifest.map((entry) => [BigInt(entry.jobVersionId), entry]),
    );
    const evidenceById = new Map<
      bigint,
      {
        source: RecommendationCorpusSource;
        evidence: RecommendationEvidenceDocument;
      }
    >();
    const shortlisted = manifest.filter((entry) =>
      seen.has(BigInt(entry.jobVersionId)),
    );
    for (let offset = 0; offset < shortlisted.length; offset += PAGE_SIZE) {
      const page = await this.loadDocuments(
        shortlisted.slice(offset, offset + PAGE_SIZE),
      );
      for (const document of page) {
        if (
          sha256(document.evidence.retrievalText) !==
          candidateHashes.get(document.source.id)
        ) {
          fail('RECOMMENDATION_CORPUS_CHANGED');
        }
        evidenceById.set(document.source.id, document);
      }
    }
    const items = neighbors.map(
      (neighbor): RecommendationCorpusRetrievedItem => {
        const document = evidenceById.get(neighbor.jobVersionId);
        const entry = manifestById.get(neighbor.jobVersionId);
        if (!document || !entry) fail('RECOMMENDATION_RETRIEVAL_INCOMPLETE');
        return {
          jobVersionId: neighbor.jobVersionId,
          jobVersionPublicId: entry.jobVersionPublicId,
          publishedAt: Date.parse(entry.publishedAt),
          retrievalSimilarity: neighbor.similarity,
          jobSourceHash: entry.sourceHash,
          jobEvidence: document.evidence,
          request: buildRecommendationPairRequest(
            parseRun.publicId,
            entry.jobVersionPublicId,
            resumeEvidence,
            document.evidence,
          ),
        };
      },
    );
    return {
      embeddingProfile: profile,
      eligibleTotal,
      indexedTotal: candidates.length,
      retrievedTotal: items.length,
      warnings: [...warnings],
      items,
    };
  }

  private async loadDocuments(
    entries: readonly RecommendationCorpusManifestEntry[],
  ) {
    const sources = await this.jobVersions.findFrozenRecommendationCorpusPage(
      entries.map((entry) => BigInt(entry.jobVersionId)),
      null,
      PAGE_SIZE,
    );
    if (sources.length !== entries.length)
      fail('RECOMMENDATION_CORPUS_CHANGED');
    sources.forEach((source, index) => {
      const entry = entries[index];
      if (
        !entry ||
        source.id.toString() !== entry.jobVersionId ||
        source.publicId !== entry.jobVersionPublicId ||
        source.publishedAt?.toISOString() !== entry.publishedAt ||
        recommendationHash({
          description: source.description,
          requirements: source.requirements,
          responsibilities: source.responsibilities,
          summary: source.summary,
          title: source.title,
        }) !== entry.sourceHash
      ) {
        fail('RECOMMENDATION_CORPUS_CHANGED');
      }
    });
    const intelligence =
      await this.jobVersions.findSuccessfulRecommendationIntelligence(
        sources.map((source) => ({
          jobVersionId: source.id,
          sourceHash: jobIntelligenceSourceHash(source),
        })),
      );
    const byVersion = new Map(
      intelligence.map((run) => [run.jobVersionId, run]),
    );
    return sources.map((source) => ({
      source,
      evidence: buildJobRecommendationEvidence(
        source,
        byVersion.get(source.id),
      ),
    }));
  }

  private validateRecord(
    record: EmbeddingRecordRef | undefined,
    owner: EmbeddingOwner,
    unit: EmbeddingUnit,
    task: 'retrieval_document' | 'retrieval_query',
    profile: EmbeddingProfileIdentity,
  ): asserts record is EmbeddingRecordRef {
    if (
      !record ||
      record.sourceKey !== unit.sourceKey ||
      record.sourceHash !== sha256(unit.text) ||
      record.identityHash !== embeddingIdentityHash(owner, unit, task, profile)
    ) {
      fail('RECOMMENDATION_INDEX_INCOMPLETE');
    }
  }
}
