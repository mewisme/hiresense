import type { ResumeProfile, ResumeProfileCorrection } from '@hiresense/types';
import { Injectable } from '@nestjs/common';
import type { ResumeParseProfile } from '../../generated/prisma/client';
import type { Prisma } from '../../generated/prisma/client';
import { ResumeProfileCorrectionsRepository } from './repositories/resume-profile-corrections.repository';
import { ResumeProfileStorageService } from './resume-profile-storage.service';
import { applyCorrection } from './resume-profile-merge.util';

/** Stored correction document: the correction plus the schema version. */
export type ResumeProfileCorrectionDocument = ResumeProfileCorrection & {
  schemaVersion: ResumeProfile['schemaVersion'];
};

export interface ResolvedResumeProfile {
  profile: ResumeProfile;
  corrected: boolean;
  correction: ResumeProfileCorrection | null;
}

@Injectable()
export class ResumeProfileReaderService {
  constructor(
    private readonly storage: ResumeProfileStorageService,
    private readonly corrections: ResumeProfileCorrectionsRepository,
  ) {}

  /** Loads the immutable profile and applies the latest eligible correction. */
  async read(
    pointer: Pick<ResumeParseProfile, 'id' | 'profileFileObjectId' | 'sha256'>,
    options: {
      correctionCreatedAtLte?: Date;
      db?: Prisma.TransactionClient;
    } = {},
  ): Promise<ResolvedResumeProfile> {
    const base = await this.storage.load<ResumeProfile>(
      pointer.profileFileObjectId,
      pointer.sha256,
    );
    const row = await this.corrections.findLatestForProfile(
      pointer.id,
      options.correctionCreatedAtLte,
      options.db,
    );
    if (!row) return { profile: base, corrected: false, correction: null };
    const { schemaVersion: _schemaVersion, ...correction } =
      await this.storage.load<ResumeProfileCorrectionDocument>(
        row.fileObjectId,
        row.sha256,
      );
    return {
      profile: applyCorrection(base, correction),
      corrected: true,
      correction,
    };
  }
}
