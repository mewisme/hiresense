import { describe, expect, it } from '@jest/globals';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import {
  CandidateJobRecommendationRunsRepository,
  type CheckpointRecommendationAssessmentInput,
  type CheckpointRecommendationRetrievalInput,
} from './candidate-job-recommendation-runs.repository';

type Row = Record<string, unknown>;
type Query = {
  where?: Row;
  data?: Row;
  orderBy?: Row | Row[];
  take?: number;
};

const hash = (value: string) => value.repeat(64);
const createInput: Prisma.CandidateJobRecommendationRunUncheckedCreateInput = {
  candidateProfileId: 1n,
  resumeId: 2n,
  resumeVersionId: 3n,
  resumeParseRunId: 4n,
  requestHash: hash('a'),
  sourceHash: hash('b'),
  corpusHash: hash('c'),
  policyVersion: 'grounded-recommendations-v1',
  filters: {},
  sourceManifest: {},
  corpusManifest: {},
  expiresAt: new Date(Date.now() + 15 * 60_000),
};

function retrieval(
  ids: bigint[] = [10n, 11n],
): CheckpointRecommendationRetrievalInput {
  return {
    eligibleTotal: ids.length,
    indexedTotal: ids.length,
    embeddingProfile: { revision: 'immutable-embedding-revision' },
    items: ids.map((jobVersionId, index) => ({
      jobVersionId,
      jobSourceHash: hash('d'),
      inputHash: hash('e'),
      retrievalSimilarity: 0.9 - index / 10,
      sourceEvidence: { source: jobVersionId.toString() },
    })),
  };
}

function success(
  relevance:
    | 'DIRECT_RELEVANCE'
    | 'LOW_RELEVANCE'
    | 'INSUFFICIENT_EVIDENCE' = 'DIRECT_RELEVANCE',
): CheckpointRecommendationAssessmentInput {
  return {
    assessmentStatus: 'SUCCEEDED',
    assessmentKey: hash('f'),
    relevance,
    assessment: { validated: true },
    selectedUnitManifest: { resume: ['r1'], job: ['j1'] },
  };
}

