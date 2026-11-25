import type {
  AiRequestMetadata,
  EmbeddingProfileIdentity,
  EmbeddingResponse,
  EmbeddingTask,
  SemanticEvidence,
  SemanticMatchRequest,
  SemanticMatchResponse,
  SemanticMatchResult,
  SemanticRequirement,
} from '@hiresense/types';
import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { AiClientError } from '../../../infrastructure/ai/ai-client.error';
import { AiInferenceService } from '../../../infrastructure/ai/ai-inference.service';

const SKILL_EVIDENCE_KINDS: ReadonlySet<SemanticEvidence['kind']> = new Set([
  'SKILL',
  'RESPONSIBILITY',
  'EXPERIENCE',
]);
// Wire limit of the embedding endpoint (EmbeddingRequest.texts max 128).
const EMBED_BATCH_SIZE = 128;

/** Pydantic `max_length` counts Unicode code points, not UTF-16 units. */
function embeddingText() {
  return z
    .string()
    .min(1)
    .refine((value) => value.length <= 100_000 || [...value].length <= 100_000);
}

const identifier = z
  .string()
  .min(1)
  .refine((value) => value.length <= 200 || [...value].length <= 200);

const semanticMatchRequestSchema = z
  .strictObject({
    requirements: z
      .array(
        z.strictObject({
          id: identifier,
          text: embeddingText(),
          kind: z.enum(['SKILL', 'RESPONSIBILITY', 'DOMAIN', 'OTHER']),
        }),
      )
      .min(1)
      .max(64),
    evidence: z
      .array(
        z.strictObject({
          id: identifier,
          text: embeddingText(),
          kind: z.enum([
            'SKILL',
            'RESPONSIBILITY',
            'EXPERIENCE',
            'SECTION',
            'SUMMARY',
            'OTHER',
          ]),
        }),
      )
      .max(256),
    matchedThreshold: z.number().min(-1).max(1),
    partialThreshold: z.number().min(-1).max(1),
  })
  .refine((value) => value.partialThreshold < value.matchedThreshold, {
    message: 'partialThreshold must be lower than matchedThreshold',
  })
  .refine(
    (value) =>
      new Set(value.requirements.map((item) => item.id)).size ===
      value.requirements.length,
    { message: 'requirement ids must be unique' },
  )
  .refine(
    (value) =>
      new Set(value.evidence.map((item) => item.id)).size ===
      value.evidence.length,
    { message: 'evidence ids must be unique' },
  );

interface EmbeddedTexts {
  profile: EmbeddingProfileIdentity;
  inputHashes: string[];
  vectors: number[][];
  norms: number[];
}

/**
 * In-memory semantic matcher used when persisted pgvector matching is
 * unavailable. Port of the former apps/ai matching/semantic.py.
 */
@Injectable()
export class SemanticEvidenceMatcherService {
  constructor(private readonly inference: AiInferenceService) {}

  async match(
    input: SemanticMatchRequest,
    metadata?: AiRequestMetadata,
  ): Promise<SemanticMatchResponse> {
    const parsed = semanticMatchRequestSchema.safeParse(input);
    if (!parsed.success) throw this.invalidInput();
    const { requirements, evidence, matchedThreshold, partialThreshold } =
      parsed.data;

    const compatibleByRequirement = requirements.map((requirement) =>
      evidence.filter((item) => this.isCompatible(requirement, item)),
    );
    const relevantEvidence = this.dedupeEvidence(compatibleByRequirement);
    const requirementEmbeddings = await this.embed(
      requirements.map((item) => item.text),
      'retrieval_query',
      metadata,
    );
    const evidenceEmbeddings =
      relevantEvidence.length > 0
        ? await this.embed(
            relevantEvidence.map((item) => item.text),
            'retrieval_document',
            metadata,
          )
        : null;
    if (
      evidenceEmbeddings &&
      !this.sameProfile(
        requirementEmbeddings.profile,
        evidenceEmbeddings.profile,
      )
    )
      throw this.invalidInput();

    const evidenceIndex = new Map(
      relevantEvidence.map((item, index) => [item.id, index] as const),
    );
    const results = requirements.map((requirement, index) =>
      this.matchRequirement(
        requirement,
        index,
        requirementEmbeddings,
        compatibleByRequirement[index]!,
        evidenceIndex,
        evidenceEmbeddings,
        matchedThreshold,
        partialThreshold,
      ),
    );
    return {
      profile: { ...requirementEmbeddings.profile },
      thresholds: { matched: matchedThreshold, partial: partialThreshold },
      results,
    };
  }

