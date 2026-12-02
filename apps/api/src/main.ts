import { Logger, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { NextFunction, Request, Response } from 'express';
import { Logger as PinoLogger } from 'nestjs-pino';
import { AppModule } from './app.module';
import { WsServerService } from './infrastructure/realtime/transports/ws-server.service';
import { resolveRequestId, runWithRequestId } from './common/request-context';
import {
  MetricsService,
  resolveHttpMetricRoute,
} from './infrastructure/metrics/metrics.service';

async function bootstrap() {
  const isProduction = process.env.NODE_ENV === 'production';
  const app = await NestFactory.create(AppModule, { bufferLogs: isProduction });
  if (isProduction) app.useLogger(app.get(PinoLogger));
  const config = app.get(ConfigService);
  const metricsService = app.get(MetricsService);
  const logger = new Logger('HTTP');
  const port = config.getOrThrow<number>('app.port');
  const environment = config.getOrThrow<string>('app.environment');
  const corsAllowedOrigins = config.getOrThrow<string[]>('cors.allowedOrigins');
  app.setGlobalPrefix('api');
  // Trust only the immediate proxy hop so req.ip reflects the real client
  // behind a reverse proxy / Docker gateway (needed for rate limiting).
  const trustProxyHops = Number(process.env.API_TRUST_PROXY_HOPS ?? 1);
  const expressApp: { set: (key: string, value: number) => void } = app
    .getHttpAdapter()
    .getInstance();
  expressApp.set(
    'trust proxy',
    Number.isFinite(trustProxyHops) ? trustProxyHops : 1,
  );
  app.use((request: Request, response: Response, next: NextFunction) => {
    const loggerRequestId = (request as Request & { id?: unknown }).id;
    const requestId =
      typeof loggerRequestId === 'string'
        ? loggerRequestId
        : resolveRequestId(request.header('x-request-id'));
    const startedAt = performance.now();
    response.setHeader('x-request-id', requestId);
    const cookieHeader = request.header('cookie');
    const authHeader = request.header('authorization');
    const hasAuthCredentials = Boolean(
      authHeader ||
      (cookieHeader &&
        (cookieHeader.includes('hiresense.access') ||
          cookieHeader.includes('hiresense.refresh'))),
    );
    const isAuthRoute =
      request.path === '/api/auth' || request.path.startsWith('/api/auth/');

    if (hasAuthCredentials || isAuthRoute) {
      response.setHeader('Cache-Control', 'private, no-store');
    }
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
        logger.error({ ...fields, message: 'HTTP request failed' });
      else logger.log({ ...fields, message: 'HTTP request completed' });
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
    credentials: true,
    allowedHeaders: [
      'Authorization',
      'Content-Type',
      'X-Request-Id',
      'Range',
      'X-HireSense-Expected-Session',
    ],
    exposedHeaders: [
      'X-Request-Id',
      'Accept-Ranges',
      'Content-Range',
      'Content-Length',
    ],
    methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  });
  app.enableShutdownHooks();
  app.get(WsServerService).attach(app.getHttpServer());
  await app.listen(port);
  new Logger('Bootstrap').log({
    event: 'service_started',
    port,
    runtimeEnvironment: environment,
    message: 'HireSense API started',
  });
}

void bootstrap();
