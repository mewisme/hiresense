import type { EmbeddingProfileIdentity, EmbeddingTask } from '@hiresense/types';
import type { ConfigService } from '@nestjs/config';
import { describe, expect, it, jest } from '@jest/globals';
import { recommendationHash } from '../../infrastructure/ai/recommendation-validation';
import type {
  EmbeddingPersistenceService,
  EmbeddingUnitWithOwner,
} from '../../infrastructure/embeddings/embedding-persistence.service';
import {
  embeddingIdentityHash,
  sha256,
  type EmbeddingOwner,
  type EmbeddingUnit,
} from '../../infrastructure/embeddings/embedding.types';
import type {
  JobVersionsRepository,
  RecommendationCorpusSource,
} from '../jobs/repositories/job-versions.repository';
import {
  RecommendationCorpusService,
  type RecommendationCorpusManifestEntry,
} from './recommendation-corpus.service';
import {
  buildJobRecommendationEvidence,
  buildResumeRecommendationEvidence,
  jobIntelligenceSourceHash,
} from './recommendation-evidence';

const profile: EmbeddingProfileIdentity = {
  provider: 'sentence-transformers',
  model: 'BAAI/bge-m3',
  revision: 'resolved-revision',
  device: 'cuda',
  dtype: 'float32',
  outputDimension: 1024,
  maxLength: 1024,
  normalized: true,
  configHash: 'a'.repeat(64),
};
const now = new Date('2026-11-13T00:00:00.000Z');

function source(id: number): RecommendationCorpusSource {
  return {
    id: BigInt(id),
    publicId: `jobversion${id}`,
    publishedAt: now,
    title: `Backend Engineer ${id}`,
    summary: null,
    description: 'Develop backend services and maintain production APIs.',
    responsibilities: 'Design and implement backend services.',
    requirements: null,
  };
}
function manifestEntry(
  job: RecommendationCorpusSource,
): RecommendationCorpusManifestEntry {
  return {
    jobVersionId: job.id.toString(),
    jobVersionPublicId: job.publicId,
    sourceHash: recommendationHash({
      title: job.title,
      summary: job.summary,
      description: job.description,
      responsibilities: job.responsibilities,
      requirements: job.requirements,
    }),
    publishedAt: job.publishedAt!.toISOString(),
  };
}
function record(
  owner: EmbeddingOwner,
  unit: EmbeddingUnit,
  task: EmbeddingTask,
  identity: EmbeddingProfileIdentity,
) {
  return {
    id: owner.jobVersionId ?? 10000n,
    sourceKey: unit.sourceKey,
    sourceHash: sha256(unit.text),
    identityHash: embeddingIdentityHash(owner, unit, task, identity),
  };
}
function setup(count = 1) {
  const sources = Array.from({ length: count }, (_, index) =>
    source(index + 1),
  );
  const repository = {
    findRecommendationCorpusManifest: jest.fn(async () =>
      sources.map(manifestEntry),
    ),
    findFrozenRecommendationCorpusPage: jest.fn(
      async (ids: readonly bigint[]) =>
        sources.filter((job) => ids.includes(job.id)),
    ),
    findSuccessfulRecommendationIntelligence: jest.fn(async () => []),
  };
  const embeddings = {
    prepareProfile: jest.fn(async () => profile),
    getProfile: jest.fn(async () => profile),
    ensureMany: jest.fn(
      async (
        entries: readonly EmbeddingUnitWithOwner[],
        task: EmbeddingTask,
        identity: EmbeddingProfileIdentity,
      ) =>
        entries.map(({ owner, unit }) => record(owner, unit, task, identity)),
    ),
    ensure: jest.fn(
      async (
        owner: EmbeddingOwner,
        units: readonly EmbeddingUnit[],
        task: EmbeddingTask,
        identity: EmbeddingProfileIdentity,
      ) => units.map((unit) => record(owner, unit, task, identity)),
    ),
    findRecommendationNeighbors: jest.fn(
      async (
        _queryId: bigint,
        candidates: readonly { jobVersionId: bigint; sourceHash: string }[],
        _identity: EmbeddingProfileIdentity,
        limit: number,
      ) =>
        candidates.slice(0, limit).map((candidate) => ({
          jobVersionId: candidate.jobVersionId,
          documentId: candidate.jobVersionId,
          similarity: 0.8,
        })),
    ),
  };
  const service = new RecommendationCorpusService(
    repository as unknown as JobVersionsRepository,
    embeddings as unknown as EmbeddingPersistenceService,
    {
      getOrThrow: (key: string) => {
        if (key !== 'ai.recommendationCorpusMaxJobs') throw new Error(key);
        return 2000;
      },
    } as unknown as ConfigService,
  );
  const parseRun = {
    id: 12n,
    publicId: 'parserun12345',
    rawText: 'Backend Engineer\nDevelop backend services and maintain APIs.',
  };
  const input = {
    parseRun,
    resumeEvidence: buildResumeRecommendationEvidence(parseRun),
    query: { candidateProfileId: 7n, now },
    manifest: sources.map(manifestEntry),
  };
  return { service, repository, embeddings, input, sources };
}

