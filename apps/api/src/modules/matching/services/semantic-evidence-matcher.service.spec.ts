import type {
  EmbeddingProfileIdentity,
  EmbeddingRequest,
  EmbeddingResponse,
  SemanticMatchRequest,
} from '@hiresense/types';
import { describe, expect, it, jest } from '@jest/globals';
import type { AiInferenceService } from '../../../infrastructure/ai/ai-inference.service';
import { SemanticEvidenceMatcherService } from './semantic-evidence-matcher.service';

const profile: EmbeddingProfileIdentity = {
  provider: 'fake',
  model: 'test/semantic',
  revision: 'rev-1',
  device: 'cpu',
  dtype: 'float32',
  outputDimension: 3,
  maxLength: 128,
  normalized: true,
  configHash: 'a'.repeat(64),
};

function createMatcher(
  queryVectors: number[][],
  documentVectors: number[][],
  options: { documentProfile?: EmbeddingProfileIdentity } = {},
) {
  const calls: EmbeddingRequest[] = [];
  const embed = jest.fn(async (input: EmbeddingRequest) => {
    calls.push(input);
    const source =
      input.task === 'retrieval_query' ? queryVectors : documentVectors;
    const offset = input.task === 'retrieval_query' ? 0 : documentOffset;
    documentOffset =
      input.task === 'retrieval_query'
        ? documentOffset
        : documentOffset + input.texts.length;
    return {
      profile:
        input.task === 'retrieval_document' && options.documentProfile
          ? options.documentProfile
          : profile,
      task: input.task!,
      embeddings: input.texts.map((_text, index) => ({
        inputHash: String(offset + index).padStart(64, '0'),
        vector: source[offset + index]!,
      })),
    } satisfies EmbeddingResponse;
  });
  let documentOffset = 0;
  const service = new SemanticEvidenceMatcherService({
    embed,
  } as unknown as AiInferenceService);
  return { service, calls, embed };
}

function request(
  overrides: Partial<SemanticMatchRequest> = {},
): SemanticMatchRequest {
  return {
    requirements: [{ id: 'r', text: 'Python', kind: 'SKILL' }],
    evidence: [{ id: 'e', text: 'Python', kind: 'SKILL' }],
    matchedThreshold: 0.7,
    partialThreshold: 0.6,
    ...overrides,
  };
}

