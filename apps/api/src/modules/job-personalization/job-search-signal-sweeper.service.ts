import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import {
  SIGNAL_SWEEP_BATCH,
  SIGNAL_SWEEP_INTERVAL_MS,
} from './job-personalization.policy';

/**
 * Physically removes expired search signals. Reads already ignore expired rows,
 * so a stopped worker never lets stale interest influence ranking.
 */
@Injectable()
export class JobSearchSignalSweeperService
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger(JobSearchSignalSweeperService.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(private readonly prisma: PrismaService) {}

  onApplicationBootstrap(): void {
    void this.runSafely();
    this.timer = setInterval(() => {
      void this.runSafely();
    }, SIGNAL_SWEEP_INTERVAL_MS);
    this.timer.unref();
  }

  onApplicationShutdown(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async sweep(now: Date = new Date()): Promise<number> {
    let total = 0;
    for (;;) {
      const deleted = await this.prisma.$executeRaw`
        DELETE FROM candidate_job_search_signals
        WHERE id IN (
          SELECT id FROM candidate_job_search_signals
          WHERE expires_at <= ${now}
          ORDER BY expires_at
          LIMIT ${SIGNAL_SWEEP_BATCH}
        )`;
      total += deleted;
      if (deleted < SIGNAL_SWEEP_BATCH) return total;
    }
  }

  private async runSafely(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      await this.sweep();
    } catch (error) {
      this.logger.warn({
        event: 'job_search_signal_sweep_failed',
        error: error instanceof Error ? error.message : 'unknown error',
      });
    } finally {
      this.running = false;
    }
  }
}
