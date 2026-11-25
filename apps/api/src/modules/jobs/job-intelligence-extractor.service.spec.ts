import { describe, expect, it } from '@jest/globals';
import { JobIntelligenceExtractorService } from './job-intelligence-extractor.service';

const skills = [
  { id: 'typescript', name: 'TypeScript', normalizedName: 'typescript' },
];

describe('JobIntelligenceExtractorService', () => {
  const service = new JobIntelligenceExtractorService();

  it('returns the camelCase v1 contract without calling any model', () => {
    const result = service.extract({
      title: 'Backend Engineer',
      description: 'Must have TypeScript. 2+ years of experience.',
      requirements: 'TypeScript',
      skills,
      aliases: [],
    });

    expect(result.version).toBe('1');
    expect(result.skills).toEqual([
      expect.objectContaining({
        skillId: 'typescript',
        evidence: { sourceField: 'DESCRIPTION', text: expect.any(String) },
      }),
    ]);
    expect(result.experience).toMatchObject({ minMonths: 24, maxMonths: null });
  });

  it('is deterministic for identical input', () => {
    const input = {
      title: 'Backend Engineer',
      description: 'Must have TypeScript\nBachelor degree',
      skills,
      aliases: [],
    };
    expect(service.extract(input)).toEqual(service.extract(input));
  });

  it.each([
    ['empty title', { title: '' }],
    ['empty description', { description: '' }],
    ['oversized title', { title: 'x'.repeat(201) }],
    ['oversized requirements', { requirements: 'x'.repeat(50_001) }],
    [
      'blank skill id',
      { skills: [{ id: '', name: 'A', normalizedName: 'a' }] },
    ],
  ])('rejects invalid input: %s', (_name, override) => {
    expect(() =>
      service.extract({
        title: 'Engineer',
        description: 'Text',
        skills,
        aliases: [],
        ...override,
      }),
    ).toThrow(
      expect.objectContaining({ code: 'JOB_INTELLIGENCE_INPUT_INVALID' }),
    );
  });

  it('counts max length in code points, not UTF-16 units', () => {
    expect(() =>
      service.extract({
        title: '😀'.repeat(200),
        description: 'Text',
        skills,
        aliases: [],
      }),
    ).not.toThrow();
  });
});