  private matchRequirement(
    requirement: SemanticRequirement,
    requirementIndex: number,
    queries: EmbeddedTexts,
    evidence: SemanticEvidence[],
    evidenceIndex: ReadonlyMap<string, number>,
    documents: EmbeddedTexts | null,
    matchedThreshold: number,
    partialThreshold: number,
  ): SemanticMatchResult {
    const requirementInputHash = queries.inputHashes[requirementIndex]!;
    if (evidence.length === 0 || !documents)
      return {
        requirementId: requirement.id,
        requirementInputHash,
        status: 'UNKNOWN',
        similarity: null,
        normalizedScore: null,
        evidence: null,
      };

    let best: { item: SemanticEvidence; index: number } | null = null;
    let bestSimilarity = -Infinity;
    for (const item of evidence) {
      const index = evidenceIndex.get(item.id)!;
      const similarity = this.cosineSimilarity(
        queries.vectors[requirementIndex]!,
        queries.norms[requirementIndex]!,
        documents.vectors[index]!,
        documents.norms[index]!,
      );
      // Strictly greater keeps the first of equal candidates, like max().
      if (similarity > bestSimilarity) {
        best = { item, index };
        bestSimilarity = similarity;
      }
    }
    // Evidence is non-empty and every similarity is finite, so best is set.
    const { item, index } = best!;
    return {
      requirementId: requirement.id,
      requirementInputHash,
      status:
        bestSimilarity >= matchedThreshold
          ? 'MATCHED'
          : bestSimilarity >= partialThreshold
            ? 'PARTIAL'
            : 'MISSING',
      similarity: bestSimilarity,
      normalizedScore: this.normalizedScore(bestSimilarity),
      evidence: {
        id: item.id,
        text: item.text,
        kind: item.kind,
        inputHash: documents.inputHashes[index]!,
      },
    };
  }

  private isCompatible(
    requirement: SemanticRequirement,
    evidence: SemanticEvidence,
  ): boolean {
    if (requirement.kind === 'SKILL')
      return SKILL_EVIDENCE_KINDS.has(evidence.kind);
    return evidence.kind !== 'SKILL' || requirement.kind === 'OTHER';
  }

  private dedupeEvidence(groups: SemanticEvidence[][]): SemanticEvidence[] {
    const result: SemanticEvidence[] = [];
    const seen = new Set<string>();
    for (const group of groups)
      for (const item of group) {
        if (seen.has(item.id)) continue;
        seen.add(item.id);
        result.push(item);
      }
    return result;
  }

  private async embed(
    texts: string[],
    task: EmbeddingTask,
    metadata?: AiRequestMetadata,
  ): Promise<EmbeddedTexts> {
    let profile: EmbeddingProfileIdentity | null = null;
    const inputHashes: string[] = [];
    const vectors: number[][] = [];
    for (let start = 0; start < texts.length; start += EMBED_BATCH_SIZE) {
      const batch = texts.slice(start, start + EMBED_BATCH_SIZE);
      const response = await this.inference.embed(
        { texts: batch, task },
        metadata,
      );
      this.assertResponse(response, batch.length, task);
      if (profile && !this.sameProfile(profile, response.profile))
        throw this.invalidInput();
      profile = response.profile;
      for (const item of response.embeddings) {
        inputHashes.push(item.inputHash);
        vectors.push(item.vector);
      }
    }
    return {
      profile: profile!,
      inputHashes,
      vectors,
      norms: vectors.map((vector) =>
        Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0)),
      ),
    };
  }

  private assertResponse(
    response: EmbeddingResponse,
    expectedCount: number,
    task: EmbeddingTask,
  ): void {
    if (
      !response ||
      response.task !== task ||
      !Array.isArray(response.embeddings) ||
      response.embeddings.length !== expectedCount ||
      response.embeddings.some(
        (item) =>
          typeof item.inputHash !== 'string' ||
          item.inputHash.length !== 64 ||
          !Array.isArray(item.vector) ||
          item.vector.length === 0 ||
          item.vector.some((value) => !Number.isFinite(value)),
      )
    )
      throw new AiClientError(
        'AI_INVALID_RESPONSE',
        'Embedding response is invalid for semantic matching',
      );
  }

  private sameProfile(
    left: EmbeddingProfileIdentity,
    right: EmbeddingProfileIdentity,
  ): boolean {
    return (
      left.provider === right.provider &&
      left.model === right.model &&
      left.revision === right.revision &&
      left.device === right.device &&
      left.dtype === right.dtype &&
      left.outputDimension === right.outputDimension &&
      left.maxLength === right.maxLength &&
      left.normalized === right.normalized &&
      left.configHash === right.configHash
    );
  }

  private cosineSimilarity(
    left: number[],
    leftNorm: number,
    right: number[],
    rightNorm: number,
  ): number {
    if (left.length !== right.length) throw this.invalidInput();
    if (leftNorm === 0 || rightNorm === 0) throw this.invalidInput();
    let dot = 0;
    for (let index = 0; index < left.length; index += 1)
      dot += left[index]! * right[index]!;
    return Math.max(-1, Math.min(1, dot / (leftNorm * rightNorm)));
  }

  /** round(clamp(similarity, 0, 1) * 100, 2) with Python's half-even ties. */
  private normalizedScore(similarity: number): number {
    const scaled = Math.max(0, Math.min(1, similarity)) * 100;
    const hundredths = scaled * 100;
    const floor = Math.floor(hundredths);
    if (hundredths - floor === 0.5 && Number.isInteger(scaled * 8))
      return (floor % 2 === 0 ? floor : floor + 1) / 100;
    return Number(scaled.toFixed(2));
  }

  private invalidInput(): AiClientError {
    return new AiClientError(
      'SEMANTIC_MATCH_INVALID_INPUT',
      'Semantic matching input is invalid',
    );
  }
}
