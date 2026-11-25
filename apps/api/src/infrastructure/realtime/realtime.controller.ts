import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Inject,
  Post,
  Req,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type {
  RealtimeConfigResponse,
  RealtimeTicketResponse,
  RealtimeVerificationStatusResponse,
  RealtimeVerificationTicketResponse,
} from '@hiresense/types';
import type { Request } from 'express';
import { RateLimitExpensiveOperation } from '../../common/decorators/rate-limit-expensive-operation.decorator';
import { Auth } from '../../modules/auth/decorators/auth.decorator';
import { SessionAuthenticatorService } from '../../modules/auth/services/session-authenticator.service';
import { VerificationWaitService } from '../../modules/auth/services/verification-wait.service';
import { getAccessTokenFromRequest } from '../../modules/auth/utils/session-cookie.util';
import { VerificationCapabilityDto } from './dto/verification-capability.dto';
import { RealtimeRoutingRepository } from './realtime-routing.repository';
import { RealtimeTicketService } from './realtime-ticket.service';
import { REALTIME_COMMAND_STORE } from './realtime.tokens';
import type { RealtimeCommandStore } from './realtime.types';

function unavailable(): ServiceUnavailableException {
  return new ServiceUnavailableException({
    statusCode: 503,
    error: 'Service Unavailable',
    message: 'Realtime is unavailable',
    code: 'REALTIME_UNAVAILABLE',
  });
}

@Controller('realtime')
export class RealtimeController {
  constructor(
    private readonly config: ConfigService,
    private readonly tickets: RealtimeTicketService,
    private readonly authenticator: SessionAuthenticatorService,
    private readonly verificationWait: VerificationWaitService,
    private readonly routing: RealtimeRoutingRepository,
    @Inject(REALTIME_COMMAND_STORE)
    private readonly store: RealtimeCommandStore,
  ) {}

  private get enabled(): boolean {
    return this.config.get<boolean>('realtime.enabled') ?? false;
  }

  private requireOrigin(request: Request): string {
    const origin = request.headers.origin;
    const allowed = this.config.get<string[]>('cors.allowedOrigins') ?? [];
    if (
      typeof origin !== 'string' ||
      !allowed.some((entry) => entry.toLowerCase() === origin.toLowerCase())
    )
      throw new ForbiddenException('Request origin is not allowed');
    return origin.toLowerCase();
  }

  @Get('config')
  @Header('Cache-Control', 'no-store')
  getConfig(): RealtimeConfigResponse {
    return {
      enabled: this.enabled,
      protocolVersion: 1,
      transports: this.enabled ? ['websocket'] : [],
    };
  }

  @Post('tickets')
  @Auth()
  @RateLimitExpensiveOperation()
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  async createTicket(@Req() request: Request): Promise<RealtimeTicketResponse> {
    if (!this.enabled) throw unavailable();
    const origin = this.requireOrigin(request);
    const token = getAccessTokenFromRequest(request);
    if (!token) throw new UnauthorizedException();
    const access = await this.authenticator.authenticateAccessToken(token);
    const validUntil = new Date(
      Math.min(
        access.accessExpiresAt.getTime(),
        access.sessionExpiresAt.getTime(),
      ),
    );
    try {
      return await this.tickets.issue({
        kind: 'user',
        userPublicId: access.user.publicId,
        sessionPublicId: access.user.sessionPublicId,
        validUntil: validUntil.toISOString(),
        origin,
      });
    } catch {
      throw unavailable();
    }
  }

  private async resolveCapability(
    dto: VerificationCapabilityDto,
  ): Promise<{ userPublicId: string; expiresAt: Date; verified: boolean }> {
    if (!this.enabled) throw unavailable();
    let resolved;
    let status;
    try {
      resolved = await this.verificationWait.resolve(dto.capability);
      if (resolved)
        status = await this.routing.findUserVerification(resolved.userPublicId);
    } catch {
      throw unavailable();
    }
    if (!resolved || !status || !status.active)
      throw new UnauthorizedException();
    return {
      userPublicId: resolved.userPublicId,
      expiresAt: resolved.expiresAt,
      verified: status.verified,
    };
  }

  @Post('verification/status')
  @RateLimitExpensiveOperation()
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  async verificationStatus(
    @Req() request: Request,
    @Body() dto: VerificationCapabilityDto,
  ): Promise<RealtimeVerificationStatusResponse> {
    this.requireOrigin(request);
    const resolved = await this.resolveCapability(dto);
    return { status: resolved.verified ? 'VERIFIED' : 'PENDING' };
  }

  @Post('verification/tickets')
  @RateLimitExpensiveOperation()
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  async verificationTicket(
    @Req() request: Request,
    @Body() dto: VerificationCapabilityDto,
  ): Promise<RealtimeVerificationTicketResponse> {
    const origin = this.requireOrigin(request);
    const resolved = await this.resolveCapability(dto);
    if (resolved.verified) return { state: 'verified' };
    try {
      const issued = await this.tickets.issue({
        kind: 'verification',
        userPublicId: resolved.userPublicId,
        validUntil: resolved.expiresAt.toISOString(),
        origin,
      });
      return { state: 'pending', ...issued };
    } catch {
      throw unavailable();
    }
  }
}
