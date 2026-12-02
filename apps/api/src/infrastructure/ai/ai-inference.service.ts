import { createHash } from 'node:crypto';
import type {
  AiRequestMetadata,
  EmbeddingProfileIdentity,
  EmbeddingRequest,
  EmbeddingResponse,
} from '@hiresense/types';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type {
  AiEmbeddingConfig,
  AiLlmConfig,
  AiOcrConfig,
  AiRemoteProtocol,
} from '../../config/ai.config';
import { getRequestId } from '../../common/request-context';
import { AiClientError } from './ai-client.error';
import { AiClientService } from './ai-client.service';
import {
  buildRemoteEmbeddingIdentity,
  buildRemoteLlmIdentity,
  buildRemoteOcrIdentity,
  configuredLlmFingerprint,
  estimateRemoteTokens,
  isRemoteEmbeddingConfigured,
  isRemoteLlmConfigured,
  isRemoteOcrConfigured,
  utf8Length,
} from './inference-profile.util';
import type {
  AiCapability,
  InferenceGenerationPlan,
  InferenceGenerationResult,
  InferenceModelIdentity,
  InferenceProfileResponse,
  InferenceTarget,
  OcrExecutionIdentity,
  TokenCountInput,
} from './inference.types';
import { AnthropicProvider } from './providers/anthropic.provider';
import { OpenAiCompatibleProvider } from './providers/openai-compatible.provider';
import type { RemoteChatEndpoint } from './providers/remote-provider.types';
import { abortedError } from './remote-http.client';
import { ApiCooldown, ConcurrencyLimiter } from './remote-policy.util';

export type RemoteCapability = 'llm' | 'ocr' | 'embeddings';

export interface InferenceRoute<T extends InferenceTarget = InferenceTarget> {
  primary: T;
  /** Local fallback, only for provider `auto` with fallback enabled. */
  fallback: 'local' | null;
}

function assertNoLocalDocument(document: unknown): void {
  if (document !== undefined)
    throw new AiClientError(
      'AI_INVALID_REQUEST',
      'PDF input is remote-only',
      422,
    );
}

/** Per-page vision reservation: a heuristic, not a provider guarantee. */
const PDF_PAGE_RESERVATION_TOKENS = 8192;

const OUTAGE_CODES = ['AI_UNAVAILABLE', 'AI_TIMEOUT'];

/** Network/timeout/upstream-HTTP failures are the only ones that fail over. */
export function isRemoteOutage(error: unknown): boolean {
  return error instanceof AiClientError && OUTAGE_CODES.includes(error.code);
}

@Injectable()
export class AiInferenceService {
  private readonly llm: AiLlmConfig;
  private readonly ocr: AiOcrConfig;
  private readonly embedding: AiEmbeddingConfig;
  private readonly anthropicVersion: string;
  private readonly cooldowns: Record<RemoteCapability, ApiCooldown>;
  private readonly llmSlot: ConcurrencyLimiter;

  constructor(
    configService: ConfigService,
    private readonly aiClient: AiClientService,
    private readonly openAi: OpenAiCompatibleProvider,
    private readonly anthropic: AnthropicProvider,
  ) {
    this.llm = configService.getOrThrow<AiLlmConfig>('ai.llm');
    this.ocr = configService.getOrThrow<AiOcrConfig>('ai.ocr');
    this.embedding =
      configService.getOrThrow<AiEmbeddingConfig>('ai.embedding');
    this.anthropicVersion = configService.getOrThrow<string>(
      'ai.anthropicVersion',
    );
    this.cooldowns = {
      llm: new ApiCooldown(this.llm.remote.cooldownMs),
      ocr: new ApiCooldown(this.ocr.remote.cooldownMs),
      embeddings: new ApiCooldown(this.embedding.remote.cooldownMs),
    };
    this.llmSlot = new ConcurrencyLimiter(
      this.llm.remote.concurrency,
      this.llm.remote.concurrency * 4,
    );
  }

  // ---------------------------------------------------------------- routing

  llmRoute(): InferenceRoute {
    return this.route(
      this.llm.provider,
      this.llm.localFallback,
      isRemoteLlmConfigured(this.llm),
      this.llm.remote.protocol,
      'llm',
    );
  }

  ocrRoute(): InferenceRoute {
    return this.route(
      this.ocr.provider,
      this.ocr.localFallback,
      isRemoteOcrConfigured(this.ocr),
      this.ocr.remote.protocol,
      'ocr',
    );
  }

  embeddingRoute(): InferenceRoute {
    const { provider } = this.embedding;
    if (provider === 'anthropic')
      throw new AiClientError(
        'EMBEDDING_CONFIG_INVALID',
        'Anthropic has no embeddings endpoint',
      );
    return this.route(
      provider,
      this.embedding.localFallback,
      isRemoteEmbeddingConfigured(this.embedding),
      'openai-compatible',
      'embeddings',
    );
  }

