import { Module } from '@nestjs/common';
import { DomainRealtimePublisher } from './domain-realtime.publisher';
import { RealtimePublisherService } from './realtime-publisher.service';
import { RealtimeRoutingRepository } from './realtime-routing.repository';
import { RealtimeValkeyClient } from './realtime-valkey.client';
import {
  REALTIME_BUS,
  REALTIME_COMMAND_STORE,
  REALTIME_PUBLISHER,
} from './realtime.tokens';
import { ValkeyRealtimeBus } from './valkey-realtime.bus';
import { ValkeyRealtimeCommandStore } from './valkey-realtime.command-store';

@Module({
  providers: [
    RealtimeValkeyClient,
    ValkeyRealtimeBus,
    ValkeyRealtimeCommandStore,
    RealtimeRoutingRepository,
    RealtimePublisherService,
    DomainRealtimePublisher,
    { provide: REALTIME_BUS, useExisting: ValkeyRealtimeBus },
    {
      provide: REALTIME_COMMAND_STORE,
      useExisting: ValkeyRealtimeCommandStore,
    },
    { provide: REALTIME_PUBLISHER, useExisting: RealtimePublisherService },
  ],
  exports: [
    DomainRealtimePublisher,
    REALTIME_BUS,
    REALTIME_COMMAND_STORE,
    REALTIME_PUBLISHER,
    RealtimeRoutingRepository,
  ],
})
export class RealtimeCoreModule {}
