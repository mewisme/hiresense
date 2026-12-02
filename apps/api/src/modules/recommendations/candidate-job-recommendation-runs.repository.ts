import { randomUUID } from 'node:crypto';
import { Injectable, Optional } from '@nestjs/common';
import { NotificationPublisher } from '../notifications/notification.publisher';
import { OPERATIONAL_NOTIFICATION_CODES } from '../notifications/notification-event.input';
import type { RecommendationRelevance } from '@hiresense/types';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';

type DbClient = PrismaService | Prisma.TransactionClient;

const sourceInclude = {
  candidateProfile: true,
  resume: true,
  resumeVersion: { include: { fileObject: true } },
  resumeParseRun: true,
} satisfies Prisma.CandidateJobRecommendationRunInclude;

export type CandidateJobRecommendationRunWithSource =
  Prisma.CandidateJobRecommendationRunGetPayload<{
    include: typeof sourceInclude;
  }>;

export interface RecommendationRetrievalItemInput {
  jobVersionId: bigint;
  jobSourceHash: string;
  inputHash: string;
  retrievalSimilarity: number;
  sourceEvidence: Prisma.InputJsonValue;
}

export interface CheckpointRecommendationRetrievalInput {
  items: readonly RecommendationRetrievalItemInput[];
  eligibleTotal: number;
  indexedTotal: number;
  sourceHash?: string;
  corpusHash?: string;
  sourceManifest?: Prisma.InputJsonValue;
  corpusManifest?: Prisma.InputJsonValue;
  embeddingProfile?: Prisma.InputJsonObject;
  llmProfile?: Prisma.InputJsonObject;
  configuredModelFingerprint?: string | null;
  warnings?: readonly string[];
}

export type CheckpointRecommendationAssessmentInput =
  | {
      assessmentStatus: 'SUCCEEDED';
      assessmentKey: string;
      relevance: RecommendationRelevance;
      assessment: Prisma.InputJsonObject;
      selectedUnitManifest: Prisma.InputJsonObject;
      errorCode?: null;
    }
  | {
      assessmentStatus: 'FAILED';
      assessmentKey?: string | null;
      relevance?: null;
      assessment?: null;
      selectedUnitManifest?: Prisma.InputJsonObject | null;
      errorCode: string;
    };

export interface UpdateRecommendationProfilesInput {
  embeddingProfile?: Prisma.InputJsonObject;
  llmProfile?: Prisma.InputJsonObject;
}

export interface RecommendationFinalRank {
  jobVersionId: bigint;
  rank: number;
}

export type FinalizeRecommendationRunInput = {
  warnings?: readonly string[];
  ranks: readonly RecommendationFinalRank[];
  eligibleJobVersionIds?: readonly bigint[];
  expiresAt?: Date;
} & (
  | {
      status: 'SUCCEEDED';
      completion: 'COMPLETE' | 'PARTIAL';
      errorCode?: null;
      errorMessage?: null;
    }
  | {
      status: 'FAILED';
      completion?: null;
      errorCode: string;
      errorMessage?: string | null;
    }
);

export interface RetryRecommendationRunInput {
  errorCode: string;
  errorMessage: string;
}

@Injectable()
export class CandidateJobRecommendationRunsRepository {
  constructor(
    private readonly prisma: PrismaService,
    @Optional()
    private readonly notificationPublisher?: NotificationPublisher,
  ) {}

