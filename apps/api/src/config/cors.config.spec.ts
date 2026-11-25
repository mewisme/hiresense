import { describe, expect, it } from '@jest/globals';
import { resolveCorsAllowedOrigins } from './cors.config';

describe('resolveCorsAllowedOrigins', () => {
  it('allows only the local web origin by default outside production', () => {
    expect(resolveCorsAllowedOrigins(undefined, 'development')).toEqual([
      'http://localhost:3000',
      'http://127.0.0.1:3000',
    ]);
  });

  it('denies cross-origin requests by default in production', () => {
    expect(resolveCorsAllowedOrigins(undefined, 'production')).toEqual([]);
  });

  it('normalizes, deduplicates, and preserves explicit origins', () => {
    expect(
      resolveCorsAllowedOrigins(
        'https://app.example.com/, http://localhost:3000,https://app.example.com',
        'production',
      ),
    ).toEqual(['https://app.example.com', 'http://localhost:3000']);
  });

  it.each([
    '*',
    'ftp://example.com',
    'https://example.com/path',
    'https://example.com/?x=1',
  ])('rejects unsafe or non-origin value %s', (value) => {
    expect(() => resolveCorsAllowedOrigins(value, 'production')).toThrow();
  });
});
