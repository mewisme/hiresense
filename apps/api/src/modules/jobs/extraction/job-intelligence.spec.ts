import type { JobIntelligenceV1Response } from '@hiresense/types';
import { describe, expect, it } from '@jest/globals';
import type {
  SkillAliasEntry,
  SkillDictionaryEntry,
} from '../../skills/skill-dictionary-matcher';
import { extractSkillDictionaryMatches } from '../../skills/skill-dictionary-matcher';
import { extractJobIntelligence } from './job-intelligence';
import type { JobIntelligenceExtractionInput } from './job-intelligence';
import { detectDocumentLanguage } from './language-detector';

const SKILLS: SkillDictionaryEntry[] = [
  { id: 'typescript', name: 'TypeScript', normalizedName: 'typescript' },
  { id: 'nestjs', name: 'NestJS', normalizedName: 'nestjs' },
  { id: 'postgresql', name: 'PostgreSQL', normalizedName: 'postgresql' },
  { id: 'docker', name: 'Docker', normalizedName: 'docker' },
];
const ALIASES: SkillAliasEntry[] = [{ skillId: 'nestjs', alias: 'nest js' }];

function extract(
  input: Partial<JobIntelligenceExtractionInput> & { title: string },
  skills = SKILLS,
  aliases = ALIASES,
) {
  return extractJobIntelligence({ description: '', ...input }, skills, aliases);
}

function priorities(result: JobIntelligenceV1Response) {
  return Object.fromEntries(
    result.skills.map((item) => [item.skillId, item.priority]),
  );
}

