import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

interface InFlightAiRun {
  status: string;
  createdAt: Date;
  startedAt: Date | null;
  heartbeatAt?: Date | null;
}

@Injectable()
export class AiRunPolicyService {
  private readonly staleRunAfterMs: number;

  constructor(configService: ConfigService) {
    this.staleRunAfterMs =
      configService.getOrThrow<number>('ai.staleRunAfterMs');
    if (!Number.isFinite(this.staleRunAfterMs) || this.staleRunAfterMs <= 0)
      throw new Error('ai.staleRunAfterMs must be a positive finite number');
  }

  /** Liveness anchor: COALESCE(heartbeat_at, started_at, created_at). */
  isStale(run: InFlightAiRun, now = new Date()): boolean {
    if (!['PENDING', 'PROCESSING'].includes(run.status)) return false;
    const anchor = run.heartbeatAt ?? run.startedAt ?? run.createdAt;
    return now.getTime() - anchor.getTime() >= this.staleRunAfterMs;
  }

  /** Same threshold as `isStale`, as a cutoff for mutation predicates. */
  staleCutoff(now = new Date()): Date {
    return new Date(now.getTime() - this.staleRunAfterMs);
  }

  /** Heartbeat cadence: a third of the stale window, within 1s..30s. */
  heartbeatIntervalMs(): number {
    return Math.max(
      1_000,
      Math.min(30_000, Math.floor(this.staleRunAfterMs / 3)),
    );
  }

  staleFailure() {
    return {
      code: 'AI_RUN_STALE',
      message: `AI run exceeded the ${this.staleRunAfterMs}ms in-flight recovery threshold`,
    };
  }
}
