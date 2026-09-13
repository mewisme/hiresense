import { UseGuards } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';

export function RateLimitExpensiveOperation() {
  return UseGuards(ThrottlerGuard);
}
