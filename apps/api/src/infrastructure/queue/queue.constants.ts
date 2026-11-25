export const AI_JOB_QUEUE = 'ai-workloads';
export const RESUME_PARSE_JOB = 'resume-parse-v1';
export const JOB_INTELLIGENCE_JOB = 'job-intelligence-v1';
export const APPLICATION_MATCHING_JOB = 'application-matching-v1';
export const CANDIDATE_JOB_RECOMMENDATION_JOB =
  'candidate-job-recommendation-v1';
export const CV_JOB_ASSESSMENT_JOB = 'cv-job-assessment-v1';

export const AI_JOB_NAMES = [
  RESUME_PARSE_JOB,
  JOB_INTELLIGENCE_JOB,
  APPLICATION_MATCHING_JOB,
  CANDIDATE_JOB_RECOMMENDATION_JOB,
  CV_JOB_ASSESSMENT_JOB,
] as const;
export type AiJobName = (typeof AI_JOB_NAMES)[number];
