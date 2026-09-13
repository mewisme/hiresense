import { BadRequestException } from '@nestjs/common';
import { describe, expect, it } from '@jest/globals';
import { ParsePublicIdPipe } from './parse-public-id.pipe';

describe('ParsePublicIdPipe', () => {
  const pipe = new ParsePublicIdPipe();

  it('returns a valid public ID unchanged', () => {
    expect(pipe.transform('Abc123_-xyZ0')).toBe('Abc123_-xyZ0');
  });

  it.each(['short', 'Abc123+/xyZ0', 123456789012, null])(
    'rejects invalid public ID %p',
    (value) => {
      expect(() => pipe.transform(value)).toThrow(BadRequestException);
    },
  );
});
