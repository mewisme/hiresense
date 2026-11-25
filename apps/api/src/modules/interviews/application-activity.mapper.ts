import type { InterviewsRepository } from './interviews.repository';

type RecruiterStageEvent = Awaited<
  ReturnType<InterviewsRepository['listRecruiterStageActivity']>
>[number];
type CandidateStageEvent = Awaited<
  ReturnType<InterviewsRepository['listCandidateStageActivity']>
>[number];
type RecruiterInterviewEvent = Awaited<
  ReturnType<InterviewsRepository['listRecruiterInterviewActivity']>
>[number];
type CandidateInterviewEvent = Awaited<
  ReturnType<InterviewsRepository['listCandidateInterviewActivity']>
>[number];

export function toRecruiterApplicationActivity(
  stages: RecruiterStageEvent[],
  interviews: RecruiterInterviewEvent[],
) {
  return sortActivity([
    ...stages.map((event) => ({
      id: `stage:${event.publicId}`,
      kind: 'STAGE' as const,
      eventType: 'STAGE_CHANGED' as const,
      occurredAt: event.createdAt,
      stage: {
        from: event.fromStage
          ? {
              id: event.fromStage.publicId,
              code: event.fromStage.code,
              name: event.fromStage.name,
            }
          : null,
        to: {
          id: event.toStage.publicId,
          code: event.toStage.code,
          name: event.toStage.name,
        },
      },
      interview: null,
      actor: event.changedBy
        ? { id: event.changedBy.publicId, email: event.changedBy.email }
        : null,
      note: event.note,
    })),
    ...interviews.map((event) => ({
      id: event.publicId
        ? `interview:${event.publicId}`
        : `interview:${event.interview.publicId}-${event.createdAt.toISOString()}`,
      kind: 'INTERVIEW' as const,
      eventType: `INTERVIEW_${event.eventType}`,
      occurredAt: event.createdAt,
      stage: null,
      interview: {
        id: event.interview.publicId,
        status: event.interview.status,
        startsAt: event.startsAt,
        endsAt: event.endsAt,
        timezone: event.timezone,
      },
      actor: { id: event.actor.publicId, email: event.actor.email },
      note: event.note,
    })),
  ]);
}

export function toCandidateApplicationActivity(
  stages: CandidateStageEvent[],
  interviews: CandidateInterviewEvent[],
) {
  return sortActivity([
    ...stages.map((event) => ({
      id: `stage:${event.publicId}`,
      kind: 'STAGE' as const,
      eventType: 'STAGE_CHANGED' as const,
      occurredAt: event.createdAt,
      stage: {
        from: event.fromStage
          ? {
              id: event.fromStage.publicId,
              code: event.fromStage.code,
              name: event.fromStage.name,
            }
          : null,
        to: {
          id: event.toStage.publicId,
          code: event.toStage.code,
          name: event.toStage.name,
        },
      },
      interview: null,
      // Recruiter notes stay private except the reason given for a rejection.
      note: event.toStage.code === 'REJECTED' ? event.note : null,
    })),
    ...interviews.map((event) => ({
      id: event.publicId
        ? `interview:${event.publicId}`
        : `interview:${event.interview.publicId}-${event.createdAt.toISOString()}`,
      kind: 'INTERVIEW' as const,
      eventType: `INTERVIEW_${event.eventType}`,
      occurredAt: event.createdAt,
      stage: null,
      interview: {
        id: event.interview.publicId,
        status: event.interview.status,
        startsAt: event.startsAt,
        endsAt: event.endsAt,
        timezone: event.timezone,
      },
    })),
  ]);
}

function sortActivity<T extends { id: string; occurredAt: Date }>(events: T[]) {
  return events.sort(
    (left, right) =>
      right.occurredAt.getTime() - left.occurredAt.getTime() ||
      right.id.localeCompare(left.id),
  );
}
