import { describe, expect, it, jest } from '@jest/globals';
import { ConflictException, NotFoundException } from '@nestjs/common';
import type { SkillCategoriesRepository } from './repositories/skill-categories.repository';
import type { SkillsRepository } from './repositories/skills.repository';
import { SkillsService } from './skills.service';

describe('SkillsService', () => {
  function createService(input?: {
    category?: Record<string, unknown> | null;
    skill?: Record<string, unknown> | null;
    alias?: { id: bigint } | null;
  }) {
    const category = input?.category ?? null;
    const skill = input?.skill ?? null;
    const alias = input?.alias ?? null;

    const skillCategoriesRepository = {
      findAll: jest.fn(async () => []),
      findByPublicId: jest.fn(async () => category),
    } as unknown as SkillCategoriesRepository;

    const skillsRepository = {
      findByPublicId: jest.fn(async () => skill),
      findByNormalizedName: jest.fn(async () => skill),
      findAliasByNormalized: jest.fn(async () => alias),
      findAllActive: jest.fn(async () => []),
      findActiveByCategoryPublicId: jest.fn(async () => []),
      create: jest.fn(async (data) => ({
        id: 'skill-id',
        ...(data as Record<string, unknown>),
        category: category ?? null,
      })),
    } as unknown as SkillsRepository;

    return {
      service: new SkillsService(skillCategoriesRepository, skillsRepository),
      skillCategoriesRepository,
      skillsRepository,
    };
  }

  it('should create a canonical skill', async () => {
    const { service, skillsRepository } = createService({
      category: {
        id: 10n,
        publicId: 'Category0001',
        code: 'DATABASE',
      },
    });

    await service.createCanonicalSkill({
      name: '  PostgreSQL  ',
      categoryId: 'Category0001',
      description: 'Relational database',
    });

    expect(skillsRepository.create).toHaveBeenCalledWith({
      name: 'PostgreSQL',
      normalizedName: 'postgresql',
      categoryId: 10n,
      description: 'Relational database',
      isActive: true,
    });
  });

  it('should reject an unknown category', async () => {
    const { service } = createService({ category: null });

    await expect(
      service.createCanonicalSkill({
        name: 'PostgreSQL',
        categoryId: 'missing-category-id',
      }),
    ).rejects.toThrow(NotFoundException);
  });

  it('should refuse a skill name that is already an alias of another skill', async () => {
    const { service, skillsRepository } = createService({ alias: { id: 1n } });

    await expect(
      service.createCanonicalSkill({ name: ' AI ' }),
    ).rejects.toThrow(ConflictException);
    expect(skillsRepository.create).not.toHaveBeenCalled();
  });
});
