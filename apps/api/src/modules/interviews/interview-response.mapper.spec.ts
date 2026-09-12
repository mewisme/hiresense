import { describe, expect, it } from '@jest/globals';
import {
  toCandidateInterviewResponse,
  toRecruiterInterviewResponse,
} from './interview-response.mapper';

const NOW = new Date('2026-09-12T06:00:00.000Z');

const interview = {
  id: 'interview-1',
  applicationId: 'application-1',
  scheduledByUserId: 'recruiter-1',
  interviewerUserId: 'recruiter-1',
  startsAt: new Date('2026-09-14T02:00:00.000Z'),
  endsAt: new Date('2026-09-14T03:00:00.000Z'),
  timezone: 'Asia/Ho_Chi_Minh',
  status: 'CANCELLED',
  cancelledAt: NOW,
  createdAt: NOW,
  updatedAt: NOW,
  events: [
    {
      id: 'event-1',
      interviewId: 'interview-1',
      actorUserId: 'recruiter-1',
      eventType: 'CANCELLED',
      startsAt: null,
      endsAt: null,
      timezone: null,
      note: 'Internal scheduling reason',
      createdAt: NOW,
    },
  ],
};

describe('interview response mappers', () => {
  it('keeps recruiter audit history', () => {
    expect(toRecruiterInterviewResponse(interview)).toMatchObject({
      scheduledByUserId: 'recruiter-1',
      history: [{ eventType: 'CANCELLED', note: 'Internal scheduling reason' }],
    });
  });

  it('does not expose recruiter identity or internal event notes to candidates', () => {
    const response = toCandidateInterviewResponse(interview);
    expect(response).toEqual({
      id: 'interview-1',
      startsAt: interview.startsAt,
      endsAt: interview.endsAt,
      timezone: 'Asia/Ho_Chi_Minh',
      status: 'CANCELLED',
      cancelledAt: NOW,
    });
    expect(response).not.toHaveProperty('history');
    expect(response).not.toHaveProperty('scheduledByUserId');
  });
});
