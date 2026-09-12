import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

interface InFlightAiRun {
  status: string;
  createdAt: Date;
  startedAt: Date | null;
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

  isStale(run: InFlightAiRun, now = new Date()): boolean {
    if (!['PENDING', 'PROCESSING'].includes(run.status)) return false;
    const anchor = run.startedAt ?? run.createdAt;
    return now.getTime() - anchor.getTime() >= this.staleRunAfterMs;
  }

  staleFailure() {
    return {
      code: 'AI_RUN_STALE',
      message: `AI run exceeded the ${this.staleRunAfterMs}ms in-flight recovery threshold`,
    };
  }
}
