import { describe, expect, it } from '@jest/globals';
import { ValidationPipe } from '@nestjs/common';
import type { ArgumentMetadata } from '@nestjs/common';

import { RegisterDto } from './register.dto';
import { VerifyEmailDto } from './verify-email.dto';

const pipe = new ValidationPipe({
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
});

const meta = (metatype: ArgumentMetadata['metatype']): ArgumentMetadata => ({
  type: 'body',
  metatype,
  data: '',
});

describe('RegisterDto', () => {
  const metadata = meta(RegisterDto);

  it('should normalize email', async () => {
    const result = await pipe.transform(
      { email: '  User@Example.COM ' },
      metadata,
    );

    expect(result.email).toBe('user@example.com');
  });

  it('should reject caller-selected roles', async () => {
    await expect(
      pipe.transform(
        { email: 'admin@example.com', role: 'RECRUITER' },
        metadata,
      ),
    ).rejects.toThrow();
  });

  it('should never accept a password before the email is verified', async () => {
    await expect(
      pipe.transform(
        { email: 'candidate@example.com', password: 'StrongPassword123!' },
        metadata,
      ),
    ).rejects.toThrow();
  });
});

describe('VerifyEmailDto', () => {
  const metadata = meta(VerifyEmailDto);
  const token = 't'.repeat(43);

  it('keeps the password byte-for-byte, including surrounding spaces', async () => {
    const password = '  spaced password 123  ';
    const result = await pipe.transform({ token, password }, metadata);
    expect(result.password).toBe(password);
  });

  it('requires a 12 to 128 character password', async () => {
    await expect(pipe.transform({ token }, metadata)).rejects.toThrow();
    await expect(
      pipe.transform({ token, password: 'a'.repeat(11) }, metadata),
    ).rejects.toThrow();
    await expect(
      pipe.transform({ token, password: 'a'.repeat(129) }, metadata),
    ).rejects.toThrow();
    await expect(
      pipe.transform({ token, password: 'a'.repeat(12) }, metadata),
    ).resolves.toBeDefined();
    await expect(
      pipe.transform({ token, password: 'a'.repeat(128) }, metadata),
    ).resolves.toBeDefined();
  });

  it('rejects extra properties', async () => {
    await expect(
      pipe.transform(
        { token, password: 'a'.repeat(12), isAdmin: true },
        metadata,
      ),
    ).rejects.toThrow();
  });
});
