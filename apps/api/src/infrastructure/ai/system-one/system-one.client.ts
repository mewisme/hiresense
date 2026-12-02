import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AiSystemOneConfig } from '../../../config/ai.config';
import { AiClientError } from '../ai-client.error';
import { postRemoteJson } from '../remote-http.client';
import { ConcurrencyLimiter } from '../remote-policy.util';

export interface SystemOneNoulQuestion {
  type: 'noul';
  instructions: string;
  criteria?: { true: string; false: string };
}

export interface SystemOneChoiceQuestion {
  type: 'choice';
  instructions: string;
  criteria: Record<string, string>;
}

export type SystemOneQuestion = SystemOneNoulQuestion | SystemOneChoiceQuestion;

export interface SystemOneNoulAnswer {
  type: 'noul';
  /** Probability that the proposition holds, 0..1. */
  noul: number;
}

export interface SystemOneChoiceAnswer {
  type: 'choice';
  choice: string;
  confidence: number;
}

export type SystemOneAnswer = SystemOneNoulAnswer | SystemOneChoiceAnswer;

export interface SystemOneResult {
  /** Versioned model id that answered (an alias is resolved by the provider). */
  model: string;
  answers: Record<string, SystemOneAnswer>;
}

export interface SystemOneRequestOptions {
  signal?: AbortSignal;
  requestId?: string;
}

const RETRY_DELAYS_MS = [250, 750];
const RETRYABLE_CODES: Record<string, true> = {
  AI_UNAVAILABLE: true,
  AI_TIMEOUT: true,
};

function invalid(message: string): AiClientError {
  return new AiClientError('AI_INVALID_RESPONSE', message);
}

function probability(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    value >= 0 &&
    value <= 1
  );
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  // The API's TS lib predates Promise.withResolvers.
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
  });
}

/**
 * Direct client for TypeSafe System One (`POST {base}/systemone`). A System One
 * model answers typed questions about a `state`; it never produces text. Every
 * question is answered independently against the same state, so callers keep
 * one request per decision unit. Source text only ever travels in `state`.
 */
@Injectable()
export class SystemOneClient {
  private limiter: ConcurrencyLimiter | null = null;

  constructor(private readonly config: ConfigService) {}

  get settings(): AiSystemOneConfig {
    return this.config.getOrThrow<AiSystemOneConfig>('ai.systemOne');
  }

  get enabled(): boolean {
    return this.settings.enabled;
  }

  async ask(
    state: unknown,
    questions: Record<string, SystemOneQuestion>,
    options: SystemOneRequestOptions = {},
  ): Promise<SystemOneResult> {
    const settings = this.settings;
    if (
      !settings.enabled ||
      !settings.baseUrl ||
      !settings.key ||
      !settings.model
    )
      throw new AiClientError(
        'SYSTEMONE_CONFIG_INVALID',
        'System One is not configured',
      );
    this.limiter ??= new ConcurrencyLimiter(
      settings.concurrency,
      settings.concurrency * 256,
    );
    const release = await this.limiter.acquire(
      settings.timeoutMs,
      () => new AiClientError('AI_UNAVAILABLE', 'System One is busy', 503),
    );
    try {
      for (let attempt = 0; ; attempt += 1) {
        try {
          const body = await postRemoteJson({
            url: `${settings.baseUrl}/systemone`,
            headers: { authorization: `Bearer ${settings.key}` },
            body: { model: settings.model, state, questions },
            timeoutMs: settings.timeoutMs,
            label: 'SYSTEMONE',
            requestId: options.requestId,
            signal: options.signal,
          });
          return this.parse(body, questions);
        } catch (error) {
          const delay = RETRY_DELAYS_MS[attempt];
          if (
            delay === undefined ||
            options.signal?.aborted ||
            !(error instanceof AiClientError) ||
            !RETRYABLE_CODES[error.code]
          )
            throw error;
          await sleep(delay, options.signal);
        }
      }
    } finally {
      release();
    }
  }

  private parse(
    body: Record<string, unknown>,
    questions: Record<string, SystemOneQuestion>,
  ): SystemOneResult {
    if (typeof body.model !== 'string' || !record(body.answers))
      throw invalid('System One response is malformed');
    const answers: Record<string, SystemOneAnswer> = {};
    for (const [id, question] of Object.entries(questions)) {
      const raw = body.answers[id];
      if (!record(raw) || raw.type !== question.type)
        throw invalid('System One answer is missing or has the wrong type');
      if (question.type === 'noul') {
        if (!probability(raw.noul)) throw invalid('System One noul is invalid');
        answers[id] = { type: 'noul', noul: raw.noul };
        continue;
      }
      if (
        typeof raw.choice !== 'string' ||
        !Object.hasOwn(question.criteria, raw.choice) ||
        !probability(raw.confidence)
      )
        throw invalid('System One choice is invalid');
      answers[id] = {
        type: 'choice',
        choice: raw.choice,
        confidence: raw.confidence,
      };
    }
    return { model: body.model, answers };
  }
}
