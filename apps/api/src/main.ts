import { ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { NextFunction, Request, Response } from 'express';
import { Logger, PinoLogger } from 'nestjs-pino';
import { AppModule } from './app.module';
import { resolveRequestId, runWithRequestId } from './common/request-context';
import {
  MetricsService,
  resolveHttpMetricRoute,
} from './infrastructure/metrics/metrics.service';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { bufferLogs: true });
  app.useLogger(app.get(Logger));
  const config = app.get(ConfigService);
  const metricsService = app.get(MetricsService);
  const port = config.getOrThrow<number>('app.port');
  const environment = config.getOrThrow<string>('app.environment');
  const corsAllowedOrigins = config.getOrThrow<string[]>('cors.allowedOrigins');
  app.setGlobalPrefix('api');
  app.use((request: Request, response: Response, next: NextFunction) => {
    const loggerRequestId = (request as Request & { id?: unknown }).id;
    const requestId =
      typeof loggerRequestId === 'string'
        ? loggerRequestId
        : resolveRequestId(request.header('x-request-id'));
    const startedAt = performance.now();
    response.setHeader('x-request-id', requestId);
    response.once('finish', () => {
      const durationSeconds = (performance.now() - startedAt) / 1000;
      const metricRoute = resolveHttpMetricRoute(request);
      const fields = {
        event: 'http_request',
        requestId,
        method: request.method,
        path: request.path,
        statusCode: response.statusCode,
        durationMs: Math.round(durationSeconds * 100000) / 100,
      };
      if (metricRoute !== '/api/metrics')
        metricsService.observeHttpRequest({
          method: request.method,
          route: metricRoute,
          statusCode: response.statusCode,
          durationSeconds,
        });
      if (response.statusCode >= 500)
        PinoLogger.root.error(fields, 'HTTP request failed');
      else PinoLogger.root.info(fields, 'HTTP request completed');
    });
    runWithRequestId(requestId, next);
  });
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  app.enableCors({
    origin: corsAllowedOrigins.length > 0 ? corsAllowedOrigins : false,
    credentials: false,
    allowedHeaders: ['Authorization', 'Content-Type', 'X-Request-Id'],
    exposedHeaders: ['X-Request-Id'],
    methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  });
  await app.listen(port);
  PinoLogger.root.info(
    { event: 'service_started', port, runtimeEnvironment: environment },
    'HireSense API started',
  );
}

void bootstrap();
