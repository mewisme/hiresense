import { describe, expect, it, jest } from '@jest/globals';
import type { ResumeProfileCorrectionsRepository } from './repositories/resume-profile-corrections.repository';
import { ResumeProfileReaderService } from './resume-profile-reader.service';
import type { ResumeProfileStorageService } from './resume-profile-storage.service';

const pointer = { id: 1n, profileFileObjectId: 10n, sha256: 'a'.repeat(64) };

function createService() {
  const load = jest.fn<(id: bigint, sha: string) => Promise<unknown>>();
  const findLatestForProfile =
    jest.fn<
      (
        id: bigint,
        lte?: Date,
        db?: unknown,
      ) => Promise<{ fileObjectId: bigint; sha256: string } | null>
    >();
  const service = new ResumeProfileReaderService(
    { load } as unknown as ResumeProfileStorageService,
    { findLatestForProfile } as unknown as ResumeProfileCorrectionsRepository,
  );
  return { service, load, findLatestForProfile };
}

describe('ResumeProfileReaderService', () => {
  it('returns the base profile when no correction exists', async () => {
    const { service, load, findLatestForProfile } = createService();
    load.mockResolvedValue({ schemaVersion: 'profile-1', languages: [] });
    findLatestForProfile.mockResolvedValue(null);
    await expect(service.read(pointer)).resolves.toEqual({
      profile: { schemaVersion: 'profile-1', languages: [] },
      corrected: false,
      correction: null,
    });
  });

  it('applies the latest correction no newer than the cutoff', async () => {
    const { service, load, findLatestForProfile } = createService();
    const cutoff = new Date('2026-08-10T00:00:00.000Z');
    load
      .mockResolvedValueOnce({
        schemaVersion: 'profile-1',
        languages: [],
        experiences: [],
      })
      .mockResolvedValueOnce({
        schemaVersion: 'profile-1',
        languages: [{ name: 'English' }],
      });
    findLatestForProfile.mockResolvedValue({
      fileObjectId: 11n,
      sha256: 'b'.repeat(64),
    });

    const result = await service.read(pointer, {
      correctionCreatedAtLte: cutoff,
    });
    expect(findLatestForProfile).toHaveBeenCalledWith(1n, cutoff, undefined);
    expect(load).toHaveBeenLastCalledWith(11n, 'b'.repeat(64));
    expect(result.corrected).toBe(true);
    expect(result.correction).toEqual({ languages: [{ name: 'English' }] });
    expect(result.profile).toMatchObject({
      languages: [{ name: 'English' }],
      experiences: [],
    });
  });
});
