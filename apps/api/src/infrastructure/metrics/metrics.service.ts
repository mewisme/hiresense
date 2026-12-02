import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Counter, Gauge, Histogram, Registry } from '@prometheus-io/client';
import type { Request } from 'express';
import { monitorEventLoopDelay, type IntervalHistogram } from 'node:perf_hooks';

const HTTP_LABELS = ['method', 'route', 'status_code'] as const;
const EXTERNAL_PROVIDER_FAILURE_LABELS = [
  'provider',
  'operation',
  'reason',
] as const;
const QUEUE_JOB_LABELS = ['queue', 'job_type', 'result'] as const;
const QUEUE_RETRY_LABELS = ['queue', 'job_type'] as const;
const QUEUE_STATE_LABELS = ['queue', 'state'] as const;
const DATABASE_QUERY_LABELS = ['operation'] as const;
const AI_RUN_RECOVERY_LABELS = ['run_type', 'outcome'] as const;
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
export class MetricsService implements OnModuleInit, OnModuleDestroy {
  private readonly registry = new Registry();
  private readonly eventLoopDelay: IntervalHistogram = monitorEventLoopDelay({
    resolution: 20,
  });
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
  private readonly externalProviderFailures = new Counter({
    name: 'hiresense_api_external_provider_failures_total',
    help: 'Final external provider operation failures after retries are exhausted.',
    labelNames: EXTERNAL_PROVIDER_FAILURE_LABELS,
    registers: [this.registry],
  });
  private readonly realtimeConnections = new Gauge({
    name: 'hiresense_realtime_connections',
    help: 'Authenticated realtime WebSocket connections on this API instance.',
    registers: [this.registry],
  });
  private readonly realtimeEvents = new Counter({
    name: 'hiresense_realtime_events_total',
    help: 'Realtime invalidation events by resource and outcome.',
    labelNames: ['resource', 'outcome'] as const,
    registers: [this.registry],
  });
  private readonly realtimeDenied = new Counter({
    name: 'hiresense_realtime_denied_total',
    help: 'Realtime denials and rejected connections by reason.',
    labelNames: ['reason'] as const,
    registers: [this.registry],
  });
  private readonly queueEnqueues = new Counter({
    name: 'hiresense_queue_enqueues_total',
    help: 'Queue enqueue attempts by outcome.',
    labelNames: QUEUE_JOB_LABELS,
    registers: [this.registry],
  });
  private readonly workerJobs = new Counter({
    name: 'hiresense_worker_jobs_total',
    help: 'Worker job terminal outcomes.',
    labelNames: QUEUE_JOB_LABELS,
    registers: [this.registry],
  });
  private readonly workerRetries = new Counter({
    name: 'hiresense_worker_job_retries_total',
    help: 'Worker job attempts scheduled for retry.',
    labelNames: QUEUE_RETRY_LABELS,
    registers: [this.registry],
  });
  private readonly workerDuration = new Histogram({
    name: 'hiresense_worker_job_duration_seconds',
    help: 'Worker job attempt duration in seconds.',
    labelNames: QUEUE_JOB_LABELS,
    buckets: [0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60, 120],
    registers: [this.registry],
  });
  private readonly queueDepth = new Gauge({
    name: 'hiresense_queue_jobs',
    help: 'Current BullMQ job count by state.',
    labelNames: QUEUE_STATE_LABELS,
    registers: [this.registry],
  });
  private readonly oldestQueuedAge = new Gauge({
    name: 'hiresense_queue_oldest_queued_job_age_seconds',
    help: 'Age in seconds of the oldest waiting or delayed job.',
    labelNames: ['queue'],
    registers: [this.registry],
  });
  private readonly deadLetterCount = new Gauge({
    name: 'hiresense_queue_dead_letter_jobs',
    help: 'Current failed jobs retained for inspection/manual retry.',
    labelNames: ['queue'],
    registers: [this.registry],
  });
  private readonly aiRunRecoveries = new Counter({
    name: 'hiresense_ai_run_recoveries_total',
    help: 'Automatic AI run recovery actions by outcome.',
    labelNames: AI_RUN_RECOVERY_LABELS,
    registers: [this.registry],
  });
  private readonly aiRunsGaveUp = new Gauge({
    name: 'hiresense_ai_runs_gave_up',
    help: 'AI runs automatic recovery has given up on.',
    labelNames: ['run_type'],
    registers: [this.registry],
  });
  private readonly retentionDeleted = new Counter({
    name: 'hiresense_retention_deleted_total',
    help: 'Rows (or stored objects) purged by the data retention job.',
    labelNames: ['target'] as const,
    registers: [this.registry],
  });
  private readonly databaseQueryDuration = new Histogram({
    name: 'hiresense_api_database_query_duration_seconds',
    help: 'Latency of explicitly instrumented heavy PostgreSQL query paths.',
    labelNames: DATABASE_QUERY_LABELS,
    buckets: [
      0.001, 0.0025, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5,
    ],
    registers: [this.registry],
  });

