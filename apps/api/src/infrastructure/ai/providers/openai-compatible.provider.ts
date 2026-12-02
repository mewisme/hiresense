import { Injectable } from '@nestjs/common';
import type { LocalFinishReason } from '@hiresense/types';
import { AiClientError } from '../ai-client.error';
import type { RemoteChatMessage, RemotePdfDocument } from '../inference.types';
import {
  openAiEndpoint,
  postRemoteJson,
  type RemoteLabel,
} from '../remote-http.client';
import { OCR_API_PROMPT, parseTranscription } from './ocr-transcription';
import type {
  RemoteChatRequest,
  RemoteChatResult,
  RemoteEmbeddingRequest,
  RemoteImageRequest,
  RemoteTranscription,
} from './remote-provider.types';

function bearer(key: string | undefined): Record<string, string> {
  const value = key?.trim();
  return value ? { authorization: `Bearer ${value}` } : {};
}

function invalid(message: string): AiClientError {
  return new AiClientError('AI_INVALID_RESPONSE', message);
}

function toWireMessages(
  messages: RemoteChatMessage[],
  document?: RemotePdfDocument,
): unknown[] {
  const documentIndex = document
    ? messages.findLastIndex((message) => message.role === 'user')
    : -1;
  if (document && documentIndex < 0)
    throw new AiClientError(
      'AI_INVALID_REQUEST',
      'PDF input requires a user message',
      422,
    );
  return messages.map((message, index) => {
    const parts: unknown[] | null =
      typeof message.content === 'string'
        ? null
        : message.content.map((part) =>
            part.type === 'text'
              ? { type: 'text', text: part.text }
              : {
                  type: 'image_url',
                  image_url: {
                    url: `data:${part.mimeType};base64,${Buffer.from(part.data).toString('base64')}`,
                  },
                },
          );
    if (document && index === documentIndex) {
      const content = parts ?? [{ type: 'text', text: message.content }];
      content.push({
        type: 'file',
        file: {
          filename: document.filename,
          file_data: `data:${document.mediaType};base64,${document.base64Data}`,
        },
      });
      return { role: message.role, content };
    }
    return { role: message.role, content: parts ?? message.content };
  });
}

function mentionsJson(messages: RemoteChatMessage[]): boolean {
  return messages.some((message) =>
    typeof message.content === 'string'
      ? message.content.toLowerCase().includes('json')
      : message.content.some(
          (part) =>
            part.type === 'text' && part.text.toLowerCase().includes('json'),
        ),
  );
}

function finishReason(value: unknown): LocalFinishReason {
  if (value === 'stop') return 'stop';
  if (value === 'length') return 'length';
  return 'unknown';
}

