import type { ResumeIntelligenceSkill } from '@hiresense/types';
import { describe, expect, it, jest } from '@jest/globals';
import { AiClientError } from '../../../infrastructure/ai/ai-client.error';
import type { SystemOneClient } from '../../../infrastructure/ai/system-one/system-one.client';
import { ResumeSkillVerifier } from './resume-skill-verifier.service';

const DICTIONARY = [
  { id: 'mgmt', name: 'Management', normalizedName: 'management' },
  { id: 'ts', name: 'TypeScript', normalizedName: 'typescript' },
];
const TEXT = `${'x'.repeat(400)} Terminology management and glossary upkeep. Built services in TypeScript. ${'y'.repeat(400)}`;
const SKILLS: ResumeIntelligenceSkill[] = [
  {
    skillId: 'mgmt',
    matchedText: 'management',
    evidenceText: 'Terminology management',
    confidence: 1,
  },
  {
    skillId: 'ts',
    matchedText: 'TypeScript',
    evidenceText: 'Built services in TypeScript.',
    confidence: 1,
  },
];

function verifier(
  noulFor: (state: { skill: string; excerpt: string }) => number,
  enabled = true,
) {
  const ask = jest.fn(async (state: unknown) => ({
    model: 'jev-1.14.0',
    answers: {
      claim: {
        type: 'noul' as const,
        noul: noulFor(state as { skill: string; excerpt: string }),
      },
    },
  }));
  const systemOne = {
    enabled,
    settings: { skillRejectProbability: 0.15 },
    ask,
  } as unknown as SystemOneClient;
  return { ask, verifier: new ResumeSkillVerifier(systemOne) };
}

describe('ResumeSkillVerifier', () => {
  it('drops only the skills whose excerpt confidently does not claim them', async () => {
    const { ask, verifier: subject } = verifier((state) =>
      state.skill === 'Management' ? 0.1 : 0.97,
    );
    const result = await subject.verify(SKILLS, DICTIONARY, TEXT);
    expect(result.skills.map((skill) => skill.skillId)).toEqual(['ts']);
    expect(result.dropped).toBe(1);
    expect(result.unavailable).toBe(false);
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it('keeps a skill at or above the rejection probability', async () => {
    const { verifier: subject } = verifier(() => 0.15);
    const result = await subject.verify(SKILLS, DICTIONARY, TEXT);
    expect(result.skills).toEqual(SKILLS);
    expect(result.dropped).toBe(0);
  });

  it('judges the evidence in its surrounding resume context under the catalog name', async () => {
    const { ask, verifier: subject } = verifier(() => 1);
    await subject.verify(SKILLS, DICTIONARY, TEXT);
    const [state] = ask.mock.calls[0] as [{ skill: string; excerpt: string }];
    expect(state.skill).toBe('Management');
    expect(state.excerpt).toContain('Terminology management');
    expect(state.excerpt.length).toBeGreaterThan(
      'Terminology management'.length,
    );
    expect(state.excerpt.length).toBeLessThan(400);
  });

  it('fails open: an unreachable verifier keeps every skill and says so', async () => {
    const systemOne = {
      enabled: true,
      settings: { skillRejectProbability: 0.15 },
      ask: async () => {
        throw new AiClientError('AI_UNAVAILABLE', 'down', 503);
      },
    } as unknown as SystemOneClient;
    const result = await new ResumeSkillVerifier(systemOne).verify(
      SKILLS,
      DICTIONARY,
      TEXT,
    );
    expect(result).toEqual({ skills: SKILLS, dropped: 0, unavailable: true });
  });

  it('still stops when the owning run was aborted', async () => {
    const systemOne = {
      enabled: true,
      settings: { skillRejectProbability: 0.15 },
      ask: async () => {
        throw new AiClientError('AI_ABORTED', 'aborted');
      },
    } as unknown as SystemOneClient;
    await expect(
      new ResumeSkillVerifier(systemOne).verify(SKILLS, DICTIONARY, TEXT),
    ).rejects.toMatchObject({ code: 'AI_ABORTED' });
  });

  it('is inert when System One is disabled', async () => {
    const { ask, verifier: subject } = verifier(() => 0, false);
    const result = await subject.verify(SKILLS, DICTIONARY, TEXT);
    expect(result.skills).toBe(SKILLS);
    expect(ask).not.toHaveBeenCalled();
  });
});
