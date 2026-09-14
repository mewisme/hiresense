import { describe, expect, it } from '@jest/globals';
import {
  DISCLOUD_DEFAULT_CHUNK_SIZE_BYTES,
  DISCLOUD_MAX_CHUNK_SIZE_BYTES,
  decodeDiscordBotId,
  parseDiscloudBots,
  parseDiscloudChunkSizeBytes,
} from './storage.config';

function tokenFor(id: string, suffix = 'signature'): string {
  return `${Buffer.from(id).toString('base64url')}.payload.${suffix}`;
}

describe('storage config', () => {
  it('decodes the Discord bot id from the token first segment', () => {
    expect(decodeDiscordBotId(tokenFor('123456789012345678'))).toBe(
      '123456789012345678',
    );
  });

  it('builds bot config from tokens without separate keys', () => {
    const first = tokenFor('123456789012345678', 'a');
    const second = tokenFor('987654321098765432', 'b');

    expect(parseDiscloudBots(`${first}, ${second}`)).toEqual([
      { id: '123456789012345678', token: first },
      { id: '987654321098765432', token: second },
    ]);
  });

  it('rejects duplicate bot ids even when token signatures differ', () => {
    const first = tokenFor('123456789012345678', 'a');
    const second = tokenFor('123456789012345678', 'b');
    expect(() => parseDiscloudBots(`${first},${second}`)).toThrow(
      'Duplicate DisCloud bot id',
    );
  });

  it('rejects an invalid Discord bot token', () => {
    expect(() => decodeDiscordBotId('invalid.token.value')).toThrow(
      'Invalid Discord bot token id',
    );
    expect(() => decodeDiscordBotId('missing-segments')).toThrow(
      'Invalid Discord bot token format',
    );
  });

  it('uses one 10 MiB threshold for direct uploads and chunk size', () => {
    expect(parseDiscloudChunkSizeBytes(undefined)).toBe(
      DISCLOUD_DEFAULT_CHUNK_SIZE_BYTES,
    );
    expect(parseDiscloudChunkSizeBytes(String(8 * 1024 * 1024))).toBe(
      DISCLOUD_DEFAULT_CHUNK_SIZE_BYTES,
    );
    expect(parseDiscloudChunkSizeBytes(String(15 * 1024 * 1024))).toBe(
      15 * 1024 * 1024,
    );
  });

  it('rejects a DisCloud chunk size above 20 MiB', () => {
    expect(() =>
      parseDiscloudChunkSizeBytes(String(DISCLOUD_MAX_CHUNK_SIZE_BYTES + 1)),
    ).toThrow('DISCLOUD_CHUNK_SIZE_BYTES must not exceed');
  });
});
