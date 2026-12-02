import type { EmbeddingProfileIdentity, EmbeddingTask } from '@hiresense/types';
import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../database/prisma.service';
import { MetricsService } from '../metrics/metrics.service';
import type {
  EmbeddingAnnNeighbor,
  EmbeddingDocumentSimilarity,
  EmbeddingOwner,
  EmbeddingRecordRef,
  EmbeddingSimilarityMatch,
  RecommendationEmbeddingCandidate,
  PersistEmbeddingInput,
  PersistEmbeddingWithOwnerInput,
} from './embedding.types';

const EMBEDDING_PERSIST_BATCH_SIZE = 32;
const EMBEDDING_PERSIST_TRANSACTION_TIMEOUT_MS = 30_000;

@Injectable()
export class EmbeddingRepository {
  constructor(
    private readonly prisma: PrismaService,
    private readonly metrics: MetricsService,
  ) {}

  async findCurrentByIdentityHashes(
    identityHashes: readonly string[],
  ): Promise<EmbeddingRecordRef[]> {
    if (identityHashes.length === 0) return [];
    return this.prisma.$queryRaw<EmbeddingRecordRef[]>(Prisma.sql`
      SELECT id, identity_hash AS "identityHash", source_key AS "sourceKey", source_hash AS "sourceHash"
      FROM embedding_records
      WHERE identity_hash IN (${Prisma.join(identityHashes)}) AND superseded_at IS NULL
    `);
  }

  async persist(
    owner: EmbeddingOwner,
    task: EmbeddingTask,
    profile: EmbeddingProfileIdentity,
    items: readonly PersistEmbeddingInput[],
  ): Promise<EmbeddingRecordRef[]> {
    return this.persistManyOwners(
      items.map((item) => ({ owner, item })),
      task,
      profile,
    );
  }

  async persistManyOwners(
    entries: readonly PersistEmbeddingWithOwnerInput[],
    task: EmbeddingTask,
    profile: EmbeddingProfileIdentity,
  ): Promise<EmbeddingRecordRef[]> {
    if (entries.length === 0) return [];
    const result: EmbeddingRecordRef[] = [];
    for (
      let index = 0;
      index < entries.length;
      index += EMBEDDING_PERSIST_BATCH_SIZE
    ) {
      const batch = entries.slice(index, index + EMBEDDING_PERSIST_BATCH_SIZE);
      const persisted = await this.prisma.$transaction(
        async (tx) => {
          const batchResult: EmbeddingRecordRef[] = [];
          await this.lockOwners(tx, batch);
          for (const { owner, item } of batch) {
            const ownerFilter =
              owner.sourceType === 'JOB_VERSION'
                ? Prisma.sql`job_version_id = ${owner.jobVersionId}`
                : Prisma.sql`resume_parse_run_id = ${owner.resumeParseRunId}`;
            await tx.$executeRaw(Prisma.sql`
              UPDATE embedding_records
              SET superseded_at = now()
              WHERE ${ownerFilter}
                AND source_key = ${item.sourceKey}
                AND task = ${task}
                AND provider = ${profile.provider}
                AND model = ${profile.model}
                AND revision = ${profile.revision}
                AND superseded_at IS NULL
                AND identity_hash <> ${item.identityHash}
            `);
            const vector = `[${item.vector.join(',')}]`;
            const rows = await tx.$queryRaw<EmbeddingRecordRef[]>(Prisma.sql`
              INSERT INTO embedding_records (
                identity_hash, source_type, resume_parse_run_id, job_version_id, source_key, granularity, source_hash,
                task, provider, model, revision, device, dtype, dimension, max_length, normalized, config_hash, embedding, pipeline_version_id
              ) VALUES (
                ${item.identityHash}, ${owner.sourceType},
                ${owner.resumeParseRunId ?? Prisma.sql`NULL`},
                ${owner.jobVersionId ?? Prisma.sql`NULL`},
                ${item.sourceKey}, ${item.granularity}, ${item.sourceHash}, ${task}, ${profile.provider}, ${profile.model},
                ${profile.revision}, ${profile.device}, ${profile.dtype}, ${profile.outputDimension}, ${profile.maxLength},
                ${profile.normalized}, ${profile.configHash}, CAST(${vector} AS vector),
                ${item.pipelineVersionId ?? Prisma.sql`NULL`}
              )
              ON CONFLICT (identity_hash) DO UPDATE SET superseded_at = NULL
              RETURNING id, identity_hash AS "identityHash", source_key AS "sourceKey", source_hash AS "sourceHash"
            `);
            const row = rows[0];
            if (!row)
              throw new Error('Embedding record could not be persisted');
            batchResult.push(row);
          }
          return batchResult;
        },
        { timeout: EMBEDDING_PERSIST_TRANSACTION_TIMEOUT_MS },
      );
      result.push(...persisted);
    }
    return result;
  }

