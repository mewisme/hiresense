import { createHash } from 'node:crypto';
import type { EmbeddingProfileIdentity, EmbeddingTask } from '@hiresense/types';

export type EmbeddingOwner =
  | {
      sourceType: 'RESUME_PARSE_RUN';
      resumeParseRunId: bigint;
      jobVersionId: null;
    }
  | { sourceType: 'JOB_VERSION'; resumeParseRunId: null; jobVersionId: bigint };

export interface EmbeddingUnit {
  sourceKey: string;
  granularity: string;
  text: string;
}

export interface EmbeddingRecordRef {
  id: bigint;
  identityHash: string;
  sourceKey: string;
  sourceHash: string;
}

export interface PersistEmbeddingInput {
  identityHash: string;
  sourceKey: string;
  sourceHash: string;
  granularity: string;
  vector: number[];
  pipelineVersionId?: bigint | null;
}

export interface PersistEmbeddingWithOwnerInput {
  owner: EmbeddingOwner;
  item: PersistEmbeddingInput;
}

export interface EmbeddingSimilarityMatch {
  querySourceKey: string;
  documentSourceKey: string;
  similarity: number;
}

export interface EmbeddingDocumentSimilarity {
  documentId: bigint;
  documentSourceKey: string;
  similarity: number;
}

export interface EmbeddingAnnNeighbor {
  jobVersionId: bigint;
  documentId: bigint;
  similarity: number;
}

export interface RecommendationEmbeddingCandidate {
  jobVersionId: bigint;
  sourceHash: string;
}

export function sha256(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

export function embeddingIdentityHash(
  owner: EmbeddingOwner,
  unit: EmbeddingUnit,
  task: EmbeddingTask,
  profile: EmbeddingProfileIdentity,
): string {
  const ownerId =
    owner.sourceType === 'JOB_VERSION'
      ? owner.jobVersionId
      : owner.resumeParseRunId;
  return sha256(
    [
      owner.sourceType,
      ownerId.toString(),
      unit.sourceKey,
      sha256(unit.text),
      task,
      profile.provider,
      profile.model,
      profile.revision,
      profile.device,
      profile.dtype,
      profile.maxLength,
      profile.outputDimension,
      profile.normalized ? '1' : '0',
      profile.configHash,
    ].join('\0'),
  );
}
