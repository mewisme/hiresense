import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { FileStorageService } from '../files/file-storage.service';
import { RESUME_PROFILES_BUCKET } from './resume-profile.constants';

export const RESUME_PROFILE_SWEEP_INTERVAL_MS = 6 * 60 * 60 * 1000;
export const RESUME_PROFILE_SWEEP_MIN_AGE_MS = 60 * 60 * 1000;
export const RESUME_PROFILE_SWEEP_BATCH = 100;

/** Deletes profile objects that no pointer row references (failed writes). */
@Injectable()
export class ResumeProfileSweeperService
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger(ResumeProfileSweeperService.name);
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly fileStorageService: FileStorageService,
  ) {}

  onApplicationBootstrap(): void {
    void this.runSafely();
    this.timer = setInterval(() => {
      void this.runSafely();
    }, RESUME_PROFILE_SWEEP_INTERVAL_MS);
    this.timer.unref();
  }

  onApplicationShutdown(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async sweep(now: Date = new Date()): Promise<number> {
    const orphans = await this.prisma.fileObject.findMany({
      where: {
        bucket: RESUME_PROFILES_BUCKET,
        status: { in: ['ACTIVE', 'FAILED', 'UPLOADING'] },
        createdAt: {
          lt: new Date(now.getTime() - RESUME_PROFILE_SWEEP_MIN_AGE_MS),
        },
        resumeProfileFiles: { none: {} },
        resumeProfileCorrections: { none: {} },
      },
      select: { id: true },
      orderBy: { id: 'asc' },
      take: RESUME_PROFILE_SWEEP_BATCH,
    });

    let deleted = 0;
    for (const orphan of orphans) {
      try {
        await this.fileStorageService.delete(orphan.id);
        deleted += 1;
      } catch (error) {
        this.logger.warn(
          `Failed to delete orphan profile object ${orphan.id.toString()}: ${
            error instanceof Error ? error.message : 'unknown error'
          }`,
        );
      }
    }
    return deleted;
  }

  private async runSafely(): Promise<void> {
    try {
      await this.sweep();
    } catch (error) {
      this.logger.warn(
        `Resume profile sweep failed: ${
          error instanceof Error ? error.message : 'unknown error'
        }`,
      );
    }
  }
}
