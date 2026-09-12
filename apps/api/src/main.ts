import { ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { NextFunction, Request, Response } from 'express';
import { Logger, PinoLogger } from 'nestjs-pino';
import { AppModule } from './app.module';
import { resolveRequestId, runWithRequestId } from './common/request-context';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { bufferLogs: true });
  app.useLogger(app.get(Logger));
  const config = app.get(ConfigService);
  const port = config.getOrThrow<number>('app.port');
  const environment = config.getOrThrow<string>('app.environment');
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
      const fields = {
        event: 'http_request',
        requestId,
        method: request.method,
        path: request.path,
        statusCode: response.statusCode,
        durationMs: Math.round((performance.now() - startedAt) * 100) / 100,
      };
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
    origin: true,
    credentials: true,
  });
  await app.listen(port);
  PinoLogger.root.info(
    { event: 'service_started', port, runtimeEnvironment: environment },
    'HireSense API started',
  );
}

void bootstrap();
