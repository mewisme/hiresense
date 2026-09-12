import type { Interview, InterviewEvent } from '../../generated/prisma/client';

type InterviewWithEvents = Interview & { events: InterviewEvent[] };

export function toRecruiterInterviewResponse(interview: InterviewWithEvents) {
  return {
    id: interview.id,
    applicationId: interview.applicationId,
    startsAt: interview.startsAt,
    endsAt: interview.endsAt,
    timezone: interview.timezone,
    status: interview.status,
    scheduledByUserId: interview.scheduledByUserId,
    interviewerUserId: interview.interviewerUserId,
    cancelledAt: interview.cancelledAt,
    createdAt: interview.createdAt,
    updatedAt: interview.updatedAt,
    history: interview.events.map((event) => ({
      id: event.id,
      eventType: event.eventType,
      actorUserId: event.actorUserId,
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
    id: interview.id,
    startsAt: interview.startsAt,
    endsAt: interview.endsAt,
    timezone: interview.timezone,
    status: interview.status,
    cancelledAt: interview.cancelledAt,
  };
}
