import { Module } from '@nestjs/common';
import { RealtimeCoreModule } from '../../infrastructure/realtime/realtime-core.module';
import { AuthModule } from '../auth/auth.module';
import { FilesModule } from '../files/files.module';
import { UsersModule } from '../users/users.module';
import { NotificationsCoreModule } from '../notifications/notifications.module';
import { AccountController } from './account.controller';
import { AccountService } from './account.service';

@Module({
  imports: [
    AuthModule,
    FilesModule,
    UsersModule,
    NotificationsCoreModule,
    RealtimeCoreModule,
  ],
  controllers: [AccountController],
  providers: [AccountService],
})
export class AccountModule {}
