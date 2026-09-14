import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MetricsService } from '../infrastructure/metrics/metrics.service';
import { AsyncJobQueueService } from '../infrastructure/queue/async-job-queue.service';
import { AI_JOB_QUEUE } from '../infrastructure/queue/queue.constants';

@Injectable()
export class QueueMetricsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(QueueMetricsService.name);
  private readonly intervalMs: number;
  private timer?: NodeJS.Timeout;

  constructor(
    config: ConfigService,
    private readonly queue: AsyncJobQueueService,
    private readonly metrics: MetricsService,
  ) {
    this.intervalMs = Math.min(
      5000,
      config.getOrThrow<number>('queue.reconcileIntervalMs'),
    );
  }

  onModuleInit() {
    void this.collect();
    this.timer = setInterval(() => void this.collect(), this.intervalMs);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async collect() {
    try {
      this.metrics.setQueueSnapshot(AI_JOB_QUEUE, await this.queue.snapshot());
    } catch (error) {
      this.logger.warn({
        event: 'queue_metrics_failed',
        error: error instanceof Error ? error.message : String(error),
        message: 'Queue metrics collection failed',
      });
    }
  }
}
