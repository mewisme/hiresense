import { describe, expect, it } from '@jest/globals';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateResumeDto } from './create-resume.dto';
import { UpdateResumeNameDto } from './update-resume-name.dto';

async function rename(body: unknown) {
  const dto = plainToInstance(UpdateResumeNameDto, body);
  return { dto, errors: await validate(dto) };
}

describe('UpdateResumeNameDto', () => {
  it('accepts a trimmed custom name', async () => {
    const { dto, errors } = await rename({ name: '  My CV ' });
    expect(errors).toHaveLength(0);
    expect(dto.name).toBe('My CV');
  });

  it('accepts null as the reset to automatic', async () => {
    const { dto, errors } = await rename({ name: null });
    expect(errors).toHaveLength(0);
    expect(dto.name).toBeNull();
  });

  it.each([
    ['a missing name', {}],
    ['an empty name', { name: '' }],
    ['a whitespace name', { name: '   ' }],
    ['an overlong name', { name: 'x'.repeat(121) }],
    ['a non-string name', { name: 5 }],
  ])('rejects %s', async (_label, body) => {
    expect((await rename(body)).errors.length).toBeGreaterThan(0);
  });
});

describe('CreateResumeDto', () => {
  async function create(body: unknown) {
    const dto = plainToInstance(CreateResumeDto, body);
    return { dto, errors: await validate(dto) };
  }

  it.each([{}, { name: '' }, { name: '   ' }])(
    'treats %j as no custom name',
    async (body) => {
      const { dto, errors } = await create(body);
      expect(errors).toHaveLength(0);
      expect(dto.name).toBeUndefined();
    },
  );

  it('keeps a custom name and rejects an overlong one', async () => {
    expect((await create({ name: ' Custom ' })).dto.name).toBe('Custom');
    expect((await create({ name: 'x'.repeat(121) })).errors.length).toBe(1);
  });
});