  private readonly eventLoopDelayGauge = new Gauge({
    name: 'hiresense_event_loop_delay_seconds',
    help: 'Event loop delay since the previous scrape (mean, p50, p99, max).',
    labelNames: ['stat'] as const,
    registers: [this.registry],
    collect: () => {
      const h = this.eventLoopDelay;
      if (h.count === 0) return;
      const toSeconds = (ns: number) => (Number.isFinite(ns) ? ns / 1e9 : 0);
      this.eventLoopDelayGauge.set({ stat: 'mean' }, toSeconds(h.mean));
      this.eventLoopDelayGauge.set(
        { stat: 'p50' },
        toSeconds(h.percentile(50)),
      );
      this.eventLoopDelayGauge.set(
        { stat: 'p99' },
        toSeconds(h.percentile(99)),
      );
      this.eventLoopDelayGauge.set({ stat: 'max' }, toSeconds(h.max));
      h.reset();
    },
  });

  onModuleInit() {
    this.eventLoopDelay.enable();
  }

  onModuleDestroy() {
    this.eventLoopDelay.disable();
  }

  observeHttpRequest(metric: HttpRequestMetric) {
    const labels = {
      method: metric.method.toUpperCase(),
      route: metric.route,
      status_code: String(metric.statusCode),
    };
    this.httpRequests.inc(labels);
    this.httpRequestDuration.observe(labels, metric.durationSeconds);
  }

  observeExternalProviderFailure(
    provider: string,
    operation: string,
    reason: string,
  ) {
    this.externalProviderFailures.inc({ provider, operation, reason });
  }

  setRealtimeConnections(count: number) {
    this.realtimeConnections.set(count);
  }

  observeRealtimeEvent(resource: string, outcome: string) {
    this.realtimeEvents.inc({ resource, outcome });
  }

  observeRealtimeDenied(reason: string) {
    this.realtimeDenied.inc({ reason });
  }

  observeQueueEnqueue(queue: string, jobType: string, result: string) {
    this.queueEnqueues.inc({ queue, job_type: jobType, result });
  }

  observeWorkerJob(
    queue: string,
    jobType: string,
    result: string,
    durationSeconds: number,
  ) {
    const labels = { queue, job_type: jobType, result };
    this.workerJobs.inc(labels);
    this.workerDuration.observe(labels, durationSeconds);
  }

  observeWorkerRetry(queue: string, jobType: string) {
    this.workerRetries.inc({ queue, job_type: jobType });
  }

  observeRunRecovery(runType: string, outcome: string, count = 1) {
    if (count > 0) {
      this.aiRunRecoveries.inc({ run_type: runType, outcome }, count);
    }
  }

  observeRetentionDeleted(target: string, count: number) {
    if (count > 0) this.retentionDeleted.inc({ target }, count);
  }

  setGaveUpRuns(runType: string, count: number) {
    this.aiRunsGaveUp.set({ run_type: runType }, count);
  }

  observeDatabaseQuery(operation: string, durationSeconds: number) {
    this.databaseQueryDuration.observe({ operation }, durationSeconds);
  }

  setQueueSnapshot(
    queue: string,
    snapshot: {
      waiting: number;
      delayed: number;
      active: number;
      completed: number;
      failed: number;
      oldestQueuedAt: number | null;
    },
  ) {
    for (const state of [
      'waiting',
      'delayed',
      'active',
      'completed',
      'failed',
    ] as const)
      this.queueDepth.set({ queue, state }, snapshot[state]);
    this.oldestQueuedAge.set(
      { queue },
      snapshot.oldestQueuedAt == null
        ? 0
        : Math.max(0, (Date.now() - snapshot.oldestQueuedAt) / 1000),
    );
    this.deadLetterCount.set({ queue }, snapshot.failed);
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
