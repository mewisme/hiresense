import type { LocalFinishReason } from '@hiresense/types';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AiClientError } from '../ai-client.error';
import type { RemoteChatMessage } from '../inference.types';
import { anthropicEndpoint, postRemoteJson } from '../remote-http.client';
import {
  OCR_API_PROMPT,
  OCR_USER_INSTRUCTION,
  parseTranscription,
  TRANSCRIPTION_JSON_SCHEMA,
} from './ocr-transcription';
import type {
  RemoteChatRequest,
  RemoteChatResult,
  RemoteImageRequest,
  RemoteTranscription,
} from './remote-provider.types';

/** Native effort levels accepted by `output_config.effort`. */
const NATIVE_EFFORT = ['low', 'medium', 'high', 'xhigh', 'max'];
// String `format` values the structured-output engine compiles; others 400.
const SUPPORTED_FORMATS = [
  'date-time',
  'time',
  'date',
  'duration',
  'email',
  'hostname',
  'uri',
  'ipv4',
  'ipv6',
  'uuid',
];
// Constraint keywords the engine cannot compile; the backend validators
// enforce them on the response instead.
const UNSUPPORTED_KEYWORDS = [
  'minimum',
  'maximum',
  'multipleOf',
  'exclusiveMinimum',
  'exclusiveMaximum',
  'minLength',
  'maxLength',
  'minItems',
  'maxItems',
  'pattern',
  'uniqueItems',
];

/**
 * Shared effort vocabulary → Messages controls:
 * `effort` sends output_config.effort and omits temperature; `disabled` sends
 * thinking disabled plus temperature; `send` sends only temperature.
 */
export function anthropicEffort(effort: string): {
  mode: 'send' | 'effort' | 'disabled';
  value: string | null;
} {
  if (NATIVE_EFFORT.includes(effort)) return { mode: 'effort', value: effort };
  if (effort === 'minimal') return { mode: 'effort', value: 'low' };
  if (effort === 'none') return { mode: 'disabled', value: null };
  return { mode: 'send', value: null };
}

export function sanitizeAnthropicSchema(
  schema: Record<string, unknown>,
): Record<string, unknown> {
  const clean = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(clean);
    if (node && typeof node === 'object') {
      const result: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(node)) {
        if (UNSUPPORTED_KEYWORDS.includes(key)) continue;
        result[key] = clean(value);
      }
      // `format` is a keyword only where a string schema declares it.
      if (
        typeof result.format === 'string' &&
        !SUPPORTED_FORMATS.includes(result.format)
      )
        delete result.format;
      return result;
    }
    return node;
  };
  return clean(schema) as Record<string, unknown>;
}

function invalid(message: string): AiClientError {
  return new AiClientError('AI_INVALID_RESPONSE', message);
}

function toWireContent(content: RemoteChatMessage['content']): unknown {
  if (typeof content === 'string') return content;
  return content.map((part) =>
    part.type === 'text'
      ? { type: 'text', text: part.text }
      : {
          type: 'image',
          source: {
            type: 'base64',
            media_type: part.mimeType,
            data: Buffer.from(part.data).toString('base64'),
          },
        },
  );
}

function textOf(content: RemoteChatMessage['content']): string {
  if (typeof content === 'string') return content;
  return content
    .map((part) => (part.type === 'text' ? part.text : ''))
    .join('\n');
}

/** Anthropic Messages API: POST /v1/messages, x-api-key auth. */
@Injectable()
export class AnthropicProvider {
  private readonly anthropicVersion: string;

  constructor(configService: ConfigService) {
    this.anthropicVersion = configService.getOrThrow<string>(
      'ai.anthropicVersion',
    );
  }