// Stateful transactional storage exercises observable repository state, not
// delegate-call echoes. PostgreSQL lock/concurrency behavior also needs DB smoke coverage.
function storage() {
  let runs: Row[] = [];
  let items: Row[] = [];
  let sequence = 1n;
  let transactions = Promise.resolve();
  const candidates = new Set([1n, 8n]);

  function seedRun(data: Row = {}) {
    const id = sequence++;
    const row: Row = {
      ...createInput,
      id,
      publicId: `run-${id}`,
      status: 'PENDING',
      phase: 'RETRIEVING',
      completion: null,
      configuredModelFingerprint: null,
      embeddingProfile: null,
      llmProfile: null,
      eligibleTotal: 0,
      indexedTotal: 0,
      retrievedTotal: 0,
      assessedTotal: 0,
      assessmentFailedTotal: 0,
      rankedTotal: 0,
      warnings: [],
      claimToken: null,
      heartbeatAt: null,
      startedAt: null,
      completedAt: null,
      createdAt: new Date(),
      errorCode: null,
      errorMessage: null,
      ...data,
    };
    runs.push(row);
    return row;
  }

  function matches(row: Row, where: Row = {}): boolean {
    return Object.entries(where).every(([field, value]) => {
      if (value === undefined) return true;
      if (field === 'OR')
        return (value as Row[]).some((part) => matches(row, part));
      if (field === 'run') {
        const run = runs.find((entry) => entry.id === row.runId);
        return !!run && matches(run, value as Row);
      }
      if (field === 'runId_jobVersionId') return matches(row, value as Row);
      if (
        value !== null &&
        typeof value === 'object' &&
        !(value instanceof Date)
      ) {
        const predicate = value as Row;
        const actual = row[field];
        if ('in' in predicate)
          return (predicate.in as unknown[]).includes(actual);
        if ('notIn' in predicate)
          return !(predicate.notIn as unknown[]).includes(actual);
        if ('gt' in predicate)
          return actual instanceof Date && actual > (predicate.gt as Date);
        if ('lte' in predicate)
          return actual instanceof Date && actual <= (predicate.lte as Date);
        throw new Error(`Unsupported storage predicate: ${field}`);
      }
      return row[field] === value;
    });
  }

  function apply(row: Row, data: Row = {}) {
    for (const [key, value] of Object.entries(data)) {
      if (value !== undefined)
        row[key] = value === Prisma.DbNull ? null : value;
    }
  }

  function select(rows: Row[], query: Query = {}) {
    const result = rows.filter((row) => matches(row, query.where));
    const orderBy = query.orderBy ? [query.orderBy].flat() : [];
    result.sort((left, right) => {
      for (const order of orderBy) {
        const [field, direction] = Object.entries(order)[0];
        if (field === 'jobVersion') continue;
        const a = left[field];
        const b = right[field];
        if (a === b) continue;
        if (a == null || b == null) {
          const nullsLast =
            typeof direction === 'object' &&
            (direction as Row).nulls === 'last';
          return a == null ? (nullsLast ? 1 : -1) : nullsLast ? -1 : 1;
        }
        const ascending =
          direction === 'asc' ||
          (typeof direction === 'object' && (direction as Row).sort === 'asc');
        let compared: number;
        if (a instanceof Date && b instanceof Date) {
          compared = a.getTime() < b.getTime() ? -1 : 1;
        } else if (typeof a === 'bigint' && typeof b === 'bigint') {
          compared = a < b ? -1 : 1;
        } else if (typeof a === 'number' && typeof b === 'number') {
          compared = a < b ? -1 : 1;
        } else {
          compared = String(a).localeCompare(String(b));
        }
        return ascending ? compared : -compared;
      }
      return 0;
    });
    return result
      .slice(0, query.take ?? result.length)
      .map((row) => structuredClone(row));
  }

  function updateMany(rows: Row[], query: Query) {
    const found = rows.filter((row) => matches(row, query.where));
    found.forEach((row) => apply(row, query.data));
    return { count: found.length };
  }

  function updateManyAndReturn(rows: Row[], query: Query) {
    const found = rows.filter((row) => matches(row, query.where));
    found.forEach((row) => apply(row, query.data));
    return found.map((row) => ({ publicId: row.publicId }));
  }

  function update(rows: Row[], query: Query) {
    const row = rows.find((entry) => matches(entry, query.where));
    if (!row) throw new Error('Missing storage row');
    apply(row, query.data);
    return structuredClone(row);
  }

  const db = {
    candidateJobRecommendationRun: {
      create: async ({ data }: { data: Row }) => structuredClone(seedRun(data)),
      findUnique: async (query: Query) => select(runs, query)[0] ?? null,
      findFirst: async (query: Query) => select(runs, query)[0] ?? null,
      findMany: async (query: Query) => select(runs, query),
      updateMany: async (query: Query) => updateMany(runs, query),
      updateManyAndReturn: async (query: Query) =>
        updateManyAndReturn(runs, query),
      update: async (query: Query) => update(runs, query),
    },
    candidateJobRecommendationItem: {
      findMany: async (query: Query) => select(items, query),
      findFirst: async (query: Query) => select(items, query)[0] ?? null,
      count: async (query: Query) =>
        items.filter((row) => matches(row, query.where)).length,
      createMany: async ({ data }: { data: Row[] }) => {
        items.push(
          ...data.map((entry) => ({
            id: sequence++,
            assessmentKey: null,
            relevance: null,
            assessment: null,
            selectedUnitManifest: null,
            errorCode: null,
            rank: null,
            ...entry,
          })),
        );
        return { count: data.length };
      },
      deleteMany: async (query: Query) => {
        const before = items.length;
        items = items.filter((row) => !matches(row, query.where));
        return { count: before - items.length };
      },
      updateMany: async (query: Query) => updateMany(items, query),
      update: async (query: Query) => update(items, query),
    },
    $queryRaw: async (sql: Prisma.Sql) => {
      if (sql.text.includes('FROM candidate_profiles')) {
        return candidates.has(sql.values[0] as bigint)
          ? [{ id: sql.values[0] }]
          : [];
      }
      const [id, claimToken] = sql.values;
      return runs
        .filter(
          (row) =>
            row.id === id &&
            row.status === 'PROCESSING' &&
            row.claimToken === claimToken,
        )
        .map((row) => ({ id: row.id }));
    },
    $executeRaw: async (sql: Prisma.Sql) => {
      const runId = sql.values[sql.values.length - 1];
      let count = 0;
      for (let index = 0; index < sql.values.length - 1; index += 2) {
        const jobVersionId = sql.values[index];
        const field = sql.text.includes('SET retrieval_similarity')
          ? 'retrievalSimilarity'
          : 'rank';
        count += updateMany(items, {
          where: { runId, jobVersionId },
          data: { [field]: sql.values[index + 1] },
        }).count;
      }
      return count;
    },
    $transaction: async <T>(callback: (tx: object) => Promise<T>) => {
      const { promise, resolve } = Promise.withResolvers<void>();
      const previous = transactions;
      transactions = promise;
      await previous;
      const snapshot = structuredClone({ runs, items });
      try {
        return await callback(db);
      } catch (error) {
        runs = snapshot.runs;
        items = snapshot.items;
        throw error;
      } finally {
        resolve();
      }
    },
  };
  const repository = new CandidateJobRecommendationRunsRepository(
    db as unknown as PrismaService,
  );
  return {
    repository,
    seedRun,
    run: (id: bigint) => structuredClone(runs.find((row) => row.id === id)),
    items: () => structuredClone(items),
  };
}