describe('RecommendationCorpusService', () => {
  it('hashes the entire serializable source-ordered manifest', async () => {
    const { service, input, repository } = setup(65);
    await expect(service.getManifest(input.query)).resolves.toEqual({
      entries: input.manifest,
      corpusHash: recommendationHash(input.manifest),
    });
    expect(repository.findRecommendationCorpusManifest).toHaveBeenCalledWith(
      input.query,
      2000,
    );
  });

  it('finishes an empty corpus without loading any embedding or assessment model', async () => {
    const { service, input, repository, embeddings } = setup(0);
    await expect(service.retrieve(input)).resolves.toEqual({
      embeddingProfile: null,
      eligibleTotal: 0,
      indexedTotal: 0,
      retrievedTotal: 0,
      warnings: [],
      items: [],
    });
    expect(embeddings.prepareProfile).not.toHaveBeenCalled();
    expect(
      repository.findFrozenRecommendationCorpusPage,
    ).not.toHaveBeenCalled();
  });

  it('indexes the complete frozen corpus in bounded pages before retrieving 50 distinct pairs', async () => {
    const { service, input, sources, embeddings, repository } = setup(65);
    const onProgress = jest.fn(
      async (_counts: { eligibleTotal: number; indexedTotal: number }) =>
        undefined,
    );
    const result = await service.retrieve({ ...input, onProgress });
    expect(result).toMatchObject({
      eligibleTotal: 65,
      indexedTotal: 65,
      retrievedTotal: 50,
      embeddingProfile: profile,
    });
    expect(
      embeddings.ensureMany.mock.calls.map(([entries]) => entries.length),
    ).toEqual([32, 32, 1]);
    expect(onProgress.mock.calls.map(([counts]) => counts)).toEqual([
      { eligibleTotal: 65, indexedTotal: 32 },
      { eligibleTotal: 65, indexedTotal: 64 },
      { eligibleTotal: 65, indexedTotal: 65 },
    ]);
    const [, candidates, actualProfile, limit] =
      embeddings.findRecommendationNeighbors.mock.calls[0]!;
    expect(candidates).toEqual(
      sources.map((job) => ({
        jobVersionId: job.id,
        sourceHash: sha256(buildJobRecommendationEvidence(job).retrievalText),
      })),
    );
    expect(actualProfile).toEqual(profile);
    expect(limit).toBe(50);
    expect(embeddings.ensureMany.mock.calls[0]![0][0]).toMatchObject({
      owner: { sourceType: 'JOB_VERSION', jobVersionId: 1n },
      unit: {
        sourceKey: 'recommendation:job-context:v2',
        granularity: 'RECOMMENDATION_CONTEXT',
      },
    });
    expect(embeddings.ensure.mock.calls[0]![1][0]?.sourceKey).toBe(
      'recommendation:resume-context:v2',
    );
    expect(embeddings.ensure.mock.calls[0]![2]).toBe('retrieval_query');
    expect(embeddings.ensureMany.mock.calls[0]![1]).toBe('retrieval_document');
    expect(
      repository.findFrozenRecommendationCorpusPage.mock.calls.map(
        ([ids]) => ids.length,
      ),
    ).toEqual([32, 32, 1, 32, 18]);
    expect(result.items[0]!.request.jobVersionId).toBe(sources[0]!.publicId);
    expect(result.items[0]!.jobSourceHash).toBe(input.manifest[0]!.sourceHash);
  });

  it('prepares all documents once and reuses the exact index for distinct CV queries', async () => {
    const { service, input, embeddings, repository } = setup(65);
    const preparedCorpus = await service.prepareFrozenCorpus(input.manifest);
    const secondParse = {
      ...input.parseRun,
      id: 13n,
      publicId: 'parserun67890',
    };
    const first = await service.retrieveFromPreparedCorpus({
      ...input,
      preparedCorpus,
    });
    const second = await service.retrieveFromPreparedCorpus({
      parseRun: secondParse,
      resumeEvidence: buildResumeRecommendationEvidence(secondParse),
      preparedCorpus,
    });
    expect(embeddings.prepareProfile).toHaveBeenCalledTimes(1);
    expect(embeddings.ensureMany).toHaveBeenCalledTimes(3);
    expect(embeddings.ensure.mock.calls.map(([owner]) => owner)).toEqual([
      {
        sourceType: 'RESUME_PARSE_RUN',
        resumeParseRunId: 12n,
        jobVersionId: null,
      },
      {
        sourceType: 'RESUME_PARSE_RUN',
        resumeParseRunId: 13n,
        jobVersionId: null,
      },
    ]);
    expect(embeddings.findRecommendationNeighbors.mock.calls[0]![1]).toBe(
      preparedCorpus.candidates,
    );
    expect(embeddings.findRecommendationNeighbors.mock.calls[1]![1]).toBe(
      preparedCorpus.candidates,
    );
    expect(first.items).toHaveLength(50);
    expect(second.items[0]!.request.resumeParseRunId).toBe(
      secondParse.publicId,
    );
    expect(
      repository.findFrozenRecommendationCorpusPage.mock.calls.map(
        ([ids]) => ids.length,
      ),
    ).toEqual([32, 32, 1, 32, 18, 32, 18]);
  });

  it('binds the prepared hash to the complete raw manifest, actual context hashes and actual profile', async () => {
    const { service, input, sources, embeddings } = setup(65);
    const first = await service.prepareFrozenCorpus(input.manifest);
    expect(first.manifest).toEqual(input.manifest);
    expect(first.candidates).toEqual(
      sources.map((job) => ({
        jobVersionId: job.id,
        sourceHash: sha256(buildJobRecommendationEvidence(job).retrievalText),
      })),
    );
    expect(first.indexedTotal).toBe(65);
    expect(first.indexHash).toMatch(/^[a-f0-9]{64}$/);
    const identical = await service.prepareFrozenCorpus(input.manifest);
    expect(identical.indexHash).toBe(first.indexHash);
    sources[64]!.description += ' Operate production systems.';
    const changed = await service.prepareFrozenCorpus(
      sources.map(manifestEntry),
    );
    expect(changed.indexHash).not.toBe(first.indexHash);
    embeddings.prepareProfile.mockResolvedValueOnce({
      ...profile,
      device: 'cpu',
    });
    embeddings.getProfile.mockResolvedValueOnce({ ...profile, device: 'cpu' });
    const cpu = await service.prepareFrozenCorpus(sources.map(manifestEntry));
    expect(cpu.indexHash).not.toBe(changed.indexHash);
  });

  it('freezes prepared identity independently of caller mutations', async () => {
    const { service, input } = setup();
    const preparedCorpus = await service.prepareFrozenCorpus(input.manifest);
    const originalHash = preparedCorpus.indexHash;
    input.manifest[0]!.sourceHash = 'f'.repeat(64);
    input.manifest.length = 0;
    expect(preparedCorpus.manifest).toHaveLength(1);
    expect(preparedCorpus.manifest[0]!.sourceHash).not.toBe('f'.repeat(64));
    expect(preparedCorpus.indexHash).toBe(originalHash);
    expect(Object.isFrozen(preparedCorpus)).toBe(true);
    expect(Object.isFrozen(preparedCorpus.manifest[0])).toBe(true);
    await expect(
      service.retrieveFromPreparedCorpus({
        ...input,
        preparedCorpus,
      }),
    ).resolves.toMatchObject({ retrievedTotal: 1 });
  });

  it('rejects profile drift before embedding another CV against a prepared index', async () => {
    const { service, input, embeddings } = setup();
    const preparedCorpus = await service.prepareFrozenCorpus(input.manifest);
    embeddings.getProfile.mockResolvedValueOnce({ ...profile, device: 'cpu' });
    await expect(
      service.retrieveFromPreparedCorpus({
        ...input,
        preparedCorpus,
      }),
    ).rejects.toMatchObject({
      code: 'RECOMMENDATION_EMBEDDING_PROFILE_CHANGED',
    });
    expect(embeddings.ensure).not.toHaveBeenCalled();
    expect(embeddings.findRecommendationNeighbors).not.toHaveBeenCalled();
  });

  it('rejects profile drift during a prepared CV query', async () => {
    const { service, input, embeddings } = setup();
    const preparedCorpus = await service.prepareFrozenCorpus(input.manifest);
    embeddings.getProfile.mockResolvedValueOnce(profile);
    embeddings.getProfile.mockResolvedValueOnce({
      ...profile,
      dtype: 'float16',
    });
    await expect(
      service.retrieveFromPreparedCorpus({
        ...input,
        preparedCorpus,
      }),
    ).rejects.toMatchObject({
      code: 'RECOMMENDATION_EMBEDDING_PROFILE_CHANGED',
    });
    expect(embeddings.ensure).toHaveBeenCalledTimes(1);
    expect(embeddings.findRecommendationNeighbors).not.toHaveBeenCalled();
  });

  it('prepares and reuses an empty index without initializing a model', async () => {
    const { service, input, embeddings } = setup(0);
    const preparedCorpus = await service.prepareFrozenCorpus(input.manifest);
    expect(preparedCorpus).toMatchObject({
      embeddingProfile: null,
      eligibleTotal: 0,
      indexedTotal: 0,
      candidates: [],
      manifest: [],
    });
    await expect(
      service.retrieveFromPreparedCorpus({
        ...input,
        preparedCorpus,
      }),
    ).resolves.toMatchObject({ retrievedTotal: 0, items: [] });
    expect(embeddings.prepareProfile).not.toHaveBeenCalled();
    expect(embeddings.getProfile).not.toHaveBeenCalled();
  });

  it('fails incomplete semantic retrieval instead of falling back to newest jobs', async () => {
    const { service, input, embeddings } = setup(2);
    embeddings.findRecommendationNeighbors.mockResolvedValueOnce([]);
    await expect(service.retrieve(input)).rejects.toMatchObject({
      code: 'RECOMMENDATION_RETRIEVAL_INCOMPLETE',
    });
  });

  it('rejects repeated or foreign neighbors rather than publishing a non-distinct shortlist', async () => {
    const { service, input, embeddings } = setup(2);
    embeddings.findRecommendationNeighbors.mockResolvedValueOnce([
      { jobVersionId: 1n, documentId: 1n, similarity: 0.9 },
      { jobVersionId: 1n, documentId: 1n, similarity: 0.8 },
    ]);
    await expect(service.retrieve(input)).rejects.toMatchObject({
      code: 'RECOMMENDATION_RETRIEVAL_INVALID',
    });
  });

  it('rejects a frozen source mismatch before indexing that page', async () => {
    const { service, input, sources, embeddings } = setup();
    sources[0]!.description += ' Changed source.';
    await expect(service.retrieve(input)).rejects.toMatchObject({
      code: 'RECOMMENDATION_CORPUS_CHANGED',
    });
    expect(embeddings.ensureMany).not.toHaveBeenCalled();
  });

  it('rejects incomplete indexing even when a later semantic search could return jobs', async () => {
    const { service, input, embeddings } = setup();
    embeddings.ensureMany.mockResolvedValueOnce([]);
    await expect(service.retrieve(input)).rejects.toMatchObject({
      code: 'RECOMMENDATION_INDEX_INCOMPLETE',
    });
    expect(embeddings.findRecommendationNeighbors).not.toHaveBeenCalled();
  });

  it('rejects profile drift and never publishes mixed-identity retrieval', async () => {
    const { service, input, embeddings } = setup();
    embeddings.getProfile.mockResolvedValueOnce({ ...profile, device: 'cpu' });
    await expect(service.retrieve(input)).rejects.toMatchObject({
      code: 'RECOMMENDATION_EMBEDDING_PROFILE_CHANGED',
    });
    expect(embeddings.findRecommendationNeighbors).not.toHaveBeenCalled();
  });

  it('requires real occupational CV text before initializing embeddings', async () => {
    const { service, input, embeddings } = setup();
    input.parseRun.rawText = '';
    await expect(service.retrieve(input)).rejects.toMatchObject({
      code: 'RECOMMENDATION_SOURCE_TEXT_MISSING',
    });
    expect(embeddings.prepareProfile).not.toHaveBeenCalled();
  });

  it('rejects an unsupported embedding dimension before indexing', async () => {
    const { service, input, embeddings } = setup();
    embeddings.prepareProfile.mockResolvedValueOnce({
      ...profile,
      outputDimension: 768,
    });
    await expect(service.retrieve(input)).rejects.toMatchObject({
      code: 'RECOMMENDATION_EMBEDDING_PROFILE_INVALID',
    });
    expect(embeddings.ensureMany).not.toHaveBeenCalled();
  });

  it('revalidates shortlisted pinned sources after semantic retrieval', async () => {
    const { service, input, embeddings, sources } = setup();
    embeddings.findRecommendationNeighbors.mockImplementationOnce(async () => {
      sources[0]!.title = 'Changed source';
      return [{ jobVersionId: 1n, documentId: 1n, similarity: 0.8 }];
    });
    await expect(service.retrieve(input)).rejects.toMatchObject({
      code: 'RECOMMENDATION_CORPUS_CHANGED',
    });
  });

  it('requests only successful intelligence matching the pinned source hash', async () => {
    const { service, input, sources, repository } = setup();
    await service.retrieveFrozenManifest(input);
    expect(
      repository.findSuccessfulRecommendationIntelligence,
    ).toHaveBeenCalledWith([
      { jobVersionId: 1n, sourceHash: jobIntelligenceSourceHash(sources[0]!) },
    ]);
  });

  it('accounts for empty job contexts without pretending they were indexed', async () => {
    const { service, input, sources } = setup(2);
    Object.assign(sources[0]!, {
      title: '',
      description: '',
      responsibilities: null,
    });
    input.manifest = sources.map(manifestEntry);
    const result = await service.retrieve(input);
    expect(result).toMatchObject({
      eligibleTotal: 2,
      indexedTotal: 1,
      retrievedTotal: 1,
      warnings: ['RECOMMENDATION_EMPTY_JOB_CONTEXTS:1'],
    });
    expect(result.items[0]!.jobVersionId).toBe(2n);
  });
});