  async prepare<T>(
    candidateId: bigint,
    callback: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<Array<{ id: bigint }>>(Prisma.sql`
        SELECT id FROM candidate_profiles WHERE id = ${candidateId} FOR UPDATE
      `);
      if (rows.length === 0) throw new Error('Candidate profile not found');
      return callback(tx);
    });
  }

  create(
    input: Prisma.CandidateJobRecommendationRunUncheckedCreateInput,
    db: DbClient = this.prisma,
  ) {
    return db.candidateJobRecommendationRun.create({ data: input });
  }

  findReusable(
    candidateProfileId: bigint,
    requestHash: string,
    db: DbClient = this.prisma,
  ) {
    return db.candidateJobRecommendationRun.findFirst({
      where: {
        candidateProfileId,
        requestHash,
        OR: [
          { status: { in: ['PENDING', 'PROCESSING'] } },
          { status: 'SUCCEEDED', expiresAt: { gt: new Date() } },
        ],
      },
      include: sourceInclude,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
  }

  findNonTerminal(candidateProfileId: bigint, db: DbClient = this.prisma) {
    return db.candidateJobRecommendationRun.findFirst({
      where: {
        candidateProfileId,
        status: { in: ['PENDING', 'PROCESSING'] },
      },
      select: { id: true, publicId: true },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
  }

  findOwned(
    publicId: string,
    candidateProfileId: bigint,
    db: DbClient = this.prisma,
  ) {
    return db.candidateJobRecommendationRun.findFirst({
      where: { publicId, candidateProfileId },
      include: sourceInclude,
    });
  }

  findByPublicId(publicId: string, db: DbClient = this.prisma) {
    return db.candidateJobRecommendationRun.findUnique({
      where: { publicId },
      include: sourceInclude,
    });
  }

  async claim(publicId: string) {
    const claimToken = randomUUID();
    const now = new Date();
    return this.prisma.$transaction(async (tx) => {
      const result = await tx.candidateJobRecommendationRun.updateMany({
        where: { publicId, status: 'PENDING' },
        data: {
          status: 'PROCESSING',
          claimToken,
          heartbeatAt: now,
          startedAt: now,
          completedAt: null,
          completion: null,
          errorCode: null,
          errorMessage: null,
        },
      });
      if (result.count !== 1) return null;
      return tx.candidateJobRecommendationRun.findUnique({
        where: { publicId },
        include: sourceInclude,
      });
    });
  }

  async heartbeat(id: bigint, claimToken: string): Promise<boolean> {
    const result = await this.prisma.candidateJobRecommendationRun.updateMany({
      where: { id, status: 'PROCESSING', claimToken },
      data: { heartbeatAt: new Date() },
    });
    return result.count === 1;
  }

  async checkpointIndexing(
    id: bigint,
    claimToken: string,
    input: { eligibleTotal: number; indexedTotal: number },
  ): Promise<boolean> {
    if (
      !Number.isSafeInteger(input.eligibleTotal) ||
      !Number.isSafeInteger(input.indexedTotal) ||
      input.indexedTotal < 0 ||
      input.eligibleTotal < input.indexedTotal
    ) {
      throw new Error('Invalid recommendation indexing checkpoint');
    }
    return this.withClaim(id, claimToken, async (tx) => {
      const updated = await tx.candidateJobRecommendationRun.updateMany({
        where: { id, phase: 'RETRIEVING' },
        data: { ...input, heartbeatAt: new Date() },
      });
      return updated.count === 1;
    });
  }

  async checkpointRetrieval(
    id: bigint,
    claimToken: string,
    input: CheckpointRecommendationRetrievalInput,
  ): Promise<boolean> {
    return this.withClaim(id, claimToken, async (tx) => {
      const ids = input.items.map((item) => item.jobVersionId);
      if (
        ids.length > 50 ||
        new Set(ids).size !== ids.length ||
        !Number.isSafeInteger(input.eligibleTotal) ||
        !Number.isSafeInteger(input.indexedTotal) ||
        input.indexedTotal < ids.length ||
        input.eligibleTotal < input.indexedTotal ||
        input.items.some(
          (item) =>
            !Number.isFinite(item.retrievalSimilarity) ||
            Math.abs(item.retrievalSimilarity) > 1,
        )
      ) {
        throw new Error('Invalid recommendation retrieval checkpoint');
      }

      const existing = await tx.candidateJobRecommendationItem.findMany({
        where: { runId: id },
      });
      const byVersion = new Map(
        existing.map((item) => [item.jobVersionId, item]),
      );
      const retained = input.items.flatMap((item) => {
        const previous = byVersion.get(item.jobVersionId);
        return previous?.inputHash === item.inputHash &&
          previous.jobSourceHash === item.jobSourceHash
          ? [previous.id]
          : [];
      });
      // A retried identical retrieval retains validated assessment checkpoints.
      await tx.candidateJobRecommendationItem.deleteMany({
        where: { runId: id, id: { notIn: retained } },
      });
      const retainedIds = new Set(retained);
      const newItems: Prisma.CandidateJobRecommendationItemCreateManyInput[] =
        [];
      const changedSimilarities: RecommendationRetrievalItemInput[] = [];
      for (const item of input.items) {
        const previous = byVersion.get(item.jobVersionId);
        if (!previous || !retainedIds.has(previous.id)) {
          newItems.push({ ...item, runId: id, assessmentStatus: 'PENDING' });
        } else if (previous.retrievalSimilarity !== item.retrievalSimilarity) {
          changedSimilarities.push(item);
        }
      }
      if (newItems.length > 0) {
        await tx.candidateJobRecommendationItem.createMany({ data: newItems });
      }
      if (changedSimilarities.length > 0) {
        const values = changedSimilarities.map(
          (item) =>
            Prisma.sql`(${item.jobVersionId}::bigint, ${item.retrievalSimilarity}::double precision)`,
        );
        await tx.$executeRaw(Prisma.sql`
          UPDATE candidate_job_recommendation_items AS item
          SET retrieval_similarity = retrieved.similarity
          FROM (VALUES ${Prisma.join(values)}) AS retrieved(job_version_id, similarity)
          WHERE item.run_id = ${id} AND item.job_version_id = retrieved.job_version_id
        `);
      }
      const counts = await this.assessmentCounts(id, tx);
      await tx.candidateJobRecommendationRun.update({
        where: { id },
        data: {
          phase: 'ASSESSING',
          eligibleTotal: input.eligibleTotal,
          indexedTotal: input.indexedTotal,
          retrievedTotal: ids.length,
          ...counts,
          rankedTotal: 0,
          sourceHash: input.sourceHash,
          corpusHash: input.corpusHash,
          sourceManifest: input.sourceManifest,
          corpusManifest: input.corpusManifest,
          embeddingProfile: input.embeddingProfile,
          llmProfile: input.llmProfile,
          configuredModelFingerprint: input.configuredModelFingerprint,
          warnings: input.warnings ? [...input.warnings] : undefined,
          heartbeatAt: new Date(),
        },
      });
    });
  }

  async checkpointAssessment(
    id: bigint,
    claimToken: string,
    jobVersionId: bigint,
    input: CheckpointRecommendationAssessmentInput,
  ): Promise<boolean> {
    return this.withClaim(id, claimToken, async (tx) => {
      const result = await tx.candidateJobRecommendationItem.updateMany({
        where: { runId: id, jobVersionId },
        data: {
          assessmentStatus: input.assessmentStatus,
          assessmentKey: input.assessmentKey ?? null,
          relevance: input.relevance ?? null,
          assessment:
            input.assessmentStatus === 'SUCCEEDED'
              ? input.assessment
              : Prisma.DbNull,
          selectedUnitManifest: input.selectedUnitManifest ?? Prisma.DbNull,
          errorCode:
            input.assessmentStatus === 'FAILED' ? input.errorCode : null,
          rank: null,
        },
      });
      if (result.count !== 1) return false;
      await tx.candidateJobRecommendationRun.update({
        where: { id },
        data: {
          ...(await this.assessmentCounts(id, tx)),
          heartbeatAt: new Date(),
        },
      });
    });
  }

  async updateProfiles(
    id: bigint,
    claimToken: string,
    input: UpdateRecommendationProfilesInput,
  ): Promise<boolean> {
    return this.withClaim(id, claimToken, async (tx) => {
      await tx.candidateJobRecommendationRun.update({
        where: { id },
        data: { ...input, heartbeatAt: new Date() },
      });
    });
  }

  async resetAssessmentsForProfile(
    id: bigint,
    claimToken: string,
    llmProfile: Prisma.InputJsonObject,
  ): Promise<boolean> {
    return this.withClaim(id, claimToken, async (tx) => {
      await tx.candidateJobRecommendationItem.updateMany({
        where: { runId: id },
        data: {
          assessmentStatus: 'PENDING',
          assessmentKey: null,
          relevance: null,
          assessment: Prisma.DbNull,
          selectedUnitManifest: Prisma.DbNull,
          errorCode: null,
          rank: null,
        },
      });
      await tx.candidateJobRecommendationRun.update({
        where: { id },
        data: {
          llmProfile,
          phase: 'ASSESSING',
          assessedTotal: 0,
          assessmentFailedTotal: 0,
          rankedTotal: 0,
          heartbeatAt: new Date(),
        },
      });
    });
  }

  async finalize(
    id: bigint,
    claimToken: string,
    input: FinalizeRecommendationRunInput,
  ): Promise<boolean> {
    return this.withClaim(id, claimToken, async (tx) => {
      const items = await tx.candidateJobRecommendationItem.findMany({
        where: { runId: id },
      });
      const eligibleIds = input.eligibleJobVersionIds
        ? new Set(input.eligibleJobVersionIds)
        : null;
      const rankableIds = new Set(
        items
          .filter(
            (item) =>
              item.assessmentStatus === 'SUCCEEDED' &&
              (item.relevance === 'DIRECT_RELEVANCE' ||
                item.relevance === 'ADJACENT_RELEVANCE') &&
              (!eligibleIds || eligibleIds.has(item.jobVersionId)),
          )
          .map((item) => item.jobVersionId),
      );
      const ranks = new Set(input.ranks.map((item) => item.rank));
      const rankedIds = new Set(input.ranks.map((item) => item.jobVersionId));
      const assessedTotal = items.filter(
        (item) => item.assessmentStatus === 'SUCCEEDED',
      ).length;
      const assessmentFailedTotal = items.filter(
        (item) => item.assessmentStatus === 'FAILED',
      ).length;
      if (
        (input.status === 'FAILED' && input.ranks.length !== 0) ||
        (input.status === 'SUCCEEDED' &&
          (assessedTotal + assessmentFailedTotal !== items.length ||
            (items.length > 0 && assessedTotal === 0) ||
            input.completion !==
              (assessmentFailedTotal > 0 ? 'PARTIAL' : 'COMPLETE') ||
            rankedIds.size !== rankableIds.size ||
            [...rankableIds].some(
              (jobVersionId) => !rankedIds.has(jobVersionId),
            ))) ||
        ranks.size !== input.ranks.length ||
        rankedIds.size !== input.ranks.length ||
        input.ranks.some(
          ({ jobVersionId, rank }) =>
            !rankableIds.has(jobVersionId) ||
            !Number.isSafeInteger(rank) ||
            rank < 1 ||
            rank > input.ranks.length,
        )
      ) {
        throw new Error('Invalid recommendation final publication');
      }
      await tx.candidateJobRecommendationItem.updateMany({
        where: { runId: id },
        data: { rank: null },
      });
      if (input.ranks.length > 0) {
        const values = input.ranks.map(
          (item) =>
            Prisma.sql`(${item.jobVersionId}::bigint, ${item.rank}::integer)`,
        );
        await tx.$executeRaw(Prisma.sql`
          UPDATE candidate_job_recommendation_items AS item
          SET rank = published.rank
          FROM (VALUES ${Prisma.join(values)}) AS published(job_version_id, rank)
          WHERE item.run_id = ${id} AND item.job_version_id = published.job_version_id
        `);
      }
      const now = new Date();
      const updated = await tx.candidateJobRecommendationRun.update({
        where: { id },
        data: {
          status: input.status,
          phase: 'COMPLETE',
          completion: input.status === 'SUCCEEDED' ? input.completion : null,
          assessedTotal,
          assessmentFailedTotal,
          rankedTotal: input.ranks.length,
          expiresAt: input.expiresAt,
          warnings: input.warnings ? [...input.warnings] : undefined,
          errorCode: input.status === 'FAILED' ? input.errorCode : null,
          errorMessage:
            input.status === 'FAILED' ? (input.errorMessage ?? null) : null,
          heartbeatAt: now,
          completedAt: now,
          claimToken: null,
        },
        select: { publicId: true },
      });
      if (
        input.status === 'FAILED' &&
        input.errorCode &&
        OPERATIONAL_NOTIFICATION_CODES[input.errorCode]
      ) {
        await this.notificationPublisher?.recordEvent(
          {
            eventKey: `processing-failed/RECOMMENDATION/${updated.publicId}`,
            type: 'PROCESSING_FAILED',
            payload: {
              sourceType: 'RECOMMENDATION',
              runPublicId: updated.publicId,
              errorCode: input.errorCode,
            },
          },
          tx,
        );
      }
    });
  }

  async markRetryPending(
    id: bigint,
    claimToken: string,
    input: RetryRecommendationRunInput,
  ): Promise<boolean> {
    return this.withClaim(id, claimToken, async (tx) => {
      await tx.candidateJobRecommendationRun.update({
        where: { id },
        data: {
          status: 'PENDING',
          claimToken: null,
          heartbeatAt: null,
          completedAt: null,
          completion: null,
          errorCode: input.errorCode,
          errorMessage: input.errorMessage,
        },
      });
    });
  }

  async resetStaleProcessingToPending(cutoff: Date): Promise<string[]> {
    const rows =
      await this.prisma.candidateJobRecommendationRun.updateManyAndReturn({
        where: { status: 'PROCESSING', heartbeatAt: { lte: cutoff } },
        data: {
          status: 'PENDING',
          claimToken: null,
          heartbeatAt: null,
          completedAt: null,
          completion: null,
        },
        select: { publicId: true },
      });
    return rows.map((row) => row.publicId);
  }

  async findPendingIds(
    take = 200,
    db: DbClient = this.prisma,
  ): Promise<string[]> {
    const rows = await db.candidateJobRecommendationRun.findMany({
      where: { status: 'PENDING' },
      select: { publicId: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take,
    });
    return rows.map((row) => row.publicId);
  }

  listItems(runId: bigint, db: DbClient = this.prisma) {
    return db.candidateJobRecommendationItem.findMany({
      where: { runId },
      orderBy: [
        { rank: { sort: 'asc', nulls: 'last' } },
        { retrievalSimilarity: 'desc' },
        { jobVersion: { publishedAt: 'desc' } },
        { jobVersionId: 'asc' },
      ],
      take: 50,
    });
  }

  findSuccessfulAssessment(candidateProfileId: bigint, assessmentKey: string) {
    return this.prisma.candidateJobRecommendationItem.findFirst({
      where: {
        assessmentKey,
        assessmentStatus: 'SUCCEEDED',
        run: { candidateProfileId },
      },
      orderBy: { id: 'desc' },
    });
  }

  private async withClaim(
    id: bigint,
    claimToken: string,
    callback: (tx: Prisma.TransactionClient) => Promise<void | boolean>,
  ): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<Array<{ id: bigint }>>(Prisma.sql`
        SELECT id FROM candidate_job_recommendation_runs
        WHERE id = ${id} AND status = 'PROCESSING'
          AND claim_token = ${claimToken}::uuid
        FOR UPDATE
      `);
      if (rows.length === 0) return false;
      return (await callback(tx)) !== false;
    });
  }

  private async assessmentCounts(id: bigint, tx: Prisma.TransactionClient) {
    const [assessedTotal, assessmentFailedTotal] = await Promise.all([
      tx.candidateJobRecommendationItem.count({
        where: { runId: id, assessmentStatus: 'SUCCEEDED' },
      }),
      tx.candidateJobRecommendationItem.count({
        where: { runId: id, assessmentStatus: 'FAILED' },
      }),
    ]);
    return { assessedTotal, assessmentFailedTotal };
  }
}
