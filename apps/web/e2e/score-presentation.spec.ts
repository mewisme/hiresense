import { expect, test } from '@playwright/test';
import {
  groupMatchComponents,
  type BusinessMatchGroup,
} from '../src/features/matching/score-presentation';

function makeComponent(
  code: string,
  rawScore: number | null,
  weight: number,
  weightedScore: number | null,
  status: string | null = null,
) {
  return {
    code,
    rawScore,
    weight,
    weightedScore,
    details: null,
    explanation: {
      status,
      formulaVersion: null,
      configuredWeight: weight,
      effectiveWeight: weight,
      semantic: null,
      experience: null,
      education: null,
    },
  };
}

test.describe('groupMatchComponents pure score aggregation', () => {
  test('Case 1 fixture: skills 92 & 86 with experience and education produces exactly 3 business groups without mutating input', () => {
    const input = [
      makeComponent('SKILL_EXACT', 92, 0.45, 41.4),
      makeComponent('SKILL_SEMANTIC', 86, 0.15, 12.9),
      makeComponent('EXPERIENCE', 88, 0.25, 22),
      makeComponent('EDUCATION', 81.33, 0.15, 12.1995),
    ];
    const frozenCopy = JSON.stringify(input);

    const { groups, hasUnmappedComponents } = groupMatchComponents(input);

    expect(hasUnmappedComponents).toBe(false);
    expect(groups).toHaveLength(3);
    expect(groups.map((g) => g.code)).toEqual(['SKILL', 'EXPERIENCE', 'EDUCATION']);

    const [skill, exp, edu] = groups as [
      BusinessMatchGroup,
      BusinessMatchGroup,
      BusinessMatchGroup,
    ];

    expect(skill.score).not.toBeNull();
    expect(skill.score!).toBeCloseTo(90.5, 4);
    expect(skill.weight).toBeCloseTo(0.6, 4);
    expect(skill.weightedScore!).toBeCloseTo(54.3, 4);
    expect(skill.hasUnassessed).toBe(false);
    expect(skill.notApplicable).toBe(false);
    expect(skill.excludedFromTotal).toBe(false);

    expect(exp.score).toBe(88);
    expect(exp.weight).toBe(0.25);
    expect(exp.weightedScore).toBe(22);
    expect(exp.hasUnassessed).toBe(false);

    expect(edu.score).toBe(81.33);
    expect(edu.weight).toBe(0.15);
    expect(edu.weightedScore).toBe(12.1995);
    expect(edu.hasUnassessed).toBe(false);

    expect(JSON.stringify(input)).toBe(frozenCopy);
  });

  test('Legacy single SKILL retains exact rawScore', () => {
    const input = [
      makeComponent('SKILL', 75, 0.5, 37.5),
      makeComponent('EXPERIENCE', 80, 0.3, 24),
      makeComponent('EDUCATION', 90, 0.2, 18),
    ];
    const { groups } = groupMatchComponents(input);
    const skill = groups.find((g) => g.code === 'SKILL');
    expect(skill?.score).toBe(75);
    expect(skill?.weight).toBe(0.5);
    expect(skill?.weightedScore).toBe(37.5);
  });

  test('Semantic member with null rawScore and weight 0 is not treated as 0 and flags hasUnassessed', () => {
    const input = [
      makeComponent('SKILL_EXACT', 85, 0.5, 42.5),
      makeComponent('SKILL_SEMANTIC', null, 0, null),
    ];
    const { groups } = groupMatchComponents(input);
    const skill = groups.find((g) => g.code === 'SKILL');
    expect(skill?.score).toBe(85);
    expect(skill?.weight).toBe(0.5);
    expect(skill?.hasUnassessed).toBe(true);
    expect(skill?.notApplicable).toBe(false);
  });

  test('Raw score 0 is preserved as real zero', () => {
    const input = [
      makeComponent('SKILL_EXACT', 0, 0.4, 0),
      makeComponent('SKILL_SEMANTIC', 0, 0.2, 0),
      makeComponent('EXPERIENCE', 0, 0.4, 0),
    ];
    const { groups } = groupMatchComponents(input);
    const [skill, exp] = groups;
    expect(skill.score).toBe(0);
    expect(exp.score).toBe(0);
  });

  test('Absent group results in null score and 0 weight', () => {
    const input = [
      makeComponent('SKILL_EXACT', 90, 0.7, 63),
      makeComponent('EXPERIENCE', 85, 0.3, 25.5),
    ];
    const { groups } = groupMatchComponents(input);
    const edu = groups.find((g) => g.code === 'EDUCATION');
    expect(edu?.score).toBeNull();
    expect(edu?.weight).toBe(0);
    expect(edu?.weightedScore).toBeNull();
    expect(edu?.hasUnassessed).toBe(false);
    expect(edu?.notApplicable).toBe(false);
  });

  test('All-not-applicable members flag notApplicable true and hasUnassessed false', () => {
    const input = [
      makeComponent('SKILL_EXACT', null, 0, null, 'NOT_APPLICABLE'),
      makeComponent('SKILL_SEMANTIC', null, 0, null, 'NOT_APPLICABLE'),
    ];
    const { groups } = groupMatchComponents(input);
    const skill = groups.find((g) => g.code === 'SKILL');
    expect(skill?.score).toBeNull();
    expect(skill?.notApplicable).toBe(true);
    expect(skill?.hasUnassessed).toBe(false);
  });

  test('Weight 0 without division by zero marks excludedFromTotal true', () => {
    const input = [
      makeComponent('SKILL_EXACT', 80, 0, 0),
      makeComponent('SKILL_SEMANTIC', 70, 0, 0),
    ];
    const { groups } = groupMatchComponents(input);
    const skill = groups.find((g) => g.code === 'SKILL');
    expect(skill?.score).toBeNull();
    expect(skill?.weight).toBe(0);
    expect(skill?.excludedFromTotal).toBe(true);
    expect(Number.isNaN(skill?.score)).toBe(false);
  });

  test('Unknown component code flags hasUnmappedComponents without creating a 4th group', () => {
    const input = [
      makeComponent('SKILL', 90, 0.5, 45),
      makeComponent('EXPERIENCE', 80, 0.5, 40),
      makeComponent('CUSTOM_INNOVATION', 95, 0.1, 9.5),
    ];
    const { groups, hasUnmappedComponents } = groupMatchComponents(input);
    expect(groups).toHaveLength(3);
    expect(groups.map((g) => g.code)).toEqual(['SKILL', 'EXPERIENCE', 'EDUCATION']);
    expect(hasUnmappedComponents).toBe(true);
  });

  test('Arithmetic precision without intermediate rounding', () => {
    const weight1 = 1 / 3;
    const weight2 = 2 / 3;
    const weighted1 = 33.33333333333333;
    const weighted2 = 66.66666666666666;
    const input = [
      makeComponent('SKILL_EXACT', 100, weight1, weighted1),
      makeComponent('SKILL_SEMANTIC', 100, weight2, weighted2),
    ];
    const { groups } = groupMatchComponents(input);
    const skill = groups.find((g) => g.code === 'SKILL');
    const expected = (weighted1 + weighted2) / (weight1 + weight2);
    expect(skill?.score).toBe(expected);
  });
});
