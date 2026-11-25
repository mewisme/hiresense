import { describe, expect, it, jest } from '@jest/globals';
import type { SkillsRepository } from './repositories/skills.repository';
import { SkillDictionaryService } from './skill-dictionary.service';

const skills = [
  {
    id: 2n,
    publicId: 'SkillAi00002',
    name: 'Artificial Intelligence',
    normalizedName: 'artificial intelligence',
  },
  {
    id: 3n,
    publicId: 'SkillJs00001',
    name: 'JavaScript',
    normalizedName: 'javascript',
  },
];

function createService({
  aliasRows = [] as { alias: string; skill: { publicId: string } }[],
  variantRows = [] as {
    name: string;
    canonical: { publicId: string } | null;
  }[],
} = {}) {
  const repository = {
    findActiveDictionary: jest.fn(async () => skills),
    findActiveAliases: jest.fn(async () => aliasRows),
    findVariantNames: jest.fn(async () => variantRows),
  } as unknown as SkillsRepository;

  return new SkillDictionaryService(repository);
}

describe('SkillDictionaryService', () => {
  it('exposes canonical skills only, indexed by public id', async () => {
    const dictionary = await createService().prepare();

    expect(dictionary.skills).toEqual(
      skills.map((skill) => ({
        id: skill.publicId,
        name: skill.name,
        normalizedName: skill.normalizedName,
      })),
    );
    expect(dictionary.canonicalById.get('SkillAi00002')).toEqual(skills[0]);
    expect(dictionary.aliases).toEqual([]);
  });

  it('treats stored aliases and retired variant rows as aliases of their canonical skill', async () => {
    const dictionary = await createService({
      aliasRows: [
        { alias: 'trí tuệ nhân tạo', skill: { publicId: 'SkillAi00002' } },
        { alias: 'js', skill: { publicId: 'SkillJs00001' } },
      ],
      variantRows: [{ name: 'AI', canonical: { publicId: 'SkillAi00002' } }],
    }).prepare();

    expect(dictionary.aliases).toEqual([
      { skillId: 'SkillAi00002', alias: 'AI' },
      { skillId: 'SkillAi00002', alias: 'trí tuệ nhân tạo' },
      { skillId: 'SkillJs00001', alias: 'js' },
    ]);
  });

  it('yields the same aliases regardless of repository ordering (stable dictionary hash)', async () => {
    const rows = [
      { alias: 'b', skill: { publicId: 'SkillJs00001' } },
      { alias: 'a', skill: { publicId: 'SkillJs00001' } },
    ];
    const forward = await createService({ aliasRows: rows }).prepare();
    const reversed = await createService({
      aliasRows: [...rows].reverse(),
    }).prepare();

    expect(forward.aliases).toEqual(reversed.aliases);
  });
});
