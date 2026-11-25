import { createServer } from 'node:http';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { Logger as PinoLogger } from 'nestjs-pino';
import { AiInferenceService } from './infrastructure/ai/ai-inference.service';
import { PrismaService } from './infrastructure/database/prisma.service';
import { MetricsService } from './infrastructure/metrics/metrics.service';
import { AsyncJobQueueService } from './infrastructure/queue/async-job-queue.service';
import { NotificationQueueService } from './modules/notifications/notification-queue.service';
import { resolveNotificationsConfig } from './config/notifications.config';
import { WorkerModule } from './worker/worker.module';
import { createWorkerHealthHandler } from './worker/worker-health';

async function bootstrap() {
  const isProduction = process.env.NODE_ENV === 'production';
  const app = await NestFactory.createApplicationContext(WorkerModule, {
    bufferLogs: isProduction,
  });
  if (isProduction) app.useLogger(app.get(PinoLogger));
  const config = app.get(ConfigService);
  const prisma = app.get(PrismaService);
  const ai = app.get(AiInferenceService);
  const queue = app.get(AsyncJobQueueService);
  const metrics = app.get(MetricsService);
  const notificationQueue = app.get(NotificationQueueService);
  const notificationsEnabled = resolveNotificationsConfig().enabled;
  const port = config.getOrThrow<number>('queue.workerPort');
  const server = createServer(
    createWorkerHealthHandler({
      checkReady: async () => {
        const [, , , notificationHealth] = await Promise.all([
          prisma.$queryRaw`SELECT 1`,
          ai.checkReady(),
          queue.checkReady(),
          notificationsEnabled
            ? notificationQueue.checkHealth()
            : Promise.resolve(null),
        ]);
        if (notificationsEnabled && notificationHealth?.status !== 'up') {
          throw new Error('Notification queue is not ready');
        }
      },
      renderMetrics: () => metrics.render(),
      metricsContentType: metrics.contentType,
    }),
  );
  server.listen(port, '0.0.0.0', () => {
    new Logger('Bootstrap').log({
      event: 'service_started',
      port,
      message: 'HireSense worker started',
    });
  });

  const shutdown = async () => {
    server.close();
    await app.close();
  };
  process.once('SIGINT', () => void shutdown());
  process.once('SIGTERM', () => void shutdown());
}

void bootstrap();
