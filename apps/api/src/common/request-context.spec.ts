import { describe, expect, it } from '@jest/globals';
import {
  getRequestId,
  resolveRequestId,
  runWithRequestId,
} from './request-context';

describe('request context', () => {
  it('preserves valid request ids and rejects unsafe values', () => {
    expect(resolveRequestId('req-123.trace')).toBe('req-123.trace');
    expect(resolveRequestId('bad\nvalue')).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('keeps request id across async work', async () => {
    await runWithRequestId('req-context', async () => {
      await Promise.resolve();
      expect(getRequestId()).toBe('req-context');
    });
    expect(getRequestId()).toBeUndefined();
  });
});
