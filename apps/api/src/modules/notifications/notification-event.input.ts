import type { NotificationEventType } from '@hiresense/types';

interface EventSource {
  eventKey: string;
  actorUserId?: bigint;
  companyId?: bigint;
  jobId?: bigint;
  applicationId?: bigint;
  interviewId?: bigint;
  roleRequestId?: bigint;
}
export type ProcessingSourceType =
  'RESUME_PARSE' | 'JOB_INTELLIGENCE' | 'APPLICATION_MATCH' | 'RECOMMENDATION';
export type NotificationEventInput = EventSource &
  (
    | {
        type:
          | 'APPLICATION_SUBMITTED'
          | 'APPLICATION_WITHDRAWN'
          | 'APPLICATION_STAGE_CHANGED';
        payload: { stageCode?: string; rejectionReason?: string };
      }
    | {
        type:
          | 'INTERVIEW_CREATED'
          | 'INTERVIEW_RESCHEDULED'
          | 'INTERVIEW_CANCELLED'
          | 'INTERVIEW_CONFIRMED';
        payload: { scheduleRevision: number };
      }
    | {
        type: 'PROCESSING_FAILED';
        payload: {
          sourceType: ProcessingSourceType;
          runPublicId: string;
          errorCode: string;
        };
      }
    | { type: 'RECRUITER_ACCESS_REQUESTED'; payload: Record<string, never> }
    | {
        type: 'RECRUITER_ACCESS_DECIDED';
        payload: { status: 'APPROVED' | 'REJECTED' };
      }
    | {
        type: 'COMPANY_OWNER_CHANGED';
        payload: {
          affectedUsers: Array<{
            userId: string;
            hasCompanyAccess: boolean;
            isOwner: boolean;
          }>;
        };
      }
  );
export const NOTIFICATION_EVENT_TYPES = [
  'APPLICATION_SUBMITTED',
  'APPLICATION_WITHDRAWN',
  'APPLICATION_STAGE_CHANGED',
  'INTERVIEW_CREATED',
  'INTERVIEW_RESCHEDULED',
  'INTERVIEW_CANCELLED',
  'INTERVIEW_CONFIRMED',
  'PROCESSING_FAILED',
  'RECRUITER_ACCESS_REQUESTED',
  'RECRUITER_ACCESS_DECIDED',
  'COMPANY_OWNER_CHANGED',
] as const satisfies readonly NotificationEventType[];
export const OPERATIONAL_NOTIFICATION_CODES: Readonly<Record<string, true>> = {
  AI_TIMEOUT: true,
  AI_UNAVAILABLE: true,
  AI_RUN_STALE: true,
  OCR_RUNTIME_LOADING: true,
  OCR_BUSY: true,
  OCR_TIMEOUT: true,
  PDF_BUSY: true,
  PDF_WORKER_TIMEOUT: true,
  PDF_WORKER_FAILED: true,
  PDF_UNAVAILABLE: true,
  EMBEDDING_BUSY: true,
  EMBEDDING_TIMEOUT: true,
  PARSER_PIPELINE_NOT_CONFIGURED: true,
  RESUME_PARSING_FAILED: true,
  JOB_INTELLIGENCE_FAILED: true,
  MATCHING_FAILED: true,
  MATCHING_PIPELINE_CONFIG_INVALID: true,
  LLM_BUSY: true,
  LLM_RUNTIME_LOADING: true,
  LLM_TIMEOUT: true,
  LLM_GENERATION_FAILED: true,
  LLM_DISABLED: true,
  LLM_CONFIG_INVALID: true,
  LLM_MODEL_LOAD_FAILED: true,
  RECOMMENDATION_ASSESSMENT_FAILED: true,
  RECOMMENDATION_FAILED: true,
};
