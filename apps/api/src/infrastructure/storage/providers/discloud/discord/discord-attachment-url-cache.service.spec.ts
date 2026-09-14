import { describe, expect, it } from '@jest/globals';
import { discordAttachmentUrlCacheTtlMs } from './discord-attachment-url-cache.service';

describe('discordAttachmentUrlCacheTtlMs', () => {
  it('expires cache before Discord signed URL expiry', () => {
    const now = 1_700_000_000_000;
    const expiresAtSeconds = now / 1000 + 120;
    const url = `https://cdn.discordapp.com/file.pdf?ex=${Math.floor(expiresAtSeconds).toString(16)}&is=0&hm=x`;
    expect(discordAttachmentUrlCacheTtlMs(url, now)).toBe(90_000);
  });

  it('does not cache an already expired signed URL', () => {
    const now = 1_700_000_000_000;
    const url = `https://cdn.discordapp.com/file.pdf?ex=${Math.floor(now / 1000).toString(16)}`;
    expect(discordAttachmentUrlCacheTtlMs(url, now)).toBe(0);
  });
});
