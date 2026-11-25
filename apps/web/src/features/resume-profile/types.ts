import type {
  CandidateResumeProfileView,
  RecruiterResumeProfile,
  RecruiterResumeProfileView,
  ResumeProfile,
  ResumeProfileCorrection,
  ResumeProfileNotice,
} from '@hiresense/types';

export type {
  CandidateResumeProfileView,
  RecruiterResumeProfile,
  RecruiterResumeProfileView,
  ResumeProfile,
  ResumeProfileCorrection,
  ResumeProfileNotice,
};

/** Profile shapes the read-only view can render (recruiter view omits `sensitive`). */
export type RenderableResumeProfile = ResumeProfile | RecruiterResumeProfile;

/** Keys a candidate may correct; mirrors `ResumeProfileCorrection`. */
export const CORRECTABLE_PROFILE_KEYS = [
  'personal',
  'sensitive',
  'summary',
  'projects',
  'certifications',
  'languages',
  'additional',
] as const satisfies readonly (keyof ResumeProfileCorrection)[];