  private route(
    provider: AiLlmConfig['provider'],
    localFallback: boolean,
    remoteConfigured: boolean,
    protocol: AiRemoteProtocol,
    capability: RemoteCapability,
  ): InferenceRoute {
    if (provider === 'local') return { primary: 'local', fallback: null };
    if (provider !== 'auto') return { primary: provider, fallback: null };
    if (!remoteConfigured) return { primary: 'local', fallback: null };
    if (!localFallback) return { primary: protocol, fallback: null };
    // Cooldown: an outage costs one timeout per window, not one per request.
    return this.cooldowns[capability].available()
      ? { primary: protocol, fallback: 'local' }
      : { primary: 'local', fallback: null };
  }

  /** Cooldown bookkeeping for callers that run remote calls themselves (OCR). */
  reportRemoteFailure(capability: RemoteCapability): void {
    this.cooldowns[capability].failed();
  }

  reportRemoteSuccess(capability: RemoteCapability): void {
    this.cooldowns[capability].succeeded();
  }

  // -------------------------------------------------------------- readiness

  /** Local capabilities whose model readiness gates this process (PDF always). */
  requiredLocalCapabilities(): AiCapability[] {
    const required: AiCapability[] = ['pdf'];
    if (this.llm.enabled && this.llmRoute().primary === 'local')
      required.push('llm');
    if (this.ocr.enabled && this.ocrRoute().primary === 'local')
      required.push('ocr');
    if (this.embedding.enabled && this.embeddingRoute().primary === 'local')
      required.push('embeddings');
    return required;
  }

  /**
   * Local readiness only. Remote providers are configured, not probed: no paid
   * completion is issued; real failures surface through the cooldown path.
   */
  async checkReady(
    capabilities?: AiCapability[],
    metadata?: AiRequestMetadata,
  ): Promise<void> {
    const required = this.requiredLocalCapabilities();
    const list = capabilities
      ? required.filter((item) => item === 'pdf' || capabilities.includes(item))
      : required;
    await this.aiClient.checkLocalReady(list, metadata);
  }

  // -------------------------------------------------------------------- LLM

  private llmFor(target: AiRemoteProtocol): AiLlmConfig {
    return target === this.llm.remote.protocol
      ? this.llm
      : { ...this.llm, remote: { ...this.llm.remote, protocol: target } };
  }

  getRemoteLlmIdentity(target: AiRemoteProtocol = this.llm.remote.protocol) {
    return buildRemoteLlmIdentity(this.llmFor(target), this.anthropicVersion);
  }

  async getLlmProfile(
    metadata?: AiRequestMetadata,
    initialize = false,
  ): Promise<InferenceProfileResponse> {
    const fingerprint = configuredLlmFingerprint(
      this.llm,
      this.anthropicVersion,
    );
    if (!this.llm.enabled)
      return {
        state: 'DISABLED',
        configuredFingerprint: fingerprint,
        profile: null,
      };
    const { primary } = this.llmRoute();
    if (primary === 'local')
      return this.aiClient.getLocalLlmProfile(metadata, initialize);
    return {
      state: 'READY',
      configuredFingerprint: fingerprint,
      profile: this.getRemoteLlmIdentity(primary),
    };
  }

  async countTokens(
    input: TokenCountInput,
    metadata?: AiRequestMetadata,
  ): Promise<{ tokens: number; identity: InferenceModelIdentity }> {
    if (input.target === 'local') {
      assertNoLocalDocument(input.document);
      return this.aiClient.countLocalTokens(
        { messages: input.messages, assistantPrefix: input.assistantPrefix },
        metadata,
      );
    }
    let bytes = 0;
    for (const message of input.messages)
      bytes += utf8Length(
        `<|im_start|>${message.role}\n${message.content}<|im_end|>\n`,
      );
    if (input.assistantPrefix) bytes += utf8Length(input.assistantPrefix);
    // Remote requests also carry the response-format schema.
    if (input.jsonSchema)
      bytes += utf8Length(
        JSON.stringify({
          type: 'json_schema',
          json_schema: {
            name: 'response',
            schema: input.jsonSchema,
            strict: false,
          },
        }),
      );
    return {
      tokens:
        estimateRemoteTokens(bytes) +
        (input.document
          ? input.document.sourceTextTokens +
            input.document.pageCount * PDF_PAGE_RESERVATION_TOKENS
          : 0),
      identity: this.getRemoteLlmIdentity(input.target),
    };
  }

  /** Local-model budgets (tokens, temperature, timeout) owned by the AI service. */
  async localLlmLimits(metadata?: AiRequestMetadata) {
    return (await this.aiClient.getLocalLimits(metadata)).llm;
  }

