import { describe, expect, it } from '@jest/globals';
import {
  activityWindowStart,
  behaviorDecay,
  buildRolePattern,
  normalizePlace,
  normalizeRolePhrases,
  selectReasons,
} from './job-personalization.policy';

const base = {
  matchedSkillCount: 0,
  skills: 0,
  role: false,
  location: false,
  experience: false,
  search: 0,
  saved: 0,
  applied: 0,
};

describe('job personalization policy', () => {
  it('decays by whole UTC days so the same day never jitters', () => {
    const now = new Date('2026-03-10T23:59:59.999Z');
    expect(behaviorDecay(new Date('2026-03-10T00:00:00Z'), now)).toBe(1);
    expect(behaviorDecay(new Date('2026-02-08T12:00:00Z'), now)).toBeCloseTo(
      1 - 30 / 90,
    );
    expect(behaviorDecay(new Date('2025-01-01T00:00:00Z'), now)).toBe(0);
    expect(behaviorDecay(new Date('2026-03-11T00:00:00Z'), now)).toBe(1);
  });

  it('starts the activity window after the later of reset and retention', () => {
    const now = new Date('2026-03-10T00:00:00Z');
    const reset = new Date('2026-03-01T00:00:00Z');
    expect(activityWindowStart(now, reset)).toEqual(reset);
    expect(activityWindowStart(now, new Date('2025-01-01T00:00:00Z'))).toEqual(
      new Date('2025-12-10T00:00:00Z'),
    );
    expect(activityWindowStart(now, null)).toEqual(
      new Date('2025-12-10T00:00:00Z'),
    );
  });

  it('normalizes role phrases and escapes regex input', () => {
    expect(
      normalizeRolePhrases([
        '  Senior   C++ Dev ',
        'QA',
        null,
        'senior c++ dev',
      ]),
    ).toEqual(['senior c++ dev']);
    expect(buildRolePattern('c++ dev')).toBe(
      '(^|[^[:alnum:]_])c\\+\\+ dev($|[^[:alnum:]_])',
    );
    expect(normalizePlace('  Hà   Nội ')).toBe('hà nội');
    expect(normalizePlace('   ')).toBeNull();
  });

  it('returns at most two reasons in fixed priority and none for zero components', () => {
    expect(selectReasons(base)).toEqual([]);
    expect(
      selectReasons({
        ...base,
        matchedSkillCount: 3,
        role: true,
        search: 0.5,
        location: true,
      }),
    ).toEqual([{ code: 'SKILLS', matchedSkillCount: 3 }, { code: 'ROLE' }]);
    expect(
      selectReasons({ ...base, saved: 1, applied: 1, experience: true }),
    ).toEqual([{ code: 'APPLIED_INTEREST' }, { code: 'SAVED_INTEREST' }]);
  });
});
