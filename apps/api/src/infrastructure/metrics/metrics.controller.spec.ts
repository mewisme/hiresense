import { describe, expect, it, jest } from '@jest/globals';
import {
  ExecutionContext,
  UnauthorizedException,
  type CanActivate,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Response } from 'express';
import { MetricsBearerGuard } from './metrics-bearer.guard';
import { MetricsController } from './metrics.controller';
import { MetricsService } from './metrics.service';

const KEY = 'k'.repeat(40);

function context(authorization: string | undefined) {
  const setHeader = jest.fn();
  const ctx = {
    switchToHttp: () => ({
      getRequest: () => ({ headers: { authorization } }),
      getResponse: () => ({ setHeader }) as unknown as Response,
    }),
  } as unknown as ExecutionContext;
  return { ctx, setHeader };
}

function guard(key: string | undefined): CanActivate {
  const config = {
    get: (name: string) => (name === 'ai.serviceApiKey' ? key : undefined),
  } as unknown as ConfigService;
  return new MetricsBearerGuard(config);
}

describe('MetricsBearerGuard', () => {
  it('admits only the exact service credential', () => {
    const { ctx } = context(`Bearer ${KEY}`);
    expect(guard(KEY).canActivate(ctx)).toBe(true);
  });

  it.each([
    ['missing header', undefined],
    ['wrong key', `Bearer ${'x'.repeat(40)}`],
    ['shorter key', 'Bearer short'],
    ['wrong scheme', `Basic ${KEY}`],
    ['no token', 'Bearer '],
  ])('rejects %s with 401 and a Bearer challenge', (_name, header) => {
    const { ctx, setHeader } = context(header);
    expect(() => guard(KEY).canActivate(ctx)).toThrow(UnauthorizedException);
    expect(setHeader).toHaveBeenCalledWith('WWW-Authenticate', 'Bearer');
  });

  it('fails closed when no key is configured', () => {
    const { ctx } = context('Bearer ');
    expect(() => guard(undefined).canActivate(ctx)).toThrow(
      UnauthorizedException,
    );
    const empty = context('Bearer anything');
    expect(() => guard('').canActivate(empty.ctx)).toThrow(
      UnauthorizedException,
    );
  });
});

describe('MetricsController', () => {
  it('renders Prometheus text with its content type behind the guard', async () => {
    const guards = Reflect.getMetadata('__guards__', MetricsController) as
      unknown[] | undefined;
    expect(guards).toContain(MetricsBearerGuard);

    const service = new MetricsService();
    const controller = new MetricsController(service);
    const setHeader = jest.fn();
    const body = await controller.getMetrics({
      setHeader,
    } as unknown as Response);

    expect(setHeader).toHaveBeenCalledWith('content-type', service.contentType);
    expect(typeof body).toBe('string');
  });
});
