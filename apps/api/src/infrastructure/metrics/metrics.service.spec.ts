import { describe, expect, it } from '@jest/globals';
import type { Request } from 'express';
import { MetricsService, resolveHttpMetricRoute } from './metrics.service';

describe('MetricsService', () => {
  it('exports request count and latency without request identifiers', async () => {
    const service = new MetricsService();
    service.observeHttpRequest({
      method: 'get',
      route: '/api/jobs/:jobId',
      statusCode: 500,
      durationSeconds: 0.125,
    });

    const output = await service.render();
    expect(output).toContain(
      'hiresense_api_http_requests_total{method="GET",route="/api/jobs/:jobId",status_code="500"} 1',
    );
    expect(output).toContain(
      'hiresense_api_http_request_duration_seconds_bucket',
    );
    expect(output).toContain('route="/api/jobs/:jobId"');
    expect(output).not.toContain('job-123');
  });

  it('uses only matched route templates and never raw request paths', () => {
    expect(
      resolveHttpMetricRoute({
        route: { path: '/api/jobs/:jobId' },
      } as unknown as Request),
    ).toBe('/api/jobs/:jobId');
    expect(
      resolveHttpMetricRoute({ path: '/api/jobs/private-id' } as Request),
    ).toBe('__unmatched__');
  });
});
