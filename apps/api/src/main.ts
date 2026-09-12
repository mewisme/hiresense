import { ValidationPipe, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { NextFunction, Request, Response } from 'express';
import { AppModule } from './app.module';
import { resolveRequestId, runWithRequestId } from './common/request-context';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);

  const config = app.get(ConfigService);

  const port = config.getOrThrow<number>('app.port');
  const environment = config.getOrThrow<string>('app.environment');

  app.setGlobalPrefix('api');

  app.use((request: Request, response: Response, next: NextFunction) => {
    const requestId = resolveRequestId(request.header('x-request-id'));
    response.setHeader('x-request-id', requestId);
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

  Logger.log(
    `HireSense API running on http://localhost:${port}/api [${environment}]`,
  );
}

void bootstrap();
