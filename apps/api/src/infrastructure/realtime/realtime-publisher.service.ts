import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import { REALTIME_BUS } from './realtime.tokens';
import type {
  RealtimeBus,
  RealtimePublication,
  RealtimePublisher,
} from './realtime.types';

/** Best-effort publisher: never throws into a mutation or worker path. */
@Injectable()
export class RealtimePublisherService implements RealtimePublisher {
  private readonly logger = new Logger(RealtimePublisherService.name);

  constructor(
    @Inject(REALTIME_BUS) private readonly bus: RealtimeBus,
    private readonly config: ConfigService,
  ) {}

  async publish(input: RealtimePublication): Promise<void> {
    if (!(this.config.get<boolean>('realtime.enabled') ?? false)) return;
    try {
      await this.bus.publish({
        ...input,
        id: randomUUID(),
        occurredAt: new Date().toISOString(),
      });
    } catch (error) {
      this.logger.warn({
        event: 'realtime_publish_failed',
        resource: input.resource,
        reason: error instanceof Error ? error.name : 'unknown',
      });
    }
  }
}