  async generate(request: RemoteChatRequest): Promise<RemoteChatResult> {
    const { endpoint } = request;
    const url = anthropicEndpoint(endpoint.baseUrl, request.label);
    const model = endpoint.model?.trim();
    if (!model)
      throw new AiClientError(
        `${request.label}_CONFIG_INVALID`,
        `Remote ${request.label} API model is not configured`,
      );
    const system = request.messages
      .filter((message) => message.role === 'system')
      .map((message) => textOf(message.content))
      .join('\n\n');
    const conversation = request.messages.filter(
      (message) => message.role !== 'system',
    );
    const documentIndex = request.document
      ? conversation.findLastIndex((message) => message.role === 'user')
      : -1;
    if (request.document && documentIndex < 0)
      throw new AiClientError(
        'AI_INVALID_REQUEST',
        'PDF input requires a user message',
        422,
      );
    const messages = conversation.map((message, index) => {
      const content = toWireContent(message.content);
      if (!request.document || index !== documentIndex)
        return { role: message.role, content };
      return {
        role: message.role,
        content: [
          ...(typeof content === 'string'
            ? [{ type: 'text', text: content }]
            : (content as unknown[])),
          {
            type: 'document',
            source: {
              type: 'base64',
              media_type: request.document.mediaType,
              data: request.document.base64Data,
            },
          },
        ],
      };
    });
    // Local assistant prefill (assistantPrefix) is not forwarded: structured
    // output and adaptive thinking are incompatible with response prefill.
    const body: Record<string, unknown> = {
      model,
      messages,
      // The Messages API requires an explicit cap; thinking tokens count
      // against it, so the configured maxTokens is the real ceiling.
      max_tokens: Math.min(request.maxNewTokens, endpoint.maxTokens),
    };
    if (system) body.system = system;
    const effort = anthropicEffort(endpoint.reasoningEffort);
    if (effort.mode === 'disabled') body.thinking = { type: 'disabled' };
    // Adaptive thinking owns sampling: temperature only without an effort.
    if (effort.mode !== 'effort') body.temperature = request.temperature;
    const outputConfig: Record<string, unknown> = {};
    if (request.structuredOutput !== 'off' && request.jsonSchema)
      outputConfig.format = {
        type: 'json_schema',
        schema: sanitizeAnthropicSchema(request.jsonSchema),
      };
    if (effort.mode === 'effort') outputConfig.effort = effort.value;
    if (Object.keys(outputConfig).length > 0) body.output_config = outputConfig;

    const key = endpoint.key?.trim();
    const payload = await postRemoteJson({
      url,
      headers: {
        'anthropic-version': this.anthropicVersion,
        ...(key ? { 'x-api-key': key } : {}),
      },
      body,
      timeoutMs: request.timeoutMs,
      label: request.label,
      requestId: request.requestId,
      signal: request.signal,
    });
    return this.readMessage(payload);
  }

  async transcribeImage(
    request: RemoteImageRequest,
  ): Promise<RemoteTranscription> {
    const result = await this.generate({
      endpoint: request.endpoint,
      label: 'OCR',
      messages: [
        { role: 'system', content: OCR_API_PROMPT },
        {
          role: 'user',
          content: [
            { type: 'image', mimeType: 'image/png', data: request.png },
            { type: 'text', text: OCR_USER_INSTRUCTION },
          ],
        },
      ],
      maxNewTokens: request.endpoint.maxTokens,
      temperature: 0,
      jsonSchema: TRANSCRIPTION_JSON_SCHEMA,
      structuredOutput: 'json_schema',
      timeoutMs: request.timeoutMs,
      requestId: request.requestId,
    });
    return parseTranscription(result.text, result.finishReason);
  }

  private readMessage(payload: Record<string, unknown>): RemoteChatResult {
    const content = payload.content;
    if (!Array.isArray(content))
      throw invalid('LLM API returned an unexpected response shape');
    const texts: string[] = [];
    for (const block of content) {
      if (!block || typeof block !== 'object')
        throw invalid('LLM API returned an unexpected response shape');
      const record = block as Record<string, unknown>;
      // Thinking blocks are internal; only text blocks form the answer.
      if (record.type !== 'text') continue;
      if (typeof record.text !== 'string')
        throw invalid('LLM API returned an unexpected response shape');
      texts.push(record.text);
    }
    const stopReason = payload.stop_reason;
    if (stopReason === 'refusal') throw invalid('LLM API refused to answer');
    if (texts.length === 0) throw invalid('LLM API returned no text content');
    let finish: LocalFinishReason = 'unknown';
    if (stopReason === 'end_turn') finish = 'stop';
    else if (stopReason === 'max_tokens' || stopReason === 'stop_sequence')
      finish = 'length';
    const usage = payload.usage as Record<string, unknown> | undefined;
    const tokens = usage?.output_tokens;
    return {
      text: texts.join(''),
      tokensGenerated:
        typeof tokens === 'number' && Number.isInteger(tokens) && tokens >= 0
          ? tokens
          : null,
      finishReason: finish,
    };
  }
}
