import { describe, expect, it } from '@jest/globals';
import { ValidationPipe } from '@nestjs/common';
import type { ArgumentMetadata } from '@nestjs/common';
import { RequestRecruiterAccessDto } from './request-recruiter-access.dto';

describe('RequestRecruiterAccessDto', () => {
  const pipe = new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
  });
  const metadata: ArgumentMetadata = {
    type: 'body',
    metatype: RequestRecruiterAccessDto,
    data: '',
  };
  const valid = {
    name: 'Acme Vietnam',
    description: 'Enterprise software company',
    websiteUrl: 'https://example.com',
    headquartersAddress: 'Ho Chi Minh City, Vietnam',
    companySizeMin: 50,
    companySizeMax: 100,
    industries: ['Software'],
  };

  it('accepts a complete company profile', async () => {
    const result = await pipe.transform(valid, metadata);
    expect(result).toMatchObject(valid);
  });

  it('rejects incomplete company information', async () => {
    const incomplete = { ...valid } as Partial<typeof valid>;
    delete incomplete.websiteUrl;
    await expect(pipe.transform(incomplete, metadata)).rejects.toThrow();
  });

  it('requires at least one industry', async () => {
    await expect(
      pipe.transform({ ...valid, industries: [] }, metadata),
    ).rejects.toThrow();
  });

  it('rejects an invalid company size range', async () => {
    await expect(
      pipe.transform(
        { ...valid, companySizeMin: 200, companySizeMax: 100 },
        metadata,
      ),
    ).rejects.toThrow();
  });
});