  private async llmBudgetMs(
    purpose: InferenceGenerationPlan['purpose'],
    route: InferenceRoute,
    metadata?: AiRequestMetadata,
  ): Promise<number> {
    // Whole-request deadline shared by every attempt (never reset by failover).
    if (route.primary !== 'local' && purpose === 'resume')
      return this.llm.remote.timeoutMs;
    if (purpose === 'profile') return this.llm.profileTimeoutMs;
    if (purpose === 'recommendation') return this.llm.recommendationTimeoutMs;
    return (await this.localLlmLimits(metadata)).timeoutMs;
  }

  async generate(
    plan: InferenceGenerationPlan,
    metadata?: AiRequestMetadata,
  ): Promise<InferenceGenerationResult> {
    if (!this.llm.enabled)
      throw new AiClientError('LLM_DISABLED', 'LLM assessment is disabled');
    if (metadata?.signal?.aborted) throw abortedError();
    const route = this.llmRoute();
    const deadline =
      performance.now() +
      (await this.llmBudgetMs(plan.purpose, route, metadata));
    const attempts: InferenceTarget[] = route.fallback
      ? [route.primary, route.fallback]
      : [route.primary];
    for (const [index, target] of attempts.entries()) {
      const hasFallback = index < attempts.length - 1;
      try {
        if (target === 'local')
          return await this.generateLocal(plan, deadline, metadata);
        const result = await this.generateRemote(
          plan,
          target,
          deadline,
          hasFallback,
          metadata,
        );
        this.cooldowns.llm.succeeded();
        return result;
      } catch (error) {
        if (hasFallback && isRemoteOutage(error)) {
          this.cooldowns.llm.failed();
          continue;
        }
        throw error;
      }
    }
    throw new AiClientError(
      'LLM_MODEL_LOAD_FAILED',
      'No LLM backend is available',
    );
  }

  private remaining(deadline: number): number {
    const left = deadline - performance.now();
    if (left <= 0)
      throw new AiClientError('AI_TIMEOUT', 'AI inference budget exhausted');
    return left;
  }

  private async generateLocal(
    plan: InferenceGenerationPlan,
    deadline: number,
    metadata?: AiRequestMetadata,
  ): Promise<InferenceGenerationResult> {
    const profile = await this.aiClient.getLocalLlmProfile(
      metadata,
      true,
      this.remaining(deadline),
    );
    if (profile.state !== 'READY' || !profile.profile) {
      const code =
        profile.state === 'DISABLED'
          ? 'LLM_DISABLED'
          : profile.state === 'FAILED'
            ? 'LLM_MODEL_LOAD_FAILED'
            : 'LLM_RUNTIME_LOADING';
      throw new AiClientError(code, 'Local LLM runtime is not ready');
    }
    const remaining = this.remaining(deadline);
    const request = await plan.buildRequest(
      'local',
      profile.profile,
      remaining,
    );
    const timeoutMs = Math.floor(
      Math.min(request.timeoutMs, this.remaining(deadline)),
    );
    assertNoLocalDocument(request.document);
    const response = await this.aiClient.generateLocal(
      {
        messages: request.messages,
        assistantPrefix: request.assistantPrefix,
        jsonSchema: request.jsonSchema,
        maxNewTokens: request.maxNewTokens,
        temperature: request.temperature,
        timeoutMs,
      },
      metadata,
    );
    return {
      text: response.text,
      tokensGenerated: response.tokensGenerated,
      finishReason: response.finishReason,
      identity: response.identity,
      target: 'local',
    };
  }

  private async generateRemote(
    plan: InferenceGenerationPlan,
    target: AiRemoteProtocol,
    deadline: number,
    hasFallback: boolean,
    metadata?: AiRequestMetadata,
  ): Promise<InferenceGenerationResult> {
    // Bounded in-process concurrency; callers beyond it queue, then are rejected.
    const release = await this.llmSlot.acquire(
      Math.max(0, deadline - performance.now()),
      () => new AiClientError('LLM_BUSY', 'LLM inference queue is full'),
    );
    try {
      const left = this.remaining(deadline);
      // Leave the fallback its share of the shared deadline.
      const attemptMs = hasFallback ? left * this.llm.remote.budgetRatio : left;
      const identity = this.getRemoteLlmIdentity(target);
      const request = await plan.buildRequest(target, identity, attemptMs);
      const timeoutMs = Math.floor(
        Math.min(request.timeoutMs, attemptMs, this.remaining(deadline)),
      );
      if (timeoutMs <= 0)
        throw new AiClientError('AI_TIMEOUT', 'AI inference budget exhausted');
      const provider = target === 'anthropic' ? this.anthropic : this.openAi;
      const result = await provider.generate({
        endpoint: this.endpoint(this.llm.remote),
        label: 'LLM',
        messages: request.messages,
        document: request.document,
        maxNewTokens: request.maxNewTokens,
        temperature: request.temperature,
        jsonSchema: request.jsonSchema,
        structuredOutput: this.llm.remote.structuredOutput,
        timeoutMs,
        requestId: this.requestId(metadata),
        signal: metadata?.signal,
      });
      return {
        text: result.text,
        tokensGenerated: result.tokensGenerated,
        finishReason: result.finishReason,
        identity,
        target,
      };
    } finally {
      release();
    }
  }

