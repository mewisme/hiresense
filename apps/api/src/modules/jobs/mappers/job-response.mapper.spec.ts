import { describe, expect, it } from '@jest/globals';
import { Prisma } from '../../../generated/prisma/client';
import {
  toJobResponse,
  toJobVersionResponse,
  toJobVersionWithSkillsResponse,
} from './job-response.mapper';

const now = new Date('2026-08-16T00:00:00.000Z');
const jobPublicId = 'Job000000001';
const versionPublicId = 'Version000001';
const skillPublicId = 'Skill0000001';

function job() {
  return {
    id: 10n,
    publicId: jobPublicId,
    companyId: 1n,
    createdByUserId: 2n,
    slug: 'backend-developer-12345678',
    status: 'PUBLISHED',
    currentPublishedVersionId: 20n,
    firstPublishedAt: now,
    closedAt: null,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
  };
}

function version() {
  return {
    id: 20n,
    publicId: versionPublicId,
    jobId: 10n,
    versionNo: 1,
    versionStatus: 'PUBLISHED',
    title: 'Backend Developer',
    summary: 'Backend position',
    description: 'Develop backend services.',
    responsibilities: 'Build APIs.',
    requirements: ['TypeScript is required.'],
    benefits: ['Flexible working.'],
    employmentType: 'FULL_TIME',
    workplaceType: 'HYBRID',
    experienceMinMonths: 12,
    experienceMaxMonths: 36,
    educationMinDegree: null,
    salaryMin: new Prisma.Decimal('15000000.0000'),
    salaryMax: new Prisma.Decimal('30000000.0000'),
    salaryCurrency: 'VND',
    applicationDeadline: new Date('2026-09-16T00:00:00.000Z'),
    createdByUserId: 2n,
    publishedAt: now,
    createdAt: now,
  };
}

function versionWithSkills() {
  return {
    ...version(),
    locations: [
      {
        publicId: 'Location00001',
        jobVersionId: 20n,
        displayName: 'Ho Chi Minh City',
        city: 'Ho Chi Minh City',
        region: null,
        countryCode: 'VN',
        ordinal: 0,
        createdAt: now,
      },
    ],
    skills: [
      {
        publicId: 'JobSkill00001',
        jobVersionId: 20n,
        skillId: 31n,
        importance: 5,
        isRequired: true,
        weight: new Prisma.Decimal('1.000000'),
        minExperienceMonths: 12,
        createdAt: now,
        skill: {
          id: 31n,
          publicId: skillPublicId,
          categoryId: null,
          name: 'NestJS',
          normalizedName: 'nestjs',
          description: null,
          isActive: true,
          createdAt: now,
          updatedAt: now,
        },
      },
    ],
  };
}

describe('job-response.mapper', () => {
  describe('toJobResponse', () => {
    it('maps job lifecycle fields', () => {
      const source = job();
      const result = toJobResponse(source);

      expect(result).toEqual({
        id: jobPublicId,
        slug: source.slug,
        status: 'PUBLISHED',
        currentPublishedVersionId: null,
        firstPublishedAt: now,
        closedAt: null,
        createdAt: now,
        updatedAt: now,
      });
    });

    it('does not expose deletedAt', () => {
      const result = toJobResponse(job());

      expect(result).not.toHaveProperty('deletedAt');
    });
  });

  describe('toJobVersionResponse', () => {
    it('returns null when version is null', () => {
      expect(toJobVersionResponse(null)).toBeNull();
    });

    it('maps job version fields', () => {
      const source = version();
      const result = toJobVersionResponse(source);

      expect(result).toEqual({
        id: versionPublicId,
        versionNo: 1,
        versionStatus: 'PUBLISHED',
        title: 'Backend Developer',
        summary: 'Backend position',
        description: 'Develop backend services.',
        responsibilities: 'Build APIs.',
        requirements: 'TypeScript is required.',
        benefits: 'Flexible working.',
        employmentType: 'FULL_TIME',
        workplaceType: 'HYBRID',
        experienceMinMonths: 12,
        experienceMaxMonths: 36,
        educationMinDegree: null,
        salaryMin: '15000000',
        salaryMax: '30000000',
        salaryCurrency: 'VND',
        applicationDeadline: new Date('2026-09-16T00:00:00.000Z'),
        publishedAt: now,
        createdAt: now,
      });
    });

    it('converts Prisma Decimal salary values to strings', () => {
      const result = toJobVersionResponse(version());

      expect(typeof result?.salaryMin).toBe('string');
      expect(typeof result?.salaryMax).toBe('string');
      expect(result?.salaryMin).toBe('15000000');
      expect(result?.salaryMax).toBe('30000000');
    });

    it('keeps nullable salary fields as null', () => {
      const source = {
        ...version(),
        salaryMin: null,
        salaryMax: null,
        salaryCurrency: null,
      };

      const result = toJobVersionResponse(source);

      expect(result?.salaryMin).toBeNull();
      expect(result?.salaryMax).toBeNull();
      expect(result?.salaryCurrency).toBeNull();
    });
  });

  describe('toJobVersionWithSkillsResponse', () => {
    it('returns null when version is null', () => {
      expect(toJobVersionWithSkillsResponse(null)).toBeNull();
    });

    it('maps canonical job skills', () => {
      const result = toJobVersionWithSkillsResponse(versionWithSkills());

      expect(result?.skills).toEqual([
        {
          publicId: 'JobSkill00001',
          skillId: skillPublicId,
          name: 'NestJS',
          importance: 5,
          isRequired: true,
          weight: '1',
          minExperienceMonths: 12,
        },
      ]);
    });

    it('converts skill weight Decimal to string', () => {
      const result = toJobVersionWithSkillsResponse(versionWithSkills());

      expect(typeof result?.skills[0]?.weight).toBe('string');
      expect(result?.skills[0]?.weight).toBe('1');
    });

    it('preserves version salary conversion when skills are included', () => {
      const result = toJobVersionWithSkillsResponse(versionWithSkills());

      expect(result?.salaryMin).toBe('15000000');
      expect(result?.salaryMax).toBe('30000000');
    });

    it('supports a version without skills', () => {
      const result = toJobVersionWithSkillsResponse({
        ...versionWithSkills(),
        skills: [],
      });

      expect(result?.skills).toEqual([]);
    });
  });
});
