import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { EmailModule } from '../../infrastructure/email/email.module';
import { RealtimeCoreModule } from '../../infrastructure/realtime/realtime-core.module';
import { UsersModule } from '../users/users.module';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { RolesGuard } from './guards/roles.guard';
import { AuthSessionsRepository } from './repositories/auth-sessions.repository';
import { AuthTokensRepository } from './repositories/auth-tokens.repository';
import { EmailVerificationRateLimitService } from './services/email-verification-rate-limit.service';
import { LoginThrottleService } from './services/login-throttle.service';
import { PasswordService } from './services/password.service';
import { SessionAuthenticatorService } from './services/session-authenticator.service';
import { TokenService } from './services/token.service';
import { VerificationWaitService } from './services/verification-wait.service';

@Module({
  imports: [
    JwtModule.register({}),
    EmailModule,
    UsersModule,
    RealtimeCoreModule,
  ],
  controllers: [AuthController],
  providers: [
    AuthService,
    AuthSessionsRepository,
    AuthTokensRepository,
    EmailVerificationRateLimitService,
    LoginThrottleService,
    PasswordService,
    SessionAuthenticatorService,
    TokenService,
    VerificationWaitService,
    JwtAuthGuard,
    RolesGuard,
  ],
  exports: [
    JwtAuthGuard,
    RolesGuard,
    TokenService,
    AuthSessionsRepository,
    SessionAuthenticatorService,
    VerificationWaitService,
  ],
})
export class AuthModule {}
