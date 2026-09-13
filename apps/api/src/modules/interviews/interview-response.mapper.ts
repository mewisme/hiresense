import type { InterviewWithEvents } from './interviews.repository';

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
    cancelledAt: interview.cancelledAt,
    createdAt: interview.createdAt,
    updatedAt: interview.updatedAt,
    history: interview.events.map((event) => ({
      id: event.id.toString(),
      eventType: event.eventType,
      actorUserId: event.actor.publicId,
      startsAt: event.startsAt,
      endsAt: event.endsAt,
      timezone: event.timezone,
      note: event.note,
      createdAt: event.createdAt,
    })),
  };
}

export function toCandidateInterviewResponse(interview: InterviewWithEvents) {
  return {
    id: interview.publicId,
    startsAt: interview.startsAt,
    endsAt: interview.endsAt,
    timezone: interview.timezone,
    status: interview.status,
    cancelledAt: interview.cancelledAt,
  };
}
