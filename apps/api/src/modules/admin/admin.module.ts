import { Module } from '@nestjs/common';
import { RealtimeCoreModule } from '../../infrastructure/realtime/realtime-core.module';
import { AuditModule } from '../audit/audit.module';
import { AiRunRecoveryRepositoryModule } from '../ai-run-recovery/ai-run-recovery.module';
import { AuthModule } from '../auth/auth.module';
import { CompaniesModule } from '../companies/companies.module';
import { CompanyAccessModule } from '../companies/company-access.module';
import { NotificationsCoreModule } from '../notifications/notifications.module';
import { AdminController } from './admin.controller';
import { AdminRepository } from './admin.repository';
import { AdminService } from './admin.service';

@Module({
  imports: [
    AiRunRecoveryRepositoryModule,
    AuthModule,
    AuditModule,
    CompaniesModule,
    CompanyAccessModule,
    NotificationsCoreModule,
    RealtimeCoreModule,
  ],
  controllers: [AdminController],
  providers: [AdminService, AdminRepository],
})
export class AdminModule {}
