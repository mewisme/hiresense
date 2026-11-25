/**
 * Client mirror of RECRUITER_STAGE_TRANSITIONS in
 * apps/api/src/modules/applications/utils/application-stage-transition.util.ts.
 * The server is the source of truth and re-validates every change; this copy only
 * lets the UI (kanban board) refuse moves the API would reject.
 */
export const RECRUITER_STAGE_TRANSITIONS: Record<string, readonly string[]> = {
  APPLIED: ['SCREENING', 'REJECTED'],
  SCREENING: ['SHORTLISTED', 'REJECTED'],
  SHORTLISTED: ['INTERVIEW', 'REJECTED'],
  INTERVIEW: ['OFFER', 'REJECTED'],
  OFFER: ['HIRED', 'REJECTED'],
  HIRED: [],
  REJECTED: [],
  WITHDRAWN: [],
};

export function canMove(from: string, to: string): boolean {
  return RECRUITER_STAGE_TRANSITIONS[from]?.includes(to) ?? false;
}
