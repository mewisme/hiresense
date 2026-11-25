import type { Prisma } from '../../../generated/prisma/client';
import { HARD_JOB_VERSION_SKILL_WHERE } from '../../skills/skill-kind';

export const publicJobVersionInclude = {
  locations: { orderBy: { ordinal: 'asc' } },
  skills: {
    where: HARD_JOB_VERSION_SKILL_WHERE,
    include: { skill: true },
    orderBy: [{ isRequired: 'desc' }, { importance: 'desc' }],
  },
  categories: {
    orderBy: { ordinal: 'asc' },
    include: {
      level1Category: true,
      level2Category: true,
      level3Category: true,
    },
  },
  industries: {
    orderBy: { ordinal: 'asc' },
    include: { industry: true },
  },
  benefitTags: {
    orderBy: { ordinal: 'asc' },
    include: { benefitTag: true },
  },
} satisfies Prisma.JobVersionInclude;

export const publicJobCompanyInclude = {
  company: { include: { logoFile: { select: { sha256: true } } } },
} satisfies Prisma.JobInclude;
