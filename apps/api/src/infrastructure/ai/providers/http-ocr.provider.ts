import { Injectable } from '@nestjs/common';
import { AiClientError } from '../ai-client.error';
import {
  decodeJsonObject,
  fetchBounded,
  MAX_REMOTE_JSON_BYTES,
  mapRemoteStatus,
} from '../remote-http.client';

/**
 * Lightweight HTTP OCR: POST the lossless PNG as multipart `file`, expect
 * `{text: string}`. Only used after local OCR failed and a URL is configured.
 */
@Injectable()
export class HttpOcrProvider {
  async transcribe(input: {
    url: string;
    png: Uint8Array;
    timeoutMs: number;
    requestId?: string;
  }): Promise<string> {
    const form = new FormData();
    form.append(
      'file',
      new Blob([Uint8Array.from(input.png)], { type: 'image/png' }),
      'page.png',
    );
    const response = await fetchBounded({
      url: input.url,
      method: 'POST',
      headers: input.requestId ? { 'x-request-id': input.requestId } : {},
      body: form,
      timeoutMs: input.timeoutMs,
      maxBytes: MAX_REMOTE_JSON_BYTES,
    });
    if (response.status !== 200) throw mapRemoteStatus(response.status, 'OCR');
    const payload = decodeJsonObject(response.bytes);
    if (typeof payload.text !== 'string')
      throw new AiClientError(
        'AI_INVALID_RESPONSE',
        'HTTP OCR returned an invalid transcription',
      );
    return payload.text.trim();
  }
}
