import { Global, Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { MetricsModule } from '../metrics/metrics.module';
import { AsyncJobQueueService } from './async-job-queue.service';

@Global()
@Module({
  imports: [ConfigModule, MetricsModule],
  providers: [AsyncJobQueueService],
  exports: [AsyncJobQueueService],
})
export class QueueModule {}