describe('SemanticEvidenceMatcherService', () => {
  it('maps the best evidence to matched, partial and missing', async () => {
    const { service, calls } = createMatcher(
      [
        [1, 0, 0],
        [0, 1, 0],
        [0, 0, 1],
      ],
      [
        [1, 0, 0],
        [0, 0.7, -0.7],
        [-1, 0, 0],
      ],
    );

    const response = await service.match({
      requirements: [
        { id: 'python', text: 'Python', kind: 'SKILL' },
        { id: 'analysis', text: 'Financial analysis', kind: 'SKILL' },
        { id: 'nursing', text: 'Nursing', kind: 'SKILL' },
      ],
      evidence: [
        { id: 'e-python', text: 'Python', kind: 'SKILL' },
        { id: 'e-analysis', text: 'Phân tích tài chính', kind: 'EXPERIENCE' },
        { id: 'e-other', text: 'Warehouse operations', kind: 'RESPONSIBILITY' },
      ],
      matchedThreshold: 0.9,
      partialThreshold: 0.65,
    });

    expect(response.results.map((item) => item.status)).toEqual([
      'MATCHED',
      'PARTIAL',
      'MISSING',
    ]);
    expect(response.results[0]!.similarity).toBeCloseTo(1, 10);
    expect(response.results[0]!.normalizedScore).toBe(100);
    expect(response.results[1]!.evidence).toMatchObject({
      id: 'e-analysis',
      text: 'Phân tích tài chính',
      kind: 'EXPERIENCE',
      inputHash: '1'.padStart(64, '0'),
    });
    expect(response.results[1]!.similarity).toBeCloseTo(0.7071067811865475, 10);
    expect(response.results[1]!.normalizedScore).toBe(70.71);
    // Best of the three documents for "nursing" is the first orthogonal one.
    expect(response.results[2]!.similarity).toBe(0);
    expect(response.results[2]!.normalizedScore).toBe(0);
    expect(response.results[2]!.evidence!.id).toBe('e-python');
    expect(calls.map((call) => call.task)).toEqual([
      'retrieval_query',
      'retrieval_document',
    ]);
    expect(calls[0]!.texts).toEqual([
      'Python',
      'Financial analysis',
      'Nursing',
    ]);
  });

  it('ignores broad section evidence for skill requirements', async () => {
    const { service, calls } = createMatcher([[1, 0]], []);
    const response = await service.match(
      request({
        requirements: [{ id: 'go', text: 'Go', kind: 'SKILL' }],
        evidence: [
          {
            id: 'summary',
            text: 'Experienced software developer',
            kind: 'SUMMARY',
          },
        ],
      }),
    );

    expect(response.results[0]).toMatchObject({
      requirementId: 'go',
      status: 'UNKNOWN',
      similarity: null,
      normalizedScore: null,
      evidence: null,
    });
    expect(calls).toHaveLength(1);
  });

  it('reports empty evidence as UNKNOWN, not MISSING', async () => {
    const { service, calls } = createMatcher([[1, 0]], []);
    const response = await service.match(request({ evidence: [] }));
    expect(response.results[0]).toMatchObject({
      status: 'UNKNOWN',
      evidence: null,
      requirementInputHash: '0'.repeat(64),
    });
    expect(calls).toHaveLength(1);
  });

  it('returns the model and threshold identity', async () => {
    const { service } = createMatcher([[1, 0]], [[1, 0]]);
    const response = await service.match({
      requirements: [{ id: 'r', text: 'Kế toán', kind: 'DOMAIN' }],
      evidence: [{ id: 'e', text: 'Accounting', kind: 'EXPERIENCE' }],
      matchedThreshold: 0.85,
      partialThreshold: 0.7,
    });
    expect(response.profile).toEqual(profile);
    expect(response.thresholds).toEqual({ matched: 0.85, partial: 0.7 });
  });

  it('applies thresholds inclusively', async () => {
    const { service } = createMatcher(
      [
        [1, 0],
        [1, 0],
      ],
      [
        [1, 0],
        [0, 1],
      ],
    );
    const response = await service.match({
      requirements: [
        { id: 'first', text: 'A', kind: 'OTHER' },
        { id: 'second', text: 'B', kind: 'OTHER' },
      ],
      evidence: [
        { id: 'one', text: 'one', kind: 'EXPERIENCE' },
        { id: 'two', text: 'two', kind: 'SUMMARY' },
      ],
      matchedThreshold: 1,
      partialThreshold: 0,
    });
    // Each requirement scores against both evidence vectors and keeps the
    // best: cos([1,0],[1,0]) === matched threshold -> MATCHED.
    expect(response.results.map((item) => item.status)).toEqual([
      'MATCHED',
      'MATCHED',
    ]);

    const partial = createMatcher([[1, 0]], [[0, 1]]);
    const equalToPartial = await partial.service.match(
      request({ matchedThreshold: 0.5, partialThreshold: 0 }),
    );
    // cos = 0 equals the partial threshold -> PARTIAL, not MISSING.
    expect(equalToPartial.results[0]).toMatchObject({
      status: 'PARTIAL',
      similarity: 0,
      normalizedScore: 0,
    });
  });

  it('keeps the first evidence when similarities tie', async () => {
    const { service } = createMatcher(
      [[1, 0]],
      [
        [2, 0],
        [1, 0],
      ],
    );
    const response = await service.match(
      request({
        evidence: [
          { id: 'first', text: 'first', kind: 'SKILL' },
          { id: 'second', text: 'second', kind: 'SKILL' },
        ],
      }),
    );
    expect(response.results[0]!.evidence!.id).toBe('first');
    expect(response.results[0]!.evidence!.inputHash).toBe('0'.repeat(64));
  });

  it('embeds each compatible evidence once across requirements', async () => {
    const { service, calls } = createMatcher(
      [
        [1, 0],
        [0, 1],
      ],
      [
        [1, 0],
        [0, 1],
        [1, 1],
      ],
    );
    await service.match({
      requirements: [
        { id: 'skill', text: 'Skill', kind: 'SKILL' },
        { id: 'resp', text: 'Resp', kind: 'RESPONSIBILITY' },
      ],
      evidence: [
        { id: 'skill-ev', text: 'skill ev', kind: 'SKILL' },
        { id: 'exp-ev', text: 'exp ev', kind: 'EXPERIENCE' },
        { id: 'section', text: 'section ev', kind: 'SECTION' },
      ],
      matchedThreshold: 0.7,
      partialThreshold: 0.6,
    });
    // SKILL requirements accept SKILL/RESPONSIBILITY/EXPERIENCE; others
    // accept everything except SKILL evidence. Union deduped by id.
    expect(calls[1]!.texts).toEqual(['skill ev', 'exp ev', 'section ev']);
  });

  it('keeps SKILL evidence for OTHER requirements only', async () => {
    const { service, calls } = createMatcher([[1, 0]], [[1, 0]]);
    await service.match({
      requirements: [{ id: 'o', text: 'Other', kind: 'OTHER' }],
      evidence: [{ id: 's', text: 'skill ev', kind: 'SKILL' }],
      matchedThreshold: 0.7,
      partialThreshold: 0.6,
    });
    expect(calls[1]!.texts).toEqual(['skill ev']);

    const second = createMatcher([[1, 0]], []);
    const response = await second.service.match({
      requirements: [{ id: 'd', text: 'Domain', kind: 'DOMAIN' }],
      evidence: [{ id: 's', text: 'skill ev', kind: 'SKILL' }],
      matchedThreshold: 0.7,
      partialThreshold: 0.6,
    });
    expect(response.results[0]!.status).toBe('UNKNOWN');
  });

  it('splits evidence into embedding batches of 128 texts', async () => {
    const evidence = Array.from({ length: 130 }, (_, index) => ({
      id: `e${index}`,
      text: `evidence ${index}`,
      kind: 'SKILL' as const,
    }));
    const { service, calls } = createMatcher(
      [[1, 0]],
      evidence.map((_item, index) => (index === 129 ? [1, 0] : [0, 1])),
    );
    const response = await service.match(request({ evidence }));
    expect(
      calls
        .filter((call) => call.task === 'retrieval_document')
        .map((call) => call.texts.length),
    ).toEqual([128, 2]);
    expect(response.results[0]!.evidence!.id).toBe('e129');
    expect(response.results[0]!.status).toBe('MATCHED');
  });

  it('rounds the normalized score to two decimals', async () => {
    // cos = 0.123456...: 12.3456 -> 12.35.
    const { service } = createMatcher(
      [[1, 0]],
      [[0.12345678, Math.sqrt(1 - 0.12345678 ** 2)]],
    );
    const response = await service.match(request());
    expect(response.results[0]!.normalizedScore).toBe(12.35);
  });

  it.each([
    [
      'duplicate requirement ids',
      request({
        requirements: [
          { id: 'same', text: 'Python', kind: 'SKILL' },
          { id: 'same', text: 'Go', kind: 'SKILL' },
        ],
        evidence: [],
      }),
    ],
    [
      'duplicate evidence ids',
      request({
        evidence: [
          { id: 'same', text: 'a', kind: 'SKILL' },
          { id: 'same', text: 'b', kind: 'SKILL' },
        ],
      }),
    ],
    ['empty requirements', request({ requirements: [] })],
    [
      'partial threshold not below matched',
      request({ matchedThreshold: 0.6, partialThreshold: 0.6 }),
    ],
    ['threshold out of range', request({ matchedThreshold: 1.5 })],
    [
      'empty text',
      request({ requirements: [{ id: 'r', text: '', kind: 'SKILL' }] }),
    ],
  ])('rejects invalid input before embedding: %s', async (_name, input) => {
    const { service, embed } = createMatcher([[1, 0]], [[1, 0]]);
    await expect(service.match(input)).rejects.toMatchObject({
      code: 'SEMANTIC_MATCH_INVALID_INPUT',
    });
    expect(embed).not.toHaveBeenCalled();
  });

  it('rejects incompatible query and document embedding profiles', async () => {
    const { service } = createMatcher([[1, 0, 0]], [[1, 0, 0]], {
      documentProfile: { ...profile, revision: 'rev-2' },
    });
    await expect(service.match(request())).rejects.toMatchObject({
      code: 'SEMANTIC_MATCH_INVALID_INPUT',
    });

    const other = createMatcher([[1, 0, 0]], [[1, 0, 0]], {
      documentProfile: { ...profile, configHash: 'b'.repeat(64) },
    });
    await expect(other.service.match(request())).rejects.toMatchObject({
      code: 'SEMANTIC_MATCH_INVALID_INPUT',
    });
  });

  it('rejects vectors with different dimensions', async () => {
    const { service } = createMatcher([[1, 0, 0]], [[1, 0]]);
    await expect(service.match(request())).rejects.toMatchObject({
      code: 'SEMANTIC_MATCH_INVALID_INPUT',
    });
  });

  it('rejects zero-length vectors', async () => {
    const { service } = createMatcher([[1, 0]], [[0, 0]]);
    await expect(service.match(request())).rejects.toMatchObject({
      code: 'SEMANTIC_MATCH_INVALID_INPUT',
    });
  });

  it('does not reject a zero query vector that has no compatible evidence', async () => {
    const { service } = createMatcher([[0, 0]], []);
    const response = await service.match(request({ evidence: [] }));
    expect(response.results[0]!.status).toBe('UNKNOWN');
  });

  it('rejects malformed embedding responses', async () => {
    const service = new SemanticEvidenceMatcherService({
      embed: jest.fn(async () => ({
        profile,
        task: 'retrieval_query',
        embeddings: [],
      })),
    } as unknown as AiInferenceService);
    await expect(service.match(request())).rejects.toMatchObject({
      code: 'AI_INVALID_RESPONSE',
    });
  });

  it('passes request metadata to every embedding call', async () => {
    const { service, embed } = createMatcher([[1, 0]], [[1, 0]]);
    const metadata = { requestId: 'req-1' };
    await service.match(request(), metadata as never);
    expect(embed).toHaveBeenCalledTimes(2);
    for (const call of embed.mock.calls)
      expect((call as unknown[])[1]).toBe(metadata);
  });
});
