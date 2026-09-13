import { Injectable, NotFoundException } from '@nestjs/common';
import { PublicJobsService } from '../jobs/public-jobs.service';
import { CandidateProfilesRepository } from './repositories/candidate-profiles.repository';
import { SavedJobsRepository } from './repositories/saved-jobs.repository';

@Injectable()
export class SavedJobsService {
  constructor(
    private readonly candidateProfilesRepository: CandidateProfilesRepository,
    private readonly savedJobsRepository: SavedJobsRepository,
    private readonly publicJobsService: PublicJobsService,
  ) {}

  async list(userId: bigint) {
    const profile = await this.candidateProfilesRepository.findByUserId(userId);
    if (!profile) throw new NotFoundException('Candidate profile not found');
    const saved = await this.savedJobsRepository.list(profile.id);
    const items = await Promise.all(
      saved.map(async (item) => {
        try {
          const detail = await this.publicJobsService.getDetail(
            item.job.publicId,
          );
          return { ...detail, savedAt: item.savedAt };
        } catch (error) {
          if (error instanceof NotFoundException) return null;
          throw error;
        }
      }),
    );
    return items.filter((item) => item !== null);
  }

  async status(userId: bigint, jobPublicId: string) {
    const { profile, job } = await this.resolve(userId, jobPublicId);
    const saved = await this.savedJobsRepository.find(profile.id, job.id);
    return { saved: !!saved, savedAt: saved?.savedAt ?? null };
  }

  async save(userId: bigint, jobPublicId: string) {
    const { profile, job } = await this.resolve(userId, jobPublicId);
    const saved = await this.savedJobsRepository.save(profile.id, job.id);
    return { saved: true, savedAt: saved.savedAt };
  }

  async unsave(userId: bigint, jobPublicId: string) {
    const { profile, job } = await this.resolve(userId, jobPublicId);
    await this.savedJobsRepository.unsave(profile.id, job.id);
    return { saved: false, savedAt: null };
  }

  private async resolve(userId: bigint, jobPublicId: string) {
    const profile = await this.candidateProfilesRepository.findByUserId(userId);
    if (!profile) throw new NotFoundException('Candidate profile not found');
    const { job } = await this.publicJobsService.getDetail(jobPublicId);
    return { profile, job };
  }
}