  private endpoint(
    remote: AiLlmConfig['remote'] | AiOcrConfig['remote'],
  ): RemoteChatEndpoint {
    return {
      baseUrl: remote.baseUrl,
      key: remote.key,
      model: remote.model,
      maxTokens: remote.maxTokens,
      reasoningEffort: remote.reasoningEffort,
    };
  }

  private requestId(metadata?: AiRequestMetadata): string | undefined {
    return metadata?.requestId ?? getRequestId();
  }

  // -------------------------------------------------------------------- OCR

  /** One remote vision attempt for one lossless PNG (no per-image fallback). */
  async transcribeImage(
    input: {
      png: Uint8Array;
      provider: 'openai-compatible' | 'anthropic';
      timeoutMs: number;
    },
    metadata?: AiRequestMetadata,
  ): Promise<{
    text: string;
    uncertain: boolean;
    identity: OcrExecutionIdentity;
  }> {
    const provider =
      input.provider === 'anthropic' ? this.anthropic : this.openAi;
    const result = await provider.transcribeImage({
      endpoint: this.endpoint(this.ocr.remote),
      png: input.png,
      timeoutMs: Math.floor(input.timeoutMs),
      requestId: this.requestId(metadata),
    });
    return {
      ...result,
      identity: buildRemoteOcrIdentity(
        this.ocr,
        input.provider,
        this.anthropicVersion,
      ),
    };
  }

  // ------------------------------------------------------------- embeddings

  private assertEmbeddingsEnabled(): void {
    if (!this.embedding.enabled)
      throw new AiClientError(
        'EMBEDDINGS_DISABLED',
        'Embedding runtime is disabled',
      );
  }

  async getEmbeddingProfile(
    metadata?: AiRequestMetadata,
    initialize = false,
  ): Promise<EmbeddingProfileIdentity> {
    this.assertEmbeddingsEnabled();
    if (this.embeddingRoute().primary === 'local')
      return initialize
        ? this.aiClient.prepareEmbeddingProfile(metadata)
        : this.aiClient.getEmbeddingProfile(metadata);
    return buildRemoteEmbeddingIdentity(this.embedding);
  }

  async embed(
    input: EmbeddingRequest,
    metadata?: AiRequestMetadata,
  ): Promise<EmbeddingResponse> {
    this.assertEmbeddingsEnabled();
    if (metadata?.signal?.aborted) throw abortedError();
    const route = this.embeddingRoute();
    const attempts: InferenceTarget[] = route.fallback
      ? [route.primary, route.fallback]
      : [route.primary];
    for (const [index, target] of attempts.entries()) {
      const hasFallback = index < attempts.length - 1;
      try {
        if (target === 'local')
          return await this.aiClient.embed(input, metadata);
        const response = await this.embedRemote(input, metadata);
        this.cooldowns.embeddings.succeeded();
        return response;
      } catch (error) {
        if (hasFallback && isRemoteOutage(error)) {
          this.cooldowns.embeddings.failed();
          continue;
        }
        throw error;
      }
    }
    throw new AiClientError(
      'EMBEDDING_RUNTIME_UNAVAILABLE',
      'No embedding backend is available',
    );
  }

  private async embedRemote(
    input: EmbeddingRequest,
    metadata?: AiRequestMetadata,
  ): Promise<EmbeddingResponse> {
    const profile = buildRemoteEmbeddingIdentity(this.embedding);
    const vectors = await this.openAi.embed({
      baseUrl: this.embedding.remote.baseUrl,
      key: this.embedding.remote.key,
      model: this.embedding.remote.model,
      texts: input.texts,
      batchSize: this.embedding.batchSize,
      outputDimension: profile.outputDimension,
      normalize: this.embedding.normalize,
      timeoutMs: this.embedding.remote.timeoutMs,
      requestId: this.requestId(metadata),
      signal: metadata?.signal,
    });
    return {
      profile,
      task: input.task ?? 'generic',
      embeddings: vectors.map((vector, index) => ({
        inputHash: createHash('sha256')
          .update(input.texts[index] ?? '', 'utf8')
          .digest('hex'),
        vector,
      })),
    };
  }
}