/** Any server implementing POST {base}/chat/completions and /embeddings. */
@Injectable()
export class OpenAiCompatibleProvider {
  async generate(request: RemoteChatRequest): Promise<RemoteChatResult> {
    const { endpoint } = request;
    const url = openAiEndpoint(
      endpoint.baseUrl,
      '/chat/completions',
      request.label,
    );
    const model = endpoint.model?.trim();
    if (!model)
      throw new AiClientError(
        `${request.label}_CONFIG_INVALID`,
        `Remote ${request.label} API model is not configured`,
      );
    // assistantPrefix is a local-model continuation: chat-completions servers
    // cannot prefill, so it is never forwarded to a remote provider.
    const body: Record<string, unknown> = {
      model,
      messages: toWireMessages(request.messages, request.document),
      stream: false,
      temperature: request.temperature,
      max_tokens: Math.min(request.maxNewTokens, endpoint.maxTokens),
    };
    if (endpoint.reasoningEffort !== 'auto')
      body.reasoning_effort = endpoint.reasoningEffort;
    const format = this.responseFormat(request);
    if (format) body.response_format = format;

    const payload = await postRemoteJson({
      url,
      headers: bearer(endpoint.key),
      body,
      timeoutMs: request.timeoutMs,
      label: request.label,
      requestId: request.requestId,
      signal: request.signal,
    });
    return this.readChoice(payload);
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
          ],
        },
      ],
      maxNewTokens: request.endpoint.maxTokens,
      temperature: 0,
      structuredOutput: 'json_object',
      timeoutMs: request.timeoutMs,
      requestId: request.requestId,
    });
    return parseTranscription(result.text, result.finishReason);
  }

  /** Batched /embeddings call; vectors come back in input order, validated. */
  async embed(request: RemoteEmbeddingRequest): Promise<number[][]> {
    const label: RemoteLabel = 'EMBEDDING';
    const url = openAiEndpoint(request.baseUrl, '/embeddings', label);
    const model = request.model?.trim();
    if (!model)
      throw new AiClientError(
        'EMBEDDING_CONFIG_INVALID',
        'Remote embedding API model is not configured',
      );
    const vectors: number[][] = [];
    const deadline = performance.now() + request.timeoutMs;
    for (
      let start = 0;
      start < request.texts.length;
      start += request.batchSize
    ) {
      const batch = request.texts.slice(start, start + request.batchSize);
      const payload = await postRemoteJson({
        url,
        headers: bearer(request.key),
        body: { model, input: batch, encoding_format: 'float' },
        timeoutMs: Math.max(1, deadline - performance.now()),
        label,
        requestId: request.requestId,
        signal: request.signal,
      });
      vectors.push(...this.readEmbeddings(payload, batch.length, request));
    }
    return vectors;
  }

  private responseFormat(request: RemoteChatRequest): unknown {
    if (request.structuredOutput === 'off') return undefined;
    if (request.structuredOutput === 'json_schema' && request.jsonSchema)
      // Not strict: strict mode rejects keywords the domain schemas use.
      return {
        type: 'json_schema',
        json_schema: {
          name: 'response',
          schema: request.jsonSchema,
          strict: false,
        },
      };
    // OpenAI rejects json_object when no message ever says "JSON".
    return mentionsJson(request.messages) ? { type: 'json_object' } : undefined;
  }

  private readChoice(payload: Record<string, unknown>): RemoteChatResult {
    const choices = payload.choices;
    const choice = Array.isArray(choices) ? (choices[0] as unknown) : undefined;
    if (!choice || typeof choice !== 'object')
      throw invalid('LLM API returned an unexpected response shape');
    const record = choice as Record<string, unknown>;
    const message = record.message;
    if (!message || typeof message !== 'object')
      throw invalid('LLM API returned an unexpected response shape');
    const content = message as Record<string, unknown>;
    if (content.refusal) throw invalid('LLM API refused to answer');
    let text: string;
    if (typeof content.content === 'string') text = content.content;
    else if (
      Array.isArray(content.content) &&
      content.content.every(
        (part) =>
          part &&
          typeof part === 'object' &&
          typeof (part as Record<string, unknown>).text === 'string',
      )
    )
      text = (content.content as Array<{ text: string }>)
        .map((part) => part.text)
        .join('');
    else throw invalid('LLM API returned no text content');
    const usage = payload.usage as Record<string, unknown> | undefined;
    const tokens = usage?.completion_tokens;
    return {
      text,
      tokensGenerated:
        typeof tokens === 'number' && Number.isInteger(tokens) && tokens >= 0
          ? tokens
          : null,
      finishReason: finishReason(record.finish_reason),
    };
  }

  private readEmbeddings(
    payload: Record<string, unknown>,
    count: number,
    request: RemoteEmbeddingRequest,
  ): number[][] {
    const data = payload.data;
    if (!Array.isArray(data) || data.length !== count)
      throw invalid(
        'Embedding API returned a different vector count than input count',
      );
    const byIndex: Array<number[] | undefined> = new Array<
      number[] | undefined
    >(count).fill(undefined);
    for (const item of data) {
      if (!item || typeof item !== 'object')
        throw invalid('Embedding API returned an unexpected response shape');
      const { index, embedding } = item as Record<string, unknown>;
      if (
        typeof index !== 'number' ||
        !Number.isInteger(index) ||
        index < 0 ||
        index >= count ||
        byIndex[index] !== undefined ||
        !Array.isArray(embedding)
      )
        throw invalid('Embedding API returned inconsistent item indexes');
      if (embedding.length !== request.outputDimension)
        throw invalid('Embedding API returned an unexpected dimension');
      if (
        !embedding.every(
          (value) => typeof value === 'number' && Number.isFinite(value),
        )
      )
        throw invalid('Embedding API returned a non-finite vector value');
      byIndex[index] = embedding as number[];
    }
    return byIndex.map((vector) => {
      if (!vector) throw invalid('Embedding API response is incomplete');
      return request.normalize ? normalized(vector) : vector;
    });
  }
}

function normalized(vector: number[]): number[] {
  let sum = 0;
  for (const value of vector) sum += value * value;
  const norm = Math.sqrt(sum);
  return norm === 0 ? vector : vector.map((value) => value / norm);
}
