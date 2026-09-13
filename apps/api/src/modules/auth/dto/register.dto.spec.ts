import { describe, expect, it } from '@jest/globals';
import { ValidationPipe } from '@nestjs/common';
import type { ArgumentMetadata } from '@nestjs/common';

import { RegisterDto } from './register.dto';

describe('RegisterDto', () => {
  const pipe = new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
  });

  const metadata: ArgumentMetadata = {
    type: 'body',
    metatype: RegisterDto,
    data: '',
  };

  it('should normalize email', async () => {
    const result = await pipe.transform(
      {
        email: '  User@Example.COM ',
        password: 'StrongPassword123!',
      },
      metadata,
    );

    expect(result.email).toBe('user@example.com');
  });

  it('should reject caller-selected roles', async () => {
    await expect(
      pipe.transform(
        {
          email: 'admin@example.com',
          password: 'StrongPassword123!',
          role: 'RECRUITER',
        },
        metadata,
      ),
    ).rejects.toThrow();
  });

  it('should reject short password', async () => {
    await expect(
      pipe.transform(
        {
          email: 'candidate@example.com',
          password: 'short',
        },
        metadata,
      ),
    ).rejects.toThrow();
  });

  it('should reject extra properties', async () => {
    await expect(
      pipe.transform(
        {
          email: 'candidate@example.com',
          password: 'StrongPassword123!',
          isAdmin: true,
        },
        metadata,
      ),
    ).rejects.toThrow();
  });
});
