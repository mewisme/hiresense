import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
} from '@nestjs/common';
import type { Request } from 'express';
import { ParsePublicIdPipe } from '../../common/pipes/parse-public-id.pipe';
import { Auth } from '../auth/decorators/auth.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../auth/types/authenticated-user.type';
import { NotificationAccessPolicy } from './notification-access.policy';
import { NotificationsService } from './notifications.service';
import {
  NotificationsQueryDto,
  NotificationsReadAllDto,
  UpdateNotificationLocaleDto,
  UpdateNotificationPreferencesDto,
} from './dto/notification-api.dto';
import {
  CreatePushSubscriptionDto,
  CurrentPushSubscriptionQueryDto,
} from './dto/push-subscription.dto';

@Controller('notifications')
@Auth('CANDIDATE')
export class NotificationsController {
  constructor(
    private readonly notificationsService: NotificationsService,
    private readonly policy: NotificationAccessPolicy,
  ) {}

  @Get()
  async list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: NotificationsQueryDto,
  ) {
    const actor = await this.policy.actor(user.id);
    return this.notificationsService.list(actor, query);
  }

  @Post('read-all')
  @HttpCode(HttpStatus.OK)
  async readAll(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: NotificationsReadAllDto,
  ) {
    const actor = await this.policy.actor(user.id);
    return this.notificationsService.readAll(actor, dto);
  }

  @Post(':notificationId/read')
  @HttpCode(HttpStatus.OK)
  async read(
    @CurrentUser() user: AuthenticatedUser,
    @Param('notificationId', ParsePublicIdPipe) notificationId: string,
  ) {
    return this.notificationsService.read(user.id, notificationId);
  }

  @Get('preferences')
  async getPreferences(@CurrentUser() user: AuthenticatedUser) {
    const actor = await this.policy.actor(user.id);
    return this.notificationsService.getPreferences(user.id, actor);
  }

  @Put('preferences')
  async updatePreferences(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateNotificationPreferencesDto,
  ) {
    const actor = await this.policy.actor(user.id);
    return this.notificationsService.updatePreferences(user.id, actor, dto);
  }

  @Patch('locale')
  async updateLocale(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateNotificationLocaleDto,
  ) {
    return this.notificationsService.updateLocale(user.id, dto.locale);
  }

  @Get('push-config')
  getPushConfig() {
    return this.notificationsService.getPushConfig();
  }

  @Post('push-subscriptions')
  @HttpCode(HttpStatus.OK)
  async bindPushSubscription(
    @CurrentUser() user: AuthenticatedUser,
    @Req() req: Request,
    @Body() dto: CreatePushSubscriptionDto,
  ) {
    const requestOrigin =
      typeof req.headers['origin'] === 'string'
        ? req.headers['origin']
        : undefined;
    return this.notificationsService.bindPushSubscription(
      user.id,
      user.sessionId,
      requestOrigin,
      dto,
    );
  }

  @Get('push-subscriptions/current')
  async getCurrentPushSubscription(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: CurrentPushSubscriptionQueryDto,
  ) {
    return this.notificationsService.getCurrentPushSubscription(
      user.id,
      user.sessionId,
      query.endpointHash,
    );
  }

  @Delete('push-subscriptions/:id')
  async revokePushSubscription(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParsePublicIdPipe) id: string,
  ) {
    return this.notificationsService.revokePushSubscription(user.id, id);
  }
}