  private async lockOwners(
    tx: Prisma.TransactionClient,
    entries: readonly PersistEmbeddingWithOwnerInput[],
  ) {
    const resumeParseRunIds = [
      ...new Set(
        entries.flatMap(({ owner }) =>
          owner.sourceType === 'RESUME_PARSE_RUN'
            ? [owner.resumeParseRunId]
            : [],
        ),
      ),
    ].sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));
    const jobVersionIds = [
      ...new Set(
        entries.flatMap(({ owner }) =>
          owner.sourceType === 'JOB_VERSION' ? [owner.jobVersionId] : [],
        ),
      ),
    ].sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));
    if (resumeParseRunIds.length > 0)
      await tx.$queryRaw(Prisma.sql`
        SELECT id FROM resume_parse_runs
        WHERE id IN (${Prisma.join(resumeParseRunIds)})
        ORDER BY id FOR UPDATE
      `);
    if (jobVersionIds.length > 0)
      await tx.$queryRaw(Prisma.sql`
        SELECT id FROM job_versions
        WHERE id IN (${Prisma.join(jobVersionIds)})
        ORDER BY id FOR UPDATE
      `);
  }

  async findBestCosineMatches(
    queryIds: readonly bigint[],
    documentIds: readonly bigint[],
  ): Promise<EmbeddingSimilarityMatch[]> {
    if (queryIds.length === 0 || documentIds.length === 0) return [];
    const startedAt = performance.now();
    try {
      return await this.prisma.$queryRaw<EmbeddingSimilarityMatch[]>(Prisma.sql`
      WITH ranked AS (
        SELECT
          q.source_key AS query_source_key,
          d.source_key AS document_source_key,
          GREATEST(-1.0, LEAST(1.0, 1.0 - (q.embedding <=> d.embedding)))::double precision AS similarity,
          row_number() OVER (PARTITION BY q.id ORDER BY q.embedding <=> d.embedding, d.id) AS rank
        FROM embedding_records q
        CROSS JOIN embedding_records d
        WHERE q.id IN (${Prisma.join(queryIds)})
          AND d.id IN (${Prisma.join(documentIds)})
          AND q.superseded_at IS NULL
          AND d.superseded_at IS NULL
          AND q.task = 'retrieval_query'
          AND d.task = 'retrieval_document'
          AND q.provider = d.provider
          AND q.model = d.model
          AND q.revision = d.revision
          AND q.config_hash = d.config_hash
          AND q.dimension = d.dimension
          AND q.normalized = d.normalized
      )
      SELECT query_source_key AS "querySourceKey", document_source_key AS "documentSourceKey", similarity
      FROM ranked
      WHERE rank = 1
      ORDER BY query_source_key
    `);
    } finally {
      this.metrics.observeDatabaseQuery(
        'embedding_cosine_match',
        (performance.now() - startedAt) / 1000,
      );
    }
  }

  async findCosineSimilaritiesForQuery(
    queryId: bigint,
    documentIds: readonly bigint[],
  ): Promise<EmbeddingDocumentSimilarity[]> {
    if (documentIds.length === 0) return [];
    const startedAt = performance.now();
    try {
      return await this.prisma.$queryRaw<
        EmbeddingDocumentSimilarity[]
      >(Prisma.sql`
        SELECT
          d.id AS "documentId",
          d.source_key AS "documentSourceKey",
          GREATEST(-1.0, LEAST(1.0, 1.0 - (q.embedding <=> d.embedding)))::double precision AS similarity
        FROM embedding_records q
        CROSS JOIN embedding_records d
        WHERE q.id = ${queryId}
          AND d.id IN (${Prisma.join(documentIds)})
          AND q.superseded_at IS NULL
          AND d.superseded_at IS NULL
          AND q.task = 'retrieval_query'
          AND d.task = 'retrieval_document'
          AND q.provider = d.provider
          AND q.model = d.model
          AND q.revision = d.revision
          AND q.config_hash = d.config_hash
          AND q.dimension = d.dimension
          AND q.normalized = d.normalized
        ORDER BY similarity DESC, d.id ASC
      `);
    } finally {
      this.metrics.observeDatabaseQuery(
        'candidate_job_recommendation_similarity',
        (performance.now() - startedAt) / 1000,
      );
    }
  }

  async findRecommendationNeighbors(
    queryId: bigint,
    candidates: readonly RecommendationEmbeddingCandidate[],
    profile: EmbeddingProfileIdentity,
    limit = 50,
  ): Promise<EmbeddingAnnNeighbor[]> {
    if (profile.outputDimension !== 1024)
      throw new Error('Recommendation embeddings require dimension 1024');
    if (!Number.isInteger(limit) || limit < 1 || limit > 50)
      throw new RangeError(
        'Recommendation neighbor limit must be between 1 and 50',
      );
    if (candidates.length === 0) return [];
    const startedAt = performance.now();
    try {
      // Two array parameters regardless of corpus size: no bind-parameter limit.
      const jobVersionIds = candidates.map(({ jobVersionId }) =>
        jobVersionId.toString(),
      );
      const sourceHashes = candidates.map(({ sourceHash }) => sourceHash);
      return await this.prisma.$queryRaw<EmbeddingAnnNeighbor[]>(Prisma.sql`
        WITH eligible(job_version_id, source_hash) AS (
          SELECT DISTINCT job_version_id::bigint, source_hash
          FROM unnest(${jobVersionIds}::text[], ${sourceHashes}::text[])
            AS candidate(job_version_id, source_hash)
        ), query AS MATERIALIZED (
          SELECT embedding FROM embedding_records
          WHERE id = ${queryId}
            AND superseded_at IS NULL
            AND source_type = 'RESUME_PARSE_RUN'
            AND resume_parse_run_id IS NOT NULL AND job_version_id IS NULL
            AND source_key = 'recommendation:resume-context:v2'
            AND granularity = 'RECOMMENDATION_CONTEXT'
            AND task = 'retrieval_query'
            AND provider = ${profile.provider} AND model = ${profile.model}
            AND revision = ${profile.revision} AND config_hash = ${profile.configHash}
            AND device = ${profile.device} AND dtype = ${profile.dtype}
            AND dimension = ${profile.outputDimension}
            AND max_length = ${profile.maxLength} AND normalized = ${profile.normalized}
        ), documents AS MATERIALIZED (
          SELECT DISTINCT ON (d.job_version_id)
            d.job_version_id, d.id, d.embedding, v.published_at
          FROM eligible e
          JOIN embedding_records d
            ON d.job_version_id = e.job_version_id AND d.source_hash = e.source_hash
          JOIN job_versions v ON v.id = d.job_version_id
          WHERE d.superseded_at IS NULL
            AND d.source_type = 'JOB_VERSION'
            AND d.resume_parse_run_id IS NULL
            AND d.source_key = 'recommendation:job-context:v2'
            AND d.granularity = 'RECOMMENDATION_CONTEXT'
            AND d.task = 'retrieval_document'
            AND d.provider = ${profile.provider} AND d.model = ${profile.model}
            AND d.revision = ${profile.revision} AND d.config_hash = ${profile.configHash}
            AND d.device = ${profile.device} AND d.dtype = ${profile.dtype}
            AND d.dimension = ${profile.outputDimension}
            AND d.max_length = ${profile.maxLength} AND d.normalized = ${profile.normalized}
          ORDER BY d.job_version_id, d.id DESC
        )
        SELECT d.job_version_id AS "jobVersionId", d.id AS "documentId",
          GREATEST(-1.0, LEAST(1.0, 1.0 - (q.embedding <=> d.embedding)))::double precision AS similarity
        FROM documents d CROSS JOIN query q
        ORDER BY q.embedding <=> d.embedding, d.published_at DESC NULLS LAST, d.job_version_id ASC
        LIMIT ${limit}
      `);
    } finally {
      this.metrics.observeDatabaseQuery(
        'recommendation_exact_neighbors',
        (performance.now() - startedAt) / 1000,
      );
    }
  }
}
