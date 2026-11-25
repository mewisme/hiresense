import type {
  InterviewCalendarRecord,
  InterviewWithEvents,
} from './interviews.repository';

export function toRecruiterInterviewResponse(interview: InterviewWithEvents) {
  return {
    id: interview.publicId,
    applicationId: interview.application.publicId,
    startsAt: interview.startsAt,
    endsAt: interview.endsAt,
    timezone: interview.timezone,
    status: interview.status,
    scheduledByUserId: interview.scheduledBy.publicId,
    interviewerUserId: interview.interviewer.publicId,
    scheduleRevision: interview.scheduleRevision,
    candidateConfirmedRevision: interview.candidateConfirmedRevision,
    candidateConfirmedAt: interview.candidateConfirmedAt,
    cancelledAt: interview.cancelledAt,
    createdAt: interview.createdAt,
    updatedAt: interview.updatedAt,
    history: interview.events.map((event) => ({
      id: event.publicId,
      eventType: event.eventType,
      scheduleRevision: event.scheduleRevision,
      actorUserId: event.actor.publicId,
      startsAt: event.startsAt,
      endsAt: event.endsAt,
      timezone: event.timezone,
      note: event.note,
      createdAt: event.createdAt,
    })),
  };
}

export interface CandidateInterviewRecord {
  publicId: string;
  startsAt: Date;
  endsAt: Date;
  timezone: string;
  status: string;
  scheduleRevision: number;
  candidateConfirmedRevision: number | null;
  candidateConfirmedAt: Date | null;
  cancelledAt: Date | null;
}

export function toCandidateInterviewResponse(
  interview: CandidateInterviewRecord,
) {
  return {
    id: interview.publicId,
    startsAt: interview.startsAt,
    endsAt: interview.endsAt,
    timezone: interview.timezone,
    status: interview.status,
    scheduleRevision: interview.scheduleRevision,
    candidateConfirmedRevision: interview.candidateConfirmedRevision,
    candidateConfirmedAt: interview.candidateConfirmedAt,
    cancelledAt: interview.cancelledAt,
  };
}

export function toRecruiterCalendarItem(interview: InterviewCalendarRecord) {
  return {
    ...toCandidateInterviewResponse(interview),
    applicationId: interview.application.publicId,
    interviewerUserId: interview.interviewer.publicId,
    application: {
      id: interview.application.publicId,
      jobTitle: interview.application.jobVersion.title,
      candidateName: interview.application.candidateProfile.fullName,
    },
  };
}

export function toCandidateCalendarItem(interview: InterviewCalendarRecord) {
  return {
    ...toCandidateInterviewResponse(interview),
    application: {
      id: interview.application.publicId,
      jobTitle: interview.application.jobVersion.title,
    },
  };
}
