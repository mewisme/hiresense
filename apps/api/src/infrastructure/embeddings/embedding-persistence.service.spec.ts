import type { EmbeddingProfileIdentity } from '@hiresense/types';
import { describe, expect, it, jest } from '@jest/globals';
import { AiInferenceService } from '../ai/ai-inference.service';
import { EmbeddingPersistenceService } from './embedding-persistence.service';
import { EmbeddingRepository } from './embedding.repository';
import { embeddingIdentityHash, sha256 } from './embedding.types';

const profile: EmbeddingProfileIdentity = {
  provider: 'sentence-transformers',
  model: 'BAAI/bge-m3',
  revision: 'revision-1',
  device: 'cpu',
  dtype: 'float32',
  outputDimension: 3,
  maxLength: 1024,
  normalized: true,
  configHash: 'a'.repeat(64),
};
const owner = {
  sourceType: 'JOB_VERSION' as const,
  jobVersionId: '0198c8e8-0000-7000-8000-000000000001',
  resumeParseRunId: null,
};
const units = [
  {
    sourceKey: 'job-skill:1',
    granularity: 'SKILL_REQUIREMENT',
    text: 'TypeScript',
  },
  {
    sourceKey: 'job-skill:2',
    granularity: 'SKILL_REQUIREMENT',
    text: 'PostgreSQL',
  },
];

function record(index: number) {
  const unit = units[index]!;
  return {
    id: `0198c8e8-0000-7000-8000-00000000000${index + 2}`,
    identityHash: embeddingIdentityHash(
      owner,
      unit,
      'retrieval_query',
      profile,
    ),
    sourceKey: unit.sourceKey,
    sourceHash: sha256(unit.text),
  };
}

function createService(existing: ReturnType<typeof record>[] = []) {
  const findCurrentByIdentityHashes = jest.fn(async () => existing);
  const persist = jest.fn(
    async (
      _owner,
      _task,
      _profile,
      items: Array<{
        identityHash: string;
        sourceKey: string;
        sourceHash: string;
      }>,
    ) => items.map((item, index) => ({ id: `persisted-${index}`, ...item })),
  );
  const embed = jest.fn(
    async ({ texts, task }: { texts: string[]; task: string }) => ({
      profile,
      task,
      embeddings: texts.map((text, index) => ({
        inputHash: sha256(text),
        vector: [index + 0.1, index + 0.2, index + 0.3],
      })),
    }),
  );
  const getEmbeddingProfile = jest.fn(async () => profile);
  const persistManyOwners = jest.fn(
    async (
      entries: Array<{
        item: { identityHash: string; sourceKey: string; sourceHash: string };
      }>,
    ) => entries.map(({ item }, index) => ({ id: `batch-${index}`, ...item })),
  );
  const service = new EmbeddingPersistenceService(
    { embed, getEmbeddingProfile } as unknown as AiInferenceService,
    {
      findCurrentByIdentityHashes,
      persist,
      persistManyOwners,
    } as unknown as EmbeddingRepository,
  );
  return {
    service,
    embed,
    persist,
    persistManyOwners,
    findCurrentByIdentityHashes,
  };
}

