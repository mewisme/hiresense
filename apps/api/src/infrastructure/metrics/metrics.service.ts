import { Injectable } from '@nestjs/common';
import { Counter, Histogram, Registry } from '@prometheus-io/client';
import type { Request } from 'express';

const HTTP_LABELS = ['method', 'route', 'status_code'] as const;
const HTTP_DURATION_BUCKETS_SECONDS = [
  0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10,
];

export interface HttpRequestMetric {
  method: string;
  route: string;
  statusCode: number;
  durationSeconds: number;
}

@Injectable()
export class MetricsService {
  private readonly registry = new Registry();
  private readonly httpRequests = new Counter({
    name: 'hiresense_api_http_requests_total',
    help: 'Total completed API HTTP requests.',
    labelNames: HTTP_LABELS,
    registers: [this.registry],
  });
  private readonly httpRequestDuration = new Histogram({
    name: 'hiresense_api_http_request_duration_seconds',
    help: 'API HTTP request latency in seconds.',
    labelNames: HTTP_LABELS,
    buckets: HTTP_DURATION_BUCKETS_SECONDS,
    registers: [this.registry],
  });

  observeHttpRequest(metric: HttpRequestMetric) {
    const labels = {
      method: metric.method.toUpperCase(),
      route: metric.route,
      status_code: String(metric.statusCode),
    };
    this.httpRequests.inc(labels);
    this.httpRequestDuration.observe(labels, metric.durationSeconds);
  }

  render() {
    return this.registry.metrics();
  }

  get contentType() {
    return this.registry.contentType;
  }
}

export function resolveHttpMetricRoute(request: Request): string {
  const routePath = (request as Request & { route?: { path?: unknown } }).route
    ?.path;
  return typeof routePath === 'string' && routePath.length > 0
    ? routePath
    : '__unmatched__';
}
