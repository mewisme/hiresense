import { describe, expect, it } from '@jest/globals';
import { isPublicId } from './is-public-id.validator';

describe('isPublicId', () => {
  it('accepts 12-character base64url IDs', () => {
    expect(isPublicId('Abc123_-xyZ0')).toBe(true);
  });

  it.each(['short', 'Abc123_-xyZ01', 'Abc123+/xyZ0', 'Abc123 xyZ00', ''])(
    'rejects invalid public ID %p',
    (value) => {
      expect(isPublicId(value)).toBe(false);
    },
  );

  it('rejects non-string values', () => {
    expect(isPublicId(123456789012)).toBe(false);
  });
});