describe('extractJobIntelligence', () => {
  it('extracts English required, preferred and unknown requirements', () => {
    const result = extract({
      title: 'Backend Engineer',
      summary: 'Build reliable APIs for our product.',
      description: `Requirements
- Must have TypeScript and PostgreSQL
- Nice to have Docker
- 3+ years of experience
- Bachelor's degree in Computer Science
- Must understand QuantumFoobar orchestration
Responsibilities
- Build and operate backend APIs
- Review production incidents
`,
    });

    expect(priorities(result)).toMatchObject({
      typescript: 'REQUIRED',
      postgresql: 'REQUIRED',
      docker: 'PREFERRED',
    });
    expect(result.experience?.minMonths).toBe(36);
    expect(result.education?.minimumDegree).toBe('BACHELOR');
    expect(result.detectedLanguage).toBe('en');
    expect(result.version).toBe('1');
    expect(
      result.textRequirements.some(
        (item) =>
          item.kind === 'UNMAPPED' && item.text.includes('QuantumFoobar'),
      ),
    ).toBe(true);
    expect(
      result.textRequirements
        .filter((item) => item.kind === 'RESPONSIBILITY')
        .map((item) => item.text),
    ).toEqual([
      'Build and operate backend APIs',
      'Review production incidents',
    ]);
  });

  it('extracts Vietnamese aliases, experience and education', () => {
    const result = extract({
      title: 'Lập trình viên Backend',
      description: `YÊU CẦU
- Bắt buộc: Nest JS
- Ưu tiên Docker
- Tối thiểu 2 năm kinh nghiệm
- Tốt nghiệp Đại học chuyên ngành Công nghệ thông tin
TRÁCH NHIỆM
- Xây dựng API và xử lý sự cố sản xuất
`,
    });

    expect(priorities(result)).toMatchObject({
      nestjs: 'REQUIRED',
      docker: 'PREFERRED',
    });
    expect(result.experience?.minMonths).toBe(24);
    expect(result.education?.minimumDegree).toBe('BACHELOR');
    expect(result.detectedLanguage).toBe('vi');
  });

  it('detects mixed-language postings', () => {
    const result = extract({
      title: 'Backend Engineer',
      description:
        'Requirements\n- Must have TypeScript\n- Ưu tiên Docker\nTrách nhiệm\n- Xây dựng backend services',
    });
    expect(result.detectedLanguage).toBe('mixed');
  });

  it('preserves unmapped evidence and the dedicated requirements source', () => {
    const result = extract({
      title: 'Backend Engineer',
      description: 'Build backend systems.',
      requirements: 'TypeScript\nQuantumFoobar orchestration',
    });

    const skill = result.skills.find((item) => item.skillId === 'typescript');
    expect(skill?.evidence.sourceField).toBe('REQUIREMENTS');
    expect(skill?.priority).toBe('UNSPECIFIED');
    expect(result.textRequirements).toContainEqual(
      expect.objectContaining({
        kind: 'UNMAPPED',
        text: 'QuantumFoobar orchestration',
        evidence: {
          sourceField: 'REQUIREMENTS',
          text: 'QuantumFoobar orchestration',
        },
      }),
    );
  });

  it('serializes the camelCase v1 contract', () => {
    const result = extract({
      title: 'Backend Engineer',
      description: 'Must have TypeScript. 2+ years of experience.',
      requirements: 'TypeScript',
    });
    expect(result.version).toBe('1');
    expect(result.skills[0]).toMatchObject({
      skillId: 'typescript',
      evidence: { sourceField: 'DESCRIPTION' },
    });
    expect(result.experience?.minMonths).toBe(24);
  });

  it('does not flag not-required markers as required', () => {
    const result = extract({
      title: 'Backend Engineer',
      description:
        '- Not required: TypeScript\n- Không bắt buộc: Docker\n- Must have NestJS\n',
    });
    expect(priorities(result)).toMatchObject({
      nestjs: 'REQUIRED',
      typescript: 'UNSPECIFIED',
      docker: 'UNSPECIFIED',
    });
  });

  it.each([
    ['12 month contract; at least 3 years of experience', 36, null],
    ['Our company has operated for 20 years', undefined, undefined],
    ['Required 6-month contract', undefined, undefined],
    ['Required 6 month contract; experience with APIs', undefined, undefined],
    ['Experience: 2–4 years', 24, 48],
    ['Kinh nghiệm từ 2 đến 4 năm', 24, 48],
    ['Minimum 6 months of professional experience', 6, null],
    ['Experience of at least 3 years', 36, null],
    ['Experience: 2 years; contract 12 months', 24, null],
    ['Experience. Required 8 years', undefined, undefined],
    ['123 years of experience', undefined, undefined],
  ])(
    'requires direct experience context for durations: %s',
    (line, minimum, maximum) => {
      const result = extract({ title: 'Engineer', requirements: line }, [], []);
      if (minimum === undefined) {
        expect(result.experience).toBeNull();
        expect(result.textRequirements).toContainEqual(
          expect.objectContaining({ kind: 'UNMAPPED', text: line }),
        );
        return;
      }
      expect(result.experience).toMatchObject({
        minMonths: minimum,
        maxMonths: maximum,
        confidence: 0.95,
        evidence: { sourceField: 'REQUIREMENTS', text: line },
      });
    },
  );

  it('prefers required over preferred duration', () => {
    const result = extract(
      {
        title: 'Engineer',
        requirements:
          'Required 2 years of experience\nPreferred 5 years of experience',
      },
      [],
      [],
    );
    expect(result.experience?.minMonths).toBe(24);
    expect(result.experience?.priority).toBe('REQUIRED');
  });

  it.each([
    ['Associate Product Manager', 'Own the roadmap.'],
    ['Engineer', 'Scrum Master required for the team.'],
    ['Engineer', 'Associate engineers will pair with seniors.'],
  ])('does not treat role words as degrees: %s / %s', (title, description) => {
    expect(extract({ title, description }, [], []).education).toBeNull();
  });

  it.each([
    ["Master's degree in Computer Science required", 'MASTER'],
    ['Master of Science preferred', 'MASTER'],
    ['Associate degree required', 'ASSOCIATE'],
    ['Associate of Science', 'ASSOCIATE'],
    ['MBA preferred', 'MASTER'],
    ['PhD in physics', 'DOCTORATE'],
    ['Thạc sĩ chuyên ngành CNTT', 'MASTER'],
    ['Tốt nghiệp Cao đẳng', 'ASSOCIATE'],
    ["Bachelor's degree required", 'BACHELOR'],
  ])('recognises degree syntax: %s', (line, degree) => {
    const result = extract({ title: 'Engineer', description: line }, [], []);
    expect(result.education?.minimumDegree).toBe(degree);
  });

  it('respects word boundaries for priority markers', () => {
    const result = extract({
      title: 'Engineer',
      description:
        '- Docker with surplus capacity\n- NestJS is a plus\n- Must know TypeScript\n',
    });
    expect(priorities(result)).toMatchObject({
      docker: 'UNSPECIFIED',
      nestjs: 'PREFERRED',
      typescript: 'REQUIRED',
    });
  });

  it('keeps the strongest priority per skill across sources', () => {
    const result = extract({
      title: 'Engineer',
      summary: 'TypeScript',
      description: 'Docker is a plus',
      requirements: 'Must have TypeScript\nDocker required',
    });
    expect(priorities(result)).toMatchObject({
      typescript: 'REQUIRED',
      docker: 'REQUIRED',
    });
    expect(result.skills.map((item) => item.skillId)).toEqual([
      'typescript',
      'docker',
    ]);
  });

  it('uses source-field order for evidence and keeps the first equal candidate', () => {
    const result = extract({
      title: 'Engineer',
      description: 'Experience: 2 years',
      requirements: 'Experience: 2 years',
    });
    expect(result.experience?.evidence.sourceField).toBe('DESCRIPTION');
  });

  it('reports missing requirements and undetermined language', () => {
    const result = extract({ title: 'Engineer', description: 'Hello' }, [], []);
    expect(result.warnings).toEqual([
      'LANGUAGE_UNDETERMINED',
      'REQUIREMENTS_NOT_FOUND',
    ]);
    expect(result.skills).toEqual([]);
  });

  it('classifies DOMAIN text requirements and dedupes repeated lines', () => {
    const result = extract({
      title: 'Engineer',
      requirements: 'Fintech domain knowledge\nFintech domain knowledge',
    });
    expect(result.textRequirements).toHaveLength(1);
    expect(result.textRequirements[0]).toMatchObject({
      kind: 'DOMAIN',
      priority: 'UNSPECIFIED',
      confidence: 0.75,
    });
  });

  it('matches the shared dictionary matcher for a posting', () => {
    const description =
      'TypeScript, Nest JS and Docker\nNo experience with PostgreSQL\nnestjs';
    const shared = extractSkillDictionaryMatches(
      description,
      SKILLS,
      ALIASES,
      true,
    )
      .map((item) => [item.skillId, item.matchedText, item.confidence])
      .sort();
    const result = extract({ title: 'Engineer', description });
    expect(
      result.skills
        .map((item) => [item.skillId, item.matchedText, item.confidence])
        .sort(),
    ).toEqual(shared);
  });

  it('finds skills in every posting field and keeps unmapped requirements', () => {
    const result = extract({
      title: 'TypeScript Engineer',
      summary: 'Ship with Docker',
      description: '• Nice to have: nest js',
      requirements: '- Must have PostgreSQL\n- Strong communication',
      responsibilities: 'Mentor juniors',
    });
    expect(
      result.skills.map((item) => [item.skillId, item.evidence.sourceField]),
    ).toEqual([
      ['typescript', 'TITLE'],
      ['docker', 'SUMMARY'],
      ['nestjs', 'DESCRIPTION'],
      ['postgresql', 'REQUIREMENTS'],
    ]);
    expect(
      result.textRequirements.map((item) => [item.kind, item.text]),
    ).toEqual([
      ['UNMAPPED', 'Strong communication'],
      ['RESPONSIBILITY', 'Mentor juniors'],
    ]);
  });

  it('does not treat a substring hit as a skill', () => {
    const result = extract({
      title: 'Engineer',
      description: 'Experience with Dockerfiles',
    });
    expect(result.skills).toEqual([]);
  });
  it('reports soft skills apart from requirements, even under a required heading', () => {
    const result = extract(
      {
        title: 'Backend Engineer',
        description: `Requirements
- Must have TypeScript
- Required: strong teamwork and a sense of responsibility
`,
      },
      [
        ...SKILLS,
        {
          id: 'teamwork',
          name: 'Làm việc nhóm',
          normalizedName: 'lam viec nhom',
          isSoft: true,
        },
        {
          id: 'teamwork-en',
          name: 'Teamwork',
          normalizedName: 'teamwork',
          isSoft: true,
        },
      ],
    );

    expect(result.skills.map((item) => item.skillId)).toEqual(['typescript']);
    expect(result.softSkills.map((item) => item.skillId)).toEqual([
      'teamwork-en',
    ]);
    expect(result.softSkills[0]).not.toHaveProperty('priority');
  });
});

describe('detectDocumentLanguage', () => {
  it('returns null for short text', () => {
    expect(detectDocumentLanguage('Backend dev')).toBeNull();
  });

  it('matches Vietnamese markers without diacritics', () => {
    expect(
      detectDocumentLanguage(
        'Yeu cau kinh nghiem lap trinh, uu tien phat trien phan mem va quan ly du an',
      ),
    ).toBe('vi');
  });
});
