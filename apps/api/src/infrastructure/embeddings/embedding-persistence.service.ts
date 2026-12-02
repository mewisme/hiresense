import type {
  AiRequestMetadata,
  EmbeddingProfileIdentity,
  EmbeddingTask,
} from '@hiresense/types';
import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { AiInferenceService } from '../ai/ai-inference.service';
import { EmbeddingRepository } from './embedding.repository';
import {
  embeddingIdentityHash,
  sha256,
  type EmbeddingOwner,
  type EmbeddingRecordRef,
  type EmbeddingUnit,
  type PersistEmbeddingWithOwnerInput,
  type RecommendationEmbeddingCandidate,
} from './embedding.types';

const EMBEDDING_REQUEST_BATCH_SIZE = 32;

export interface EmbeddingUnitWithOwner {
  owner: EmbeddingOwner;
  unit: EmbeddingUnit;
}

@Injectable()
export class EmbeddingPersistenceService {
  constructor(
    private readonly aiClient: AiInferenceService,
    private readonly repository: EmbeddingRepository,
  ) {}

  async getProfile(): Promise<EmbeddingProfileIdentity> {
    return this.aiClient.getEmbeddingProfile();
  }

  async prepareProfile(
    metadata?: AiRequestMetadata,
  ): Promise<EmbeddingProfileIdentity> {
    const profile = await this.aiClient.getEmbeddingProfile(metadata, true);
    if (profile.outputDimension !== 1024)
      throw new InternalServerErrorException(
        'Recommendation embeddings require dimension 1024',
      );
    return profile;
  }

  findRecommendationNeighbors(
    queryId: bigint,
    candidates: readonly RecommendationEmbeddingCandidate[],
    profile: EmbeddingProfileIdentity,
    limit = 50,
  ) {
    return this.repository.findRecommendationNeighbors(
      queryId,
      candidates,
      profile,
      limit,
    );
  }

  async ensure(
    owner: EmbeddingOwner,
    units: readonly EmbeddingUnit[],
    task: EmbeddingTask,
    profile: EmbeddingProfileIdentity,
    metadata?: AiRequestMetadata,
  ): Promise<EmbeddingRecordRef[]> {
    if (units.length === 0) return [];
    const identities = units.map((unit) => ({
      unit,
      sourceHash: sha256(unit.text),
      identityHash: embeddingIdentityHash(owner, unit, task, profile),
    }));
    const existing = await this.repository.findCurrentByIdentityHashes(
      identities.map((item) => item.identityHash),
    );
    const existingByIdentity = new Map(
      existing.map((item) => [item.identityHash, item] as const),
    );
    const missing = identities.filter(
      (item) => !existingByIdentity.has(item.identityHash),
    );
    if (missing.length > 0) {
      const embeddings = await this.embedTexts(
        missing.map((item) => item.unit.text),
        task,
        profile,
        metadata,
      );
      const persisted = await this.repository.persist(
        owner,
        task,
        profile,
        missing.map((item, index) => {
          const embedding = embeddings[index];
          if (!embedding || embedding.inputHash !== item.sourceHash)
            throw new InternalServerErrorException(
              'Embedding input hash mismatch',
            );
          return {
            identityHash: item.identityHash,
            sourceKey: item.unit.sourceKey,
            sourceHash: item.sourceHash,
            granularity: item.unit.granularity,
            vector: embedding.vector,
          };
        }),
      );
      persisted.forEach((item) =>
        existingByIdentity.set(item.identityHash, item),
      );
    }
    return identities.map((item) => {
      const record = existingByIdentity.get(item.identityHash);
      if (!record)
        throw new InternalServerErrorException(
          'Embedding record could not be resolved',
        );
      return record;
    });
  }

  async ensureMany(
    entries: readonly EmbeddingUnitWithOwner[],
    task: EmbeddingTask,
    profile: EmbeddingProfileIdentity,
  ): Promise<EmbeddingRecordRef[]> {
    if (entries.length === 0) return [];
    const identities = entries.map(({ owner, unit }) => ({
      owner,
      unit,
      sourceHash: sha256(unit.text),
      identityHash: embeddingIdentityHash(owner, unit, task, profile),
    }));
    const existing = await this.repository.findCurrentByIdentityHashes(
      identities.map((item) => item.identityHash),
    );
    const existingByIdentity = new Map(
      existing.map((item) => [item.identityHash, item] as const),
    );
    const missing = identities.filter(
      (item) => !existingByIdentity.has(item.identityHash),
    );
    if (missing.length > 0) {
      const embeddings = await this.embedTexts(
        missing.map((item) => item.unit.text),
        task,
        profile,
      );
      const persistEntries: PersistEmbeddingWithOwnerInput[] = missing.map(
        (item, index) => {
          const embedding = embeddings[index];
          if (!embedding || embedding.inputHash !== item.sourceHash)
            throw new InternalServerErrorException(
              'Embedding input hash mismatch',
            );
          return {
            owner: item.owner,
            item: {
              identityHash: item.identityHash,
              sourceKey: item.unit.sourceKey,
              sourceHash: item.sourceHash,
              granularity: item.unit.granularity,
              vector: embedding.vector,
            },
          };
        },
      );
      const persisted = await this.repository.persistManyOwners(
        persistEntries,
        task,
        profile,
      );
      persisted.forEach((item) =>
        existingByIdentity.set(item.identityHash, item),
      );
    }
    return identities.map((item) => {
      const record = existingByIdentity.get(item.identityHash);
      if (!record)
        throw new InternalServerErrorException(
          'Embedding record could not be resolved',
        );
      return record;
    });
  }

  findBestCosineMatches(
    queryIds: readonly bigint[],
    documentIds: readonly bigint[],
  ) {
    return this.repository.findBestCosineMatches(queryIds, documentIds);
  }

  findCosineSimilaritiesForQuery(
    queryId: bigint,
    documentIds: readonly bigint[],
  ) {
    return this.repository.findCosineSimilaritiesForQuery(queryId, documentIds);
  }

  private async embedTexts(
    texts: readonly string[],
    task: EmbeddingTask,
    profile: EmbeddingProfileIdentity,
    metadata?: AiRequestMetadata,
  ) {
    const embeddings: Array<{ inputHash: string; vector: number[] }> = [];
    for (
      let index = 0;
      index < texts.length;
      index += EMBEDDING_REQUEST_BATCH_SIZE
    ) {
      const response = await this.aiClient.embed(
        {
          texts: texts.slice(index, index + EMBEDDING_REQUEST_BATCH_SIZE),
          task,
        },
        metadata,
      );
      this.assertSameProfile(profile, response.profile);
      if (response.task !== task)
        throw new InternalServerErrorException('Embedding task mismatch');
      embeddings.push(...response.embeddings);
    }
    return embeddings;
  }

  private assertSameProfile(
    expected: EmbeddingProfileIdentity,
    actual: EmbeddingProfileIdentity,
  ) {
    if (
      expected.provider !== actual.provider ||
      expected.model !== actual.model ||
      expected.revision !== actual.revision ||
      expected.device !== actual.device ||
      expected.dtype !== actual.dtype ||
      expected.outputDimension !== actual.outputDimension ||
      expected.maxLength !== actual.maxLength ||
      expected.normalized !== actual.normalized ||
      expected.configHash !== actual.configHash
    )
      throw new InternalServerErrorException(
        'Embedding profile changed during persistence',
      );
  }
}
