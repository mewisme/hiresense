export const AI_JOB_QUEUE = 'ai-workloads';
export const RESUME_PARSE_JOB = 'resume-parse-v1';
export const JOB_INTELLIGENCE_JOB = 'job-intelligence-v1';

export const AI_JOB_NAMES = [RESUME_PARSE_JOB, JOB_INTELLIGENCE_JOB] as const;
export type AiJobName = (typeof AI_JOB_NAMES)[number];