describe('EmbeddingPersistenceService', () => {
  it('prepares actual loaded identity without consulting metadata-only identity', async () => {
    const actual = { ...profile, outputDimension: 1024, device: 'cuda' };
    const getEmbeddingProfile = jest.fn(async () => actual);
    const service = new EmbeddingPersistenceService(
      {
        getEmbeddingProfile,
      } as unknown as AiInferenceService,
      {} as EmbeddingRepository,
    );
    await expect(service.prepareProfile()).resolves.toBe(actual);
    expect(getEmbeddingProfile).toHaveBeenCalledWith(undefined, true);
  });

  it('rejects a loaded profile incompatible with the fixed vector dimension', async () => {
    const service = new EmbeddingPersistenceService(
      {
        getEmbeddingProfile: async () => profile,
      } as unknown as AiInferenceService,
      {} as EmbeddingRepository,
    );
    await expect(service.prepareProfile()).rejects.toThrow('dimension 1024');
  });

  it('keys vectors by all actual profile compatibility fields', () => {
    const base = embeddingIdentityHash(
      owner,
      units[0]!,
      'retrieval_query',
      profile,
    );
    for (const change of [
      { device: 'cuda' },
      { dtype: 'float16' },
      { maxLength: 512 },
      { outputDimension: 1024 },
      { normalized: false },
    ]) {
      expect(
        embeddingIdentityHash(owner, units[0]!, 'retrieval_query', {
          ...profile,
          ...change,
        }),
      ).not.toBe(base);
    }
  });

  it('reuses current vectors without invoking the model', async () => {
    const { service, embed, persist } = createService([record(0), record(1)]);
    await expect(
      service.ensure(owner, units, 'retrieval_query', profile),
    ).resolves.toEqual([record(0), record(1)]);
    expect(embed).not.toHaveBeenCalled();
    expect(persist).not.toHaveBeenCalled();
  });

  it('embeds and persists only missing identities', async () => {
    const { service, embed, persist } = createService([record(0)]);
    const result = await service.ensure(
      owner,
      units,
      'retrieval_query',
      profile,
    );
    expect(embed).toHaveBeenCalledWith(
      {
        texts: ['PostgreSQL'],
        task: 'retrieval_query',
      },
      undefined,
    );
    expect(persist).toHaveBeenCalledWith(owner, 'retrieval_query', profile, [
      expect.objectContaining({
        sourceKey: 'job-skill:2',
        sourceHash: sha256('PostgreSQL'),
        vector: [0.1, 0.2, 0.3],
      }),
    ]);
    expect(result.map((item) => item.sourceKey)).toEqual([
      'job-skill:1',
      'job-skill:2',
    ]);
  });

  it('rejects a profile change between lookup and inference', async () => {
    const { service, embed, persist } = createService();
    embed.mockResolvedValueOnce({
      profile: { ...profile, revision: 'different-revision' },
      task: 'retrieval_query',
      embeddings: [
        { inputHash: sha256('TypeScript'), vector: [0.1, 0.2, 0.3] },
        { inputHash: sha256('PostgreSQL'), vector: [0.1, 0.2, 0.3] },
      ],
    });
    await expect(
      service.ensure(owner, units, 'retrieval_query', profile),
    ).rejects.toThrow('Embedding profile changed during persistence');
    expect(persist).not.toHaveBeenCalled();
  });

  it('changes identity when source content or model config changes', () => {
    const base = embeddingIdentityHash(
      owner,
      units[0]!,
      'retrieval_query',
      profile,
    );
    expect(
      embeddingIdentityHash(
        owner,
        { ...units[0]!, text: 'TypeScript 6' },
        'retrieval_query',
        profile,
      ),
    ).not.toBe(base);
    expect(
      embeddingIdentityHash(owner, units[0]!, 'retrieval_query', {
        ...profile,
        configHash: 'b'.repeat(64),
      }),
    ).not.toBe(base);
  });

  it('batches missing embeddings across different owners', async () => {
    const { service, embed, persistManyOwners } = createService();
    const secondOwner = {
      sourceType: 'JOB_VERSION' as const,
      jobVersionId: 2n,
      resumeParseRunId: null,
    };
    const result = await service.ensureMany(
      [
        {
          owner: {
            sourceType: 'JOB_VERSION',
            jobVersionId: 1n,
            resumeParseRunId: null,
          },
          unit: {
            sourceKey: 'recommendation:job-context',
            granularity: 'RECOMMENDATION_CONTEXT',
            text: 'Backend APIs',
          },
        },
        {
          owner: secondOwner,
          unit: {
            sourceKey: 'recommendation:job-context',
            granularity: 'RECOMMENDATION_CONTEXT',
            text: 'Data analysis',
          },
        },
      ],
      'retrieval_document',
      profile,
    );
    expect(embed).toHaveBeenCalledWith(
      {
        texts: ['Backend APIs', 'Data analysis'],
        task: 'retrieval_document',
      },
      undefined,
    );
    expect(persistManyOwners).toHaveBeenCalledWith(
      [
        expect.objectContaining({
          owner: expect.objectContaining({ jobVersionId: 1n }),
        }),
        expect.objectContaining({
          owner: expect.objectContaining({ jobVersionId: 2n }),
        }),
      ],
      'retrieval_document',
      profile,
    );
    expect(result).toHaveLength(2);
  });

  it('chunks embedding requests into timeout-safe batches', async () => {
    const { service, embed, persistManyOwners } = createService();
    const entries = Array.from({ length: 65 }, (_, index) => ({
      owner: {
        sourceType: 'JOB_VERSION' as const,
        jobVersionId: BigInt(index + 1),
        resumeParseRunId: null,
      },
      unit: {
        sourceKey: 'recommendation:job-context',
        granularity: 'RECOMMENDATION_CONTEXT',
        text: `Job ${index + 1}`,
      },
    }));
    const result = await service.ensureMany(
      entries,
      'retrieval_document',
      profile,
    );
    expect(embed).toHaveBeenCalledTimes(3);
    expect(embed.mock.calls[0]![0].texts).toHaveLength(32);
    expect(embed.mock.calls[1]![0].texts).toHaveLength(32);
    expect(embed.mock.calls[2]![0].texts).toHaveLength(1);
    expect(persistManyOwners).toHaveBeenCalledTimes(1);
    expect(result).toHaveLength(65);
  });
});
