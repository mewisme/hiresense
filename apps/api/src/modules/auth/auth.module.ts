import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { EmailModule } from '../../infrastructure/email/email.module';
import { UsersModule } from '../users/users.module';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { RolesGuard } from './guards/roles.guard';
import { AuthSessionsRepository } from './repositories/auth-sessions.repository';
import { AuthTokensRepository } from './repositories/auth-tokens.repository';
import { EmailVerificationRateLimitService } from './services/email-verification-rate-limit.service';
import { PasswordService } from './services/password.service';
import { TokenService } from './services/token.service';

@Module({
  imports: [JwtModule.register({}), EmailModule, UsersModule],
  controllers: [AuthController],
  providers: [
    AuthService,
    AuthSessionsRepository,
    AuthTokensRepository,
    EmailVerificationRateLimitService,
    PasswordService,
    TokenService,
    JwtAuthGuard,
    RolesGuard,
  ],
  exports: [JwtAuthGuard, RolesGuard, TokenService, AuthSessionsRepository],
})
export class AuthModule {}
