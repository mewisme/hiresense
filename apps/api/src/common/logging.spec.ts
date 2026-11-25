import { describe, expect, it } from '@jest/globals';
import {
  LOG_REDACTION_PATHS,
  serializeHttpRequest,
  serializeHttpResponse,
} from './logging';

describe('structured logging helpers', () => {
  it('serializes only safe request metadata and drops query data', () => {
    const serialized = serializeHttpRequest({
      id: 'req-123',
      method: 'POST',
      url: '/api/auth/login?token=secret',
      headers: { authorization: 'Bearer secret' },
      body: { password: 'secret' },
    });
    expect(serialized).toEqual({
      id: 'req-123',
      method: 'POST',
      path: '/api/auth/login',
    });
    expect(JSON.stringify(serialized)).not.toContain('secret');
  });

  it('serializes only response status', () => {
    expect(
      serializeHttpResponse({
        statusCode: 204,
        headers: { 'set-cookie': 'secret' },
      }),
    ).toEqual({
      statusCode: 204,
    });
  });

  it('keeps critical secret and AI-content fields in the redaction policy', () => {
    expect(LOG_REDACTION_PATHS).toEqual(
      expect.arrayContaining([
        'password',
        'refreshToken',
        'tokenHash',
        'rawText',
        'rawOutput',
        'endpoint',
        'p256dh',
        'auth',
        'vapidPrivateKey',
      ]),
    );
  });
});
