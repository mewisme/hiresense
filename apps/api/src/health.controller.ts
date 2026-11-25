import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { AiInferenceService } from './infrastructure/ai/ai-inference.service';
import { PrismaService } from './infrastructure/database/prisma.service';
import { AsyncJobQueueService } from './infrastructure/queue/async-job-queue.service';

@Controller('health')
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly aiInference: AiInferenceService,
    private readonly queue: AsyncJobQueueService,
  ) {}

  @Get()
  check() {
    return { status: 'ok' };
  }

  @Get('ready')
  async ready() {
    try {
      await Promise.all([
        this.prisma.$queryRaw`SELECT 1`,
        this.aiInference.checkReady(),
        this.queue.checkReady(),
      ]);
      return { status: 'ready' };
    } catch {
      throw new ServiceUnavailableException({
        status: 'not_ready',
      });
    }
  }
}
