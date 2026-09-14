import { createServer, type ServerResponse } from 'node:http';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { Logger as PinoLogger } from 'nestjs-pino';
import { AiClientService } from './infrastructure/ai/ai-client.service';
import { PrismaService } from './infrastructure/database/prisma.service';
import { MetricsService } from './infrastructure/metrics/metrics.service';
import { AsyncJobQueueService } from './infrastructure/queue/async-job-queue.service';
import { WorkerModule } from './worker/worker.module';

function json(response: ServerResponse, statusCode: number, body: unknown) {
  response.writeHead(statusCode, {
    'content-type': 'application/json; charset=utf-8',
  });
  response.end(JSON.stringify(body));
}

async function bootstrap() {
  const isProduction = process.env.NODE_ENV === 'production';
  const app = await NestFactory.createApplicationContext(WorkerModule, {
    bufferLogs: isProduction,
  });
  if (isProduction) app.useLogger(app.get(PinoLogger));
  const config = app.get(ConfigService);
  const prisma = app.get(PrismaService);
  const ai = app.get(AiClientService);
  const queue = app.get(AsyncJobQueueService);
  const metrics = app.get(MetricsService);
  const port = config.getOrThrow<number>('queue.workerPort');
  const server = createServer(async (request, response) => {
    if (request.url === '/health') return json(response, 200, { status: 'ok' });
    if (request.url === '/health/ready') {
      try {
        await Promise.all([
          prisma.$queryRaw`SELECT 1`,
          ai.checkReady(),
          queue.checkReady(),
        ]);
        return json(response, 200, { status: 'ready' });
      } catch {
        return json(response, 503, { status: 'not_ready' });
      }
    }
    if (request.url === '/metrics') {
      response.writeHead(200, { 'content-type': metrics.contentType });
      return response.end(await metrics.render());
    }
    json(response, 404, { status: 'not_found' });
  });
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
