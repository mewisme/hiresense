import type { ResumeProfile } from '@hiresense/types';
import { BadRequestException } from '@nestjs/common';
import { describe, expect, it } from '@jest/globals';
import {
  applyCorrection,
  recruiterNotices,
  sanitizeResumeProfileCorrection,
  toRecruiterProfileView,
} from './resume-profile-merge.util';

const span = { text: 'x', start: 0, end: 1, page: 1 };

function profile(): ResumeProfile {
  return {
    schemaVersion: 'profile-1',
    detectedLanguage: 'en',
    personal: {
      fullName: { value: 'Nguyen Van A', evidence: span },
      headline: null,
      emails: [{ value: 'a@example.com', evidence: span }],
      phones: [],
      address: null,
      links: [],
    },
    sensitive: {
      dateOfBirth: { value: '01/01/1990', evidence: span },
      gender: null,
      maritalStatus: null,
      nationality: null,
    },
    summary: null,
    experiences: [],
    educations: [],
    projects: [],
    certifications: [],
    languages: [],
    skills: { listed: [], recognized: [] },
    additional: [
      { code: 'awards', heading: null, items: [] },
      {
        code: 'references',
        heading: null,
        items: [{ text: 'Ref', rawDateRange: null, evidence: span }],
      },
    ],
    sections: [],
    source: { text: 'secret source', pages: [], unmapped: [] },
    derived: {
      referenceDate: '2026-08-01',
      totalExperienceMonthsSummed: 0,
      totalExperienceMonthsUnique: 0,
      hasOverlappingExperiences: false,
      careerGaps: [],
      highestDegreeLevel: null,
      earliestExperienceStart: null,
      latestExperienceEnd: null,
    },
    quality: {
      extractionPath: 'llm',
      warnings: [],
      dropped: {
        experiences: 0,
        educations: 0,
        projects: 0,
        certifications: 0,
      },
    },
  };
}

describe('applyCorrection', () => {
  it('replaces only the top-level keys present in the correction', () => {
    const base = profile();
    const merged = applyCorrection(base, {
      summary: { title: null, text: 'Hello', evidence: span },
      languages: [],
    });
    expect(merged.summary?.text).toBe('Hello');
    expect(merged.personal).toBe(base.personal);
    expect(merged.experiences).toBe(base.experiences);
    expect(base.summary).toBeNull();
  });

  it('ignores non-correctable keys even if present in a stored document', () => {
    const base = profile();
    const merged = applyCorrection(base, {
      experiences: [{ ordinal: 0 }],
      schemaVersion: 'x',
      source: { text: 'replacement' },
      quality: { extractionPath: 'rule' },
    } as never);
    expect(merged.experiences).toEqual([]);
    expect(merged.schemaVersion).toBe('profile-1');
    expect(merged.source).toBe(base.source);
    expect(merged.quality).toBe(base.quality);
  });

  it('returns the base for a missing correction', () => {
    const base = profile();
    expect(applyCorrection(base, null)).toBe(base);
  });
});

describe('recruiter projection', () => {
  it('drops sensitive, quality and references', () => {
    const view = toRecruiterProfileView(profile());
    expect(view).not.toHaveProperty('sensitive');
    expect(view).not.toHaveProperty('quality');
    expect(view).not.toHaveProperty('source');
    expect(JSON.stringify(view)).not.toContain('secret source');
    expect(view.additional.map((section) => section.code)).toEqual(['awards']);
    expect(view.personal.emails[0]?.value).toBe('a@example.com');
  });

  it('emits PARTIAL_EXTRACTION for rule extraction or dropped entries only', () => {
    expect(recruiterNotices(profile())).toEqual([]);
    const rule = profile();
    rule.quality.extractionPath = 'rule';
    expect(recruiterNotices(rule)).toEqual(['PARTIAL_EXTRACTION']);
    const dropped = profile();
    dropped.quality.dropped.projects = 1;
    expect(recruiterNotices(dropped)).toEqual(['PARTIAL_EXTRACTION']);
  });
});

describe('sanitizeResumeProfileCorrection', () => {
  const summary = { title: null, text: 'Hello', evidence: span };

  it('accepts allowed keys and returns a fresh copy', () => {
    const input = { summary, languages: [] };
    const result = sanitizeResumeProfileCorrection(input);
    expect(result).toEqual(input);
    expect(result.summary).not.toBe(summary);
  });

  it.each([
    'experiences',
    'educations',
    'skills',
    'derived',
    'sections',
    'quality',
    'source',
  ])('rejects the non-correctable key %s', (key) => {
    expect(() => sanitizeResumeProfileCorrection({ [key]: [] })).toThrow(
      `Unsupported correction key: ${key}`,
    );
  });

  it('rejects overly long strings and oversized arrays', () => {
    expect(() =>
      sanitizeResumeProfileCorrection({
        summary: { ...summary, text: 'x'.repeat(5001) },
      }),
    ).toThrow(BadRequestException);
    const language = {
      ordinal: 0,
      evidence: span,
      name: 'English',
      proficiencyRaw: null,
      cefr: null,
      testName: null,
      testScore: null,
    };
    expect(() =>
      sanitizeResumeProfileCorrection({
        languages: Array.from({ length: 51 }, () => language),
      }),
    ).toThrow(BadRequestException);
    expect(
      sanitizeResumeProfileCorrection({
        languages: Array.from({ length: 50 }, () => language),
      }).languages,
    ).toHaveLength(50);
  });

  it('rejects wrong structure, unknown nested keys and unsafe URLs', () => {
    expect(() =>
      sanitizeResumeProfileCorrection({ summary: { text: 'x' } }),
    ).toThrow(BadRequestException);
    expect(() =>
      sanitizeResumeProfileCorrection({
        summary: { ...summary, extra: true },
      }),
    ).toThrow(BadRequestException);
    expect(() =>
      sanitizeResumeProfileCorrection({
        projects: [
          {
            ordinal: 0,
            evidence: span,
            name: null,
            role: null,
            description: null,
            highlights: [],
            technologies: [],
            urls: ['javascript:alert(1)'],
          },
        ],
      }),
    ).toThrow(BadRequestException);
  });

  it('rejects empty or non-object input', () => {
    expect(() => sanitizeResumeProfileCorrection({})).toThrow(
      BadRequestException,
    );
    expect(() => sanitizeResumeProfileCorrection(null)).toThrow(
      BadRequestException,
    );
    expect(() => sanitizeResumeProfileCorrection([])).toThrow(
      BadRequestException,
    );
  });
});
