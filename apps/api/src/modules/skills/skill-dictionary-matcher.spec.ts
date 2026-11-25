import { describe, expect, it } from '@jest/globals';
import {
  extractSkillDictionaryMatches,
  selectDictionaryCandidates,
} from './skill-dictionary-matcher';

const skills = [
  { id: '1', name: 'Node.js', normalizedName: 'node.js' },
  { id: '2', name: 'C++', normalizedName: 'c++' },
  { id: '3', name: 'Java', normalizedName: 'java' },
];
const aliases = [{ skillId: '1', alias: 'nodejs' }];

describe('extractSkillDictionaryMatches', () => {
  it('matches canonical names and aliases with confidence', () => {
    const result = extractSkillDictionaryMatches(
      'Kinh nghiệm Node.js\nDùng nodejs và C++ nhiều năm',
      skills,
      aliases,
    );
    expect(result).toEqual([
      {
        skillId: '1',
        matchedText: 'Node.js',
        evidenceText: 'Kinh nghiệm Node.js',
        confidence: 1,
      },
      {
        skillId: '2',
        matchedText: 'C++',
        evidenceText: 'Dùng nodejs và C++ nhiều năm',
        confidence: 1,
      },
    ]);
  });

  it('respects word boundaries and dotted prefixes', () => {
    expect(
      extractSkillDictionaryMatches('JavaScript, x.java', skills, []),
    ).toEqual([]);
  });

  it('drops negated skills unless allowed, but keeps "not only" overrides', () => {
    expect(
      extractSkillDictionaryMatches('không biết Java', skills, []),
    ).toEqual([]);
    expect(
      extractSkillDictionaryMatches('không biết Java', skills, [], true),
    ).toHaveLength(1);
    expect(
      extractSkillDictionaryMatches('not only Java', skills, []),
    ).toHaveLength(1);
  });
});

describe('dictionary matching around candidate prefiltering', () => {
  it('keeps catalog order and the first catalog alias evidence', () => {
    const catalog = [
      { id: 'a', name: 'Node.js', normalizedName: 'node.js' },
      { id: 'b', name: 'Go', normalizedName: 'go' },
    ];
    const result = extractSkillDictionaryMatches(
      'Dùng node js hằng ngày\nDùng nodejs\nGo và Node.js',
      catalog,
      [
        { skillId: 'a', alias: 'nodejs' },
        { skillId: 'a', alias: 'node js' },
      ],
    );
    expect(result.map((item) => item.skillId)).toEqual(['a', 'b']);
    // Canonical wins over earlier alias lines; evidence is its own line.
    expect(result[0]).toMatchObject({
      matchedText: 'Node.js',
      evidenceText: 'Go và Node.js',
      confidence: 1,
    });
  });

  it('prefers the first alias in catalog order, not text order', () => {
    const result = extractSkillDictionaryMatches(
      'nodejs first\nnode js later',
      [{ id: 'a', name: 'Node.js', normalizedName: 'node.js' }],
      [
        { skillId: 'a', alias: 'node js' },
        { skillId: 'a', alias: 'nodejs' },
      ],
    );
    expect(result).toEqual([
      {
        skillId: 'a',
        matchedText: 'node js',
        evidenceText: 'node js later',
        confidence: 0.95,
      },
    ]);
  });

  it('rejects substring-only candidates and unknown alias targets', () => {
    expect(
      extractSkillDictionaryMatches(
        'JavaScript, x.java, C#',
        [...skills, { id: '4', name: 'C#', normalizedName: 'c#' }],
        [{ skillId: 'missing', alias: 'javascript' }],
      ).map((item) => item.skillId),
    ).toEqual(['4']);
  });

  it('does not join a name split over two lines, but normalizes whitespace', () => {
    const catalog = [
      { id: 'm', name: 'Machine Learning', normalizedName: 'machine learning' },
    ];
    expect(
      extractSkillDictionaryMatches('Machine\nLearning', catalog, []),
    ).toEqual([]);
    expect(
      extractSkillDictionaryMatches('Machine\t\u00a0 Learning', catalog, []),
    ).toHaveLength(1);
    expect(
      extractSkillDictionaryMatches(
        'a\r\n\u0085\u2028ＭＡＣＨＩＮＥ Learning',
        catalog,
        [],
      ),
    ).toHaveLength(1);
  });

  it('handles empty inputs and keeps evidence Unicode untouched', () => {
    expect(extractSkillDictionaryMatches('', skills, aliases)).toEqual([]);
    expect(extractSkillDictionaryMatches('Java', [], aliases)).toEqual([]);
    expect(extractSkillDictionaryMatches('Java', skills, [])).toHaveLength(1);
    const line = `😀 Java e\u0301\ud800`;
    expect(
      extractSkillDictionaryMatches(line, skills, [])[0].evidenceText,
    ).toBe(line);
  });
});

describe('selectDictionaryCandidates', () => {
  it('returns original references in catalog order without dedupe', () => {
    const duplicate = { id: '3', name: 'Java', normalizedName: 'java' };
    const catalog = [skills[0], skills[1], skills[2], duplicate];
    const selected = selectDictionaryCandidates(
      ['nodejs and java'],
      catalog,
      aliases,
    );
    expect(selected).toEqual([skills[0], skills[2], duplicate]);
    expect(selected[0]).toBe(skills[0]);
    expect(selected[2]).toBe(duplicate);
    expect(selectDictionaryCandidates([], catalog, aliases)).toEqual([]);
  });
});
