import { Module } from '@nestjs/common';
import { MetricsModule } from '../metrics/metrics.module';
import { AuthModule } from '../../modules/auth/auth.module';
import { CompanyAccessModule } from '../../modules/companies/company-access.module';
import { RealtimeHub } from './hub/realtime-hub';
import { RealtimeTopicPolicy } from './hub/realtime-topic.policy';
import { RealtimeController } from './realtime.controller';
import { RealtimeCoreModule } from './realtime-core.module';
import { RealtimeTicketService } from './realtime-ticket.service';
import { WsServerService } from './transports/ws-server.service';

/** API-only: hub, ticket endpoints and the WebSocket server. */
@Module({
  imports: [RealtimeCoreModule, AuthModule, CompanyAccessModule, MetricsModule],
  controllers: [RealtimeController],
  providers: [
    RealtimeTicketService,
    RealtimeTopicPolicy,
    RealtimeHub,
    WsServerService,
  ],
  exports: [WsServerService, RealtimeHub],
})
export class RealtimeGatewayModule {}
