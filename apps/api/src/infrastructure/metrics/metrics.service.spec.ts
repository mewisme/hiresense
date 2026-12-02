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

  it('exports event loop delay stats once the monitor is enabled', async () => {
    const service = new MetricsService();
    service.onModuleInit();
    try {
      await new Promise((resolve) => setTimeout(resolve, 100));
      const output = await service.render();
      expect(output).toContain(
        'hiresense_event_loop_delay_seconds{stat="p99"}',
      );
      expect(output).toContain(
        'hiresense_event_loop_delay_seconds{stat="max"}',
      );
    } finally {
      service.onModuleDestroy();
    }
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

  it('exports low-cardinality queue and worker metrics', async () => {
    const service = new MetricsService();
    service.observeQueueEnqueue('ai-workloads', 'resume-parse-v1', 'queued');
    service.observeWorkerRetry('ai-workloads', 'resume-parse-v1');
    service.observeWorkerJob('ai-workloads', 'resume-parse-v1', 'retry', 1.25);
    service.setQueueSnapshot('ai-workloads', {
      waiting: 2,
      delayed: 1,
      active: 1,
      completed: 5,
      failed: 3,
      oldestQueuedAt: Date.now() - 2000,
    });

    const output = await service.render();
    expect(output).toContain(
      'hiresense_queue_enqueues_total{queue="ai-workloads",job_type="resume-parse-v1",result="queued"} 1',
    );
    expect(output).toContain(
      'hiresense_worker_job_retries_total{queue="ai-workloads",job_type="resume-parse-v1"} 1',
    );
    expect(output).toContain(
      'hiresense_queue_jobs{queue="ai-workloads",state="failed"} 3',
    );
    expect(output).toContain(
      'hiresense_queue_dead_letter_jobs{queue="ai-workloads"} 3',
    );
    expect(output).not.toContain('runId');
  });

  it('exports low-cardinality heavy database query latency', async () => {
    const service = new MetricsService();
    service.observeDatabaseQuery('embedding_cosine_match', 0.042);
    const output = await service.render();
    expect(output).toContain(
      'hiresense_api_database_query_duration_seconds_bucket',
    );
    expect(output).toContain('operation="embedding_cosine_match"');
    expect(output).not.toContain('applicationId');
  });

  it('exports AI run recovery counters and gave-up gauge', async () => {
    const service = new MetricsService();
    service.observeRunRecovery('RESUME_PARSE', 'failed_requeued', 2);
    service.setGaveUpRuns('RESUME_PARSE', 1);
    const output = await service.render();
    expect(output).toContain(
      'hiresense_ai_run_recoveries_total{run_type="RESUME_PARSE",outcome="failed_requeued"} 2',
    );
    expect(output).toContain(
      'hiresense_ai_runs_gave_up{run_type="RESUME_PARSE"} 1',
    );
  });
});
