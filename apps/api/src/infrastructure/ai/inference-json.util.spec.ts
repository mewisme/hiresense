import { describe, expect, it } from '@jest/globals';
import {
  extractJsonObjectFromResponse,
  InferenceJsonError,
  parseStrictJson,
  parseStrictJsonObject,
} from './inference-json.util';

function reason(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    if (error instanceof InferenceJsonError) return error.reason;
    throw error;
  }
  return 'none';
}

describe('parseStrictJson', () => {
  it('parses valid JSON and keeps the same key in different objects', () => {
    expect(
      parseStrictJson('{"a":{"x":1},"b":{"x":2},"c":[{"x":3},{"x":4}]}'),
    ).toEqual({
      a: { x: 1 },
      b: { x: 2 },
      c: [{ x: 3 }, { x: 4 }],
    });
  });

  it('rejects duplicate keys at any depth, including escaped spellings', () => {
    expect(reason(() => parseStrictJson('{"a":1,"a":2}'))).toBe(
      'DUPLICATE_KEY',
    );
    expect(reason(() => parseStrictJson('{"o":[{"k":1,"k":2}]}'))).toBe(
      'DUPLICATE_KEY',
    );
    expect(reason(() => parseStrictJson('{"a":1,"\\u0061":2}'))).toBe(
      'DUPLICATE_KEY',
    );
  });

  it('rejects comments, trailing commas, empty and truncated input', () => {
    for (const bad of [
      '{"a":1,}',
      '{"a":1 /* c */}',
      '// c\n{}',
      '',
      '{"a":',
      '{"a":1} x',
      "{'a':1}",
    ])
      expect(reason(() => parseStrictJson(bad))).toBe('INVALID_JSON');
  });

  it('requires an object when asked', () => {
    expect(reason(() => parseStrictJsonObject('[1]'))).toBe('OBJECT_EXPECTED');
    expect(reason(() => parseStrictJsonObject('"x"'))).toBe('OBJECT_EXPECTED');
  });
});

describe('extractJsonObjectFromResponse', () => {
  it('unwraps fences and surrounding prose without repairing content', () => {
    expect(extractJsonObjectFromResponse('```json\n{"a":1}\n```')).toEqual({
      a: 1,
    });
    expect(extractJsonObjectFromResponse('Here you go: {"a":1} done')).toEqual({
      a: 1,
    });
    expect(extractJsonObjectFromResponse('  {"a":1}  ')).toEqual({ a: 1 });
  });

  it('still rejects duplicate keys and broken JSON inside fences', () => {
    expect(
      reason(() =>
        extractJsonObjectFromResponse('```json\n{"a":1,"a":2}\n```'),
      ),
    ).toBe('DUPLICATE_KEY');
    expect(
      reason(() => extractJsonObjectFromResponse('```json\n{"a":\n```')),
    ).toBe('INVALID_JSON');
    expect(reason(() => extractJsonObjectFromResponse('no json here'))).toBe(
      'INVALID_JSON',
    );
  });
});
