import { describe, expect, it } from '@jest/globals';
import { selectPromptSkills } from './skill-prompt-shortlist';

const skill = (id: string, name: string) => ({
  id,
  name,
  normalizedName: name.toLowerCase(),
});

const catalog = [
  skill('ai', 'Artificial Intelligence'),
  skill('py', 'Python'),
  skill('sql', 'Microsoft SQL Server'),
  skill('teamwork', 'làm việc nhóm'),
  skill('english', 'tiếng anh'),
  skill('java', 'Java'),
  skill('cpp', 'C++'),
  skill('node', 'Node.js'),
  skill('cobol', 'COBOL'),
];

const aliases = [
  { skillId: 'ai', alias: 'trí tuệ nhân tạo' },
  { skillId: 'teamwork', alias: 'teamwork' },
];

const ids = (text: string, limit?: number) =>
  selectPromptSkills(text, catalog, aliases, limit).map((item) => item.id);

describe('selectPromptSkills', () => {
  it('keeps only skills whose name or alias is visible in the text', () => {
    expect(ids('Developer. Python and C++, plus Node.js.').sort()).toEqual([
      'cpp',
      'node',
      'py',
    ]);
  });

  it('matches through an alias translation to the canonical skill', () => {
    expect(ids('Đam mê TRÍ TUỆ NHÂN TẠO và teamwork')).toEqual(
      expect.arrayContaining(['ai', 'teamwork']),
    );
  });

  it('ignores diacritics and case so unaccented CVs still match', () => {
    expect(ids('lam viec nhom, TIENG ANH tot')).toEqual(
      expect.arrayContaining(['teamwork', 'english']),
    );
  });

  it('does not treat a word fragment as a skill (Java is not JavaScript)', () => {
    expect(ids('Wrote JavaScript daily')).not.toContain('java');
  });

  it('includes a multi-token skill whose words are split apart in the text', () => {
    expect(ids('SQL experience on Server 2019 from Microsoft')).toContain(
      'sql',
    );
  });

  it('ranks contiguous phrases before scattered token matches and honours the limit', () => {
    const result = ids('Microsoft ... Server ... SQL and Python', 1);
    expect(result).toEqual(['py']);
  });

  it('returns nothing for text without catalog skills', () => {
    expect(ids('Chef with ten years in kitchens')).toEqual([]);
  });
});