async function claimedRun() {
  const state = storage();
  const run = state.seedRun();
  const claim = await state.repository.claim(run.publicId as string);
  if (!claim?.claimToken) throw new Error('Expected owned claim');
  return {
    ...state,
    id: claim.id,
    publicId: claim.publicId,
    token: claim.claimToken,
  };
}

async function retrievedRun() {
  const state = await claimedRun();
  await state.repository.checkpointRetrieval(
    state.id,
    state.token,
    retrieval(),
  );
  await state.repository.updateProfiles(state.id, state.token, {
    llmProfile: { revision: 'immutable-llm-revision' },
  });
  return state;
}

describe('CandidateJobRecommendationRunsRepository', () => {
  it('serializes candidate prepare/reuse so concurrent identical starts create one run', async () => {
    const state = storage();
    const prepare = () =>
      state.repository.prepare(1n, async (tx) => {
        const reused = await state.repository.findReusable(
          1n,
          createInput.requestHash,
          tx,
        );
        await Promise.resolve();
        return reused ?? state.repository.create(createInput, tx);
      });
    const [first, second] = await Promise.all([prepare(), prepare()]);
    expect(first.id).toBe(second.id);
    expect(await state.repository.findPendingIds()).toEqual([first.publicId]);
    await expect(
      state.repository.prepare(99n, async () => 'unlocked'),
    ).rejects.toThrow('Candidate profile not found');
  });

  it('claims once and never resets a healthy processing run on duplicate delivery', async () => {
    const state = storage();
    const pending = state.seedRun();
    const claims = await Promise.all([
      state.repository.claim(pending.publicId as string),
      state.repository.claim(pending.publicId as string),
    ]);
    expect(claims.filter(Boolean)).toHaveLength(1);
    const winner = claims.find((claim) => claim !== null);
    expect(winner?.claimToken).toMatch(/^[0-9a-f-]{36}$/);
    expect(state.run(pending.id as bigint)).toMatchObject({
      status: 'PROCESSING',
      claimToken: winner?.claimToken,
      phase: 'RETRIEVING',
    });
    expect(await state.repository.claim('missing')).toBeNull();
  });

  it('recovers by heartbeat, replaces the claim, and fences every old-owner write', async () => {
    const state = await retrievedRun();
    await state.repository.checkpointAssessment(
      state.id,
      state.token,
      10n,
      success(),
    );
    expect(
      await state.repository.resetStaleProcessingToPending(new Date(0)),
    ).toEqual([]);
    expect(
      await state.repository.resetStaleProcessingToPending(
        new Date(Date.now() + 60_000),
      ),
    ).toEqual([state.publicId]);
    const recovered = await state.repository.claim(state.publicId);
    if (!recovered?.claimToken) throw new Error('Expected recovery claim');
    expect(recovered.claimToken).not.toBe(state.token);
    const before = state.items();
    expect(await state.repository.heartbeat(state.id, state.token)).toBe(false);
    expect(
      await state.repository.checkpointRetrieval(
        state.id,
        state.token,
        retrieval([]),
      ),
    ).toBe(false);
    expect(
      await state.repository.checkpointAssessment(state.id, state.token, 10n, {
        assessmentStatus: 'FAILED',
        errorCode: 'LLM_TIMEOUT',
      }),
    ).toBe(false);
    expect(
      await state.repository.updateProfiles(state.id, state.token, {
        llmProfile: {},
      }),
    ).toBe(false);
    expect(
      await state.repository.markRetryPending(state.id, state.token, {
        errorCode: 'LLM_BUSY',
        errorMessage: 'Assessment is busy.',
      }),
    ).toBe(false);
    expect(
      await state.repository.finalize(state.id, state.token, {
        status: 'FAILED',
        errorCode: 'LLM_DISABLED',
        ranks: [],
      }),
    ).toBe(false);
    expect(state.items()).toEqual(before);
    expect(state.run(state.id)).toMatchObject({
      claimToken: recovered.claimToken,
      assessedTotal: 1,
      llmProfile: { revision: 'immutable-llm-revision' },
    });
    expect(
      await state.repository.heartbeat(state.id, recovered.claimToken),
    ).toBe(true);
    expect(
      await state.repository.updateProfiles(999n, recovered.claimToken, {}),
    ).toBe(false);
  });

  it('does not reclaim a long-running worker whose heartbeat remains current', async () => {
    const state = storage();
    const old = new Date(Date.now() - 60 * 60_000);
    const run = state.seedRun({
      status: 'PROCESSING',
      createdAt: old,
      startedAt: old,
      heartbeatAt: new Date(),
      claimToken: '11111111-1111-4111-8111-111111111111',
    });
    const cutoff = new Date(Date.now() - 60_000);
    expect(
      await state.repository.resetStaleProcessingToPending(cutoff),
    ).toEqual([]);
    expect(state.run(run.id as bigint)?.status).toBe('PROCESSING');
  });

  it('counts assessment outcomes idempotently and retains them through retrieval/retry', async () => {
    const state = await retrievedRun();
    await state.repository.checkpointAssessment(
      state.id,
      state.token,
      10n,
      success(),
    );
    await state.repository.checkpointAssessment(
      state.id,
      state.token,
      10n,
      success(),
    );
    const failure: CheckpointRecommendationAssessmentInput = {
      assessmentStatus: 'FAILED',
      errorCode: 'PAIR_ASSESSMENT_INVALID_EVIDENCE',
    };
    await state.repository.checkpointAssessment(
      state.id,
      state.token,
      11n,
      failure,
    );
    await state.repository.checkpointAssessment(
      state.id,
      state.token,
      11n,
      failure,
    );
    expect(
      await state.repository.checkpointAssessment(
        state.id,
        state.token,
        999n,
        success(),
      ),
    ).toBe(false);
    expect(state.run(state.id)).toMatchObject({
      assessedTotal: 1,
      assessmentFailedTotal: 1,
    });
    const before = state.items();
    await state.repository.checkpointRetrieval(
      state.id,
      state.token,
      retrieval(),
    );
    expect(state.items()).toEqual(before);
    expect(
      await state.repository.markRetryPending(state.id, state.token, {
        errorCode: 'LLM_BUSY',
        errorMessage: 'Assessment is busy.',
      }),
    ).toBe(true);
    expect(state.run(state.id)).toMatchObject({
      status: 'PENDING',
      claimToken: null,
      assessedTotal: 1,
      assessmentFailedTotal: 1,
      llmProfile: { revision: 'immutable-llm-revision' },
    });
    const resumed = await state.repository.claim(state.publicId);
    expect(resumed?.claimToken).not.toBe(state.token);
    expect(state.items()).toEqual(before);
    if (!resumed?.claimToken) throw new Error('Expected resumed claim');
    await state.repository.checkpointAssessment(
      state.id,
      resumed.claimToken,
      11n,
      success('LOW_RELEVANCE'),
    );
    expect(state.run(state.id)).toMatchObject({
      assessedTotal: 2,
      assessmentFailedTotal: 0,
    });
  });

  it('refreshes semantic order without destroying same-input assessment evidence', async () => {
    const state = await retrievedRun();
    await state.repository.checkpointAssessment(
      state.id,
      state.token,
      10n,
      success(),
    );
    const next = retrieval();
    next.items = next.items.map((item) => ({
      ...item,
      retrievalSimilarity: item.jobVersionId === 10n ? 0.2 : 0.95,
    }));
    await state.repository.checkpointRetrieval(state.id, state.token, next);
    expect(
      (await state.repository.listItems(state.id)).map(
        (item) => item.jobVersionId,
      ),
    ).toEqual([11n, 10n]);
    expect(
      state.items().find((item) => item.jobVersionId === 10n),
    ).toMatchObject({
      assessmentStatus: 'SUCCEEDED',
      assessmentKey: hash('f'),
      sourceEvidence: { source: '10' },
      retrievalSimilarity: 0.2,
    });
    expect(state.run(state.id)).toMatchObject({
      assessedTotal: 1,
      retrievedTotal: 2,
    });
  });

  it('invalidates only changed retrieval identities and removes pairs outside the complete checkpoint', async () => {
    const state = await retrievedRun();
    await state.repository.checkpointAssessment(
      state.id,
      state.token,
      10n,
      success(),
    );
    await state.repository.checkpointAssessment(
      state.id,
      state.token,
      11n,
      success(),
    );
    const next = retrieval([10n]);
    next.items = next.items.map((item) => ({ ...item, inputHash: hash('9') }));
    await state.repository.checkpointRetrieval(state.id, state.token, next);
    expect(state.items()).toHaveLength(1);
    expect(state.items()[0]).toMatchObject({
      jobVersionId: 10n,
      assessmentStatus: 'PENDING',
      assessment: null,
      assessmentKey: null,
      rank: null,
    });
    expect(state.run(state.id)).toMatchObject({
      retrievedTotal: 1,
      assessedTotal: 0,
      assessmentFailedTotal: 0,
    });
  });

  it('publishes only complete valid ranks atomically and supports successful assessed-empty results', async () => {
    const state = await retrievedRun();
    await state.repository.checkpointAssessment(
      state.id,
      state.token,
      10n,
      success(),
    );
    await state.repository.checkpointAssessment(
      state.id,
      state.token,
      11n,
      success('LOW_RELEVANCE'),
    );
    await expect(
      state.repository.finalize(state.id, state.token, {
        status: 'SUCCEEDED',
        completion: 'COMPLETE',
        ranks: [{ jobVersionId: 11n, rank: 1 }],
      }),
    ).rejects.toThrow('Invalid recommendation final publication');
    expect(state.items().every((item) => item.rank === null)).toBe(true);
    expect(state.run(state.id)?.status).toBe('PROCESSING');
    expect(
      await state.repository.finalize(state.id, state.token, {
        status: 'SUCCEEDED',
        completion: 'COMPLETE',
        ranks: [{ jobVersionId: 10n, rank: 1 }],
      }),
    ).toBe(true);
    expect(state.items().find((item) => item.jobVersionId === 10n)?.rank).toBe(
      1,
    );
    expect(state.run(state.id)).toMatchObject({
      status: 'SUCCEEDED',
      phase: 'COMPLETE',
      completion: 'COMPLETE',
      claimToken: null,
      rankedTotal: 1,
      assessedTotal: 2,
    });
    expect(await state.repository.heartbeat(state.id, state.token)).toBe(false);
    const empty = await retrievedRun();
    await empty.repository.checkpointAssessment(
      empty.id,
      empty.token,
      10n,
      success('LOW_RELEVANCE'),
    );
    await empty.repository.checkpointAssessment(
      empty.id,
      empty.token,
      11n,
      success('INSUFFICIENT_EVIDENCE'),
    );
    expect(
      await empty.repository.finalize(empty.id, empty.token, {
        status: 'SUCCEEDED',
        completion: 'COMPLETE',
        ranks: [],
      }),
    ).toBe(true);
    expect(empty.run(empty.id)).toMatchObject({
      status: 'SUCCEEDED',
      rankedTotal: 0,
      assessedTotal: 2,
    });
  });

  it('checkpoints indexing only under the current claim and before shortlist publication', async () => {
    const state = await claimedRun();
    expect(
      await state.repository.checkpointIndexing(state.id, state.token, {
        eligibleTotal: 20,
        indexedTotal: 8,
      }),
    ).toBe(true);
    expect(state.run(state.id)).toMatchObject({
      eligibleTotal: 20,
      indexedTotal: 8,
    });
    expect(
      await state.repository.checkpointIndexing(
        state.id,
        '00000000-0000-0000-0000-000000000000',
        {
          eligibleTotal: 20,
          indexedTotal: 16,
        },
      ),
    ).toBe(false);
    await state.repository.checkpointRetrieval(
      state.id,
      state.token,
      retrieval(),
    );
    expect(
      await state.repository.checkpointIndexing(state.id, state.token, {
        eligibleTotal: 20,
        indexedTotal: 16,
      }),
    ).toBe(false);
    expect(state.run(state.id)).toMatchObject({
      phase: 'ASSESSING',
      indexedTotal: 2,
    });
  });

  it('retains closed-job judgments without publishing them and starts cache expiry on completion', async () => {
    const state = await retrievedRun();
    await state.repository.checkpointAssessment(
      state.id,
      state.token,
      10n,
      success(),
    );
    await state.repository.checkpointAssessment(
      state.id,
      state.token,
      11n,
      success(),
    );
    const expiresAt = new Date(Date.now() + 15 * 60_000);
    expect(
      await state.repository.finalize(state.id, state.token, {
        status: 'SUCCEEDED',
        completion: 'COMPLETE',
        eligibleJobVersionIds: [10n],
        ranks: [{ jobVersionId: 10n, rank: 1 }],
        expiresAt,
      }),
    ).toBe(true);
    expect(
      state.items().find((item) => item.jobVersionId === 11n),
    ).toMatchObject({
      assessmentStatus: 'SUCCEEDED',
      relevance: 'DIRECT_RELEVANCE',
      rank: null,
    });
    expect(state.run(state.id)).toMatchObject({
      rankedTotal: 1,
      assessedTotal: 2,
      expiresAt,
    });
  });

  it('abandons mixed-profile judgments atomically without discarding frozen provisional evidence', async () => {
    const state = await retrievedRun();
    await state.repository.checkpointAssessment(
      state.id,
      state.token,
      10n,
      success(),
    );
    await state.repository.checkpointAssessment(state.id, state.token, 11n, {
      assessmentStatus: 'FAILED',
      errorCode: 'LLM_TIMEOUT',
    });
    const before = state.items();
    expect(
      await state.repository.resetAssessmentsForProfile(
        state.id,
        '00000000-0000-0000-0000-000000000000',
        { revision: 'different' },
      ),
    ).toBe(false);
    expect(state.run(state.id)).toMatchObject({
      assessedTotal: 1,
      assessmentFailedTotal: 1,
    });
    expect(
      await state.repository.resetAssessmentsForProfile(state.id, state.token, {
        revision: 'different',
      }),
    ).toBe(true);
    for (const previous of before) {
      expect(
        state.items().find((item) => item.id === previous.id),
      ).toMatchObject({
        assessmentStatus: 'PENDING',
        assessmentKey: null,
        relevance: null,
        sourceEvidence: previous.sourceEvidence,
        inputHash: previous.inputHash,
        retrievalSimilarity: previous.retrievalSimilarity,
        rank: null,
      });
    }
    expect(state.run(state.id)).toMatchObject({
      phase: 'ASSESSING',
      llmProfile: { revision: 'different' },
      assessedTotal: 0,
      assessmentFailedTotal: 0,
      rankedTotal: 0,
    });
  });

  it('retains provisional evidence on model failure and records partial success accurately', async () => {
    const failed = await retrievedRun();
    const before = failed.items();
    expect(
      await failed.repository.finalize(failed.id, failed.token, {
        status: 'FAILED',
        errorCode: 'LLM_DISABLED',
        errorMessage: 'Assessment is unavailable.',
        warnings: ['ASSESSMENT_UNAVAILABLE'],
        ranks: [],
      }),
    ).toBe(true);
    expect(failed.items()).toEqual(before);
    expect(failed.run(failed.id)).toMatchObject({
      status: 'FAILED',
      phase: 'COMPLETE',
      completion: null,
      claimToken: null,
      rankedTotal: 0,
      warnings: ['ASSESSMENT_UNAVAILABLE'],
      errorCode: 'LLM_DISABLED',
    });
    const partial = await retrievedRun();
    await partial.repository.checkpointAssessment(
      partial.id,
      partial.token,
      10n,
      success(),
    );
    await partial.repository.checkpointAssessment(
      partial.id,
      partial.token,
      11n,
      {
        assessmentStatus: 'FAILED',
        errorCode: 'PAIR_ASSESSMENT_INVALID_OUTPUT',
      },
    );
    expect(
      await partial.repository.finalize(partial.id, partial.token, {
        status: 'SUCCEEDED',
        completion: 'PARTIAL',
        ranks: [{ jobVersionId: 10n, rank: 1 }],
      }),
    ).toBe(true);
    expect(partial.run(partial.id)).toMatchObject({
      status: 'SUCCEEDED',
      completion: 'PARTIAL',
      assessedTotal: 1,
      assessmentFailedTotal: 1,
      rankedTotal: 1,
    });
  });

  it('scopes reusable runs and exact successful assessment keys to their owner', async () => {
    const state = await retrievedRun();
    await state.repository.checkpointAssessment(
      state.id,
      state.token,
      10n,
      success(),
    );
    expect(
      await state.repository.findSuccessfulAssessment(1n, hash('f')),
    ).toMatchObject({ jobVersionId: 10n });
    expect(
      await state.repository.findSuccessfulAssessment(8n, hash('f')),
    ).toBeNull();
    expect(
      await state.repository.findSuccessfulAssessment(1n, hash('0')),
    ).toBeNull();
    expect(await state.repository.findOwned(state.publicId, 8n)).toBeNull();
    expect(await state.repository.findOwned(state.publicId, 1n)).toMatchObject({
      id: state.id,
    });
    const expired = state.seedRun({
      status: 'SUCCEEDED',
      expiresAt: new Date(0),
      createdAt: new Date(Date.now() + 1),
    });
    state.seedRun({
      candidateProfileId: 8n,
      createdAt: new Date(Date.now() + 2),
    });
    state.seedRun({ status: 'FAILED', createdAt: new Date(Date.now() + 3) });
    expect(
      await state.repository.findReusable(1n, createInput.requestHash),
    ).toMatchObject({ id: state.id });
    expect(await state.repository.findReusable(1n, hash('0'))).toBeNull();
    expect(
      await state.repository.findByPublicId(expired.publicId as string),
    ).toMatchObject({ id: expired.id });
    const fresh = state.seedRun({
      status: 'SUCCEEDED',
      createdAt: new Date(Date.now() + 4),
    });
    expect(
      await state.repository.findReusable(1n, createInput.requestHash),
    ).toMatchObject({ id: fresh.id });
  });

  it('handles zero eligible jobs without an inference identity and rejects oversized retrieval atomically', async () => {
    const state = await claimedRun();
    await expect(
      state.repository.checkpointRetrieval(
        state.id,
        state.token,
        retrieval(
          Array.from({ length: 51 }, (_, index) => BigInt(index + 100)),
        ),
      ),
    ).rejects.toThrow('Invalid recommendation retrieval checkpoint');
    expect(state.items()).toEqual([]);
    expect(state.run(state.id)?.phase).toBe('RETRIEVING');
    expect(
      await state.repository.checkpointRetrieval(state.id, state.token, {
        eligibleTotal: 0,
        indexedTotal: 0,
        items: [],
      }),
    ).toBe(true);
    expect(
      await state.repository.finalize(state.id, state.token, {
        status: 'SUCCEEDED',
        completion: 'COMPLETE',
        ranks: [],
      }),
    ).toBe(true);
    expect(await state.repository.listItems(state.id)).toEqual([]);
    expect(state.run(state.id)).toMatchObject({
      status: 'SUCCEEDED',
      llmProfile: null,
      rankedTotal: 0,
    });
  });
});
