import { describe, expect, it } from 'vitest';
import type { InterviewEvent } from '@jobs/lib/types/jobTypes';
import { nextJobsInterview } from './learnInterviewBridge';

function event(over: Partial<InterviewEvent>): InterviewEvent {
  return {
    id: 'e1',
    threadId: 't1',
    status: 'scheduled',
    title: 'Onsite loop',
    counterpart: 'recruiter@example.com',
    summary: '',
    confidence: 0.9,
    createdAt: '2026-11-01T00:00:00Z',
    updatedAt: '2026-11-01T00:00:00Z',
    ...over,
  };
}

const NOW = new Date('2026-11-16T09:00:00');

describe('nextJobsInterview', () => {
  it('picks the soonest upcoming scheduled interview and names its company', () => {
    const next = nextJobsInterview(
      [
        event({ id: 'later', startsAt: '2026-12-10T15:00:00', applicationId: 'a2' }),
        event({ id: 'soon', startsAt: '2026-11-20T15:00:00', applicationId: 'a1' }),
        event({ id: 'past', startsAt: '2026-11-01T15:00:00' }),
        event({ id: 'ask', status: 'action_required', startsAt: '2026-11-18T15:00:00' }),
        event({ id: 'untimed' }),
      ],
      new Map([
        ['a1', 'Google'],
        ['a2', 'Stripe'],
      ]),
      NOW,
    );
    expect(next).toMatchObject({
      eventId: 'soon',
      day: '2026-11-20',
      companyName: 'Google',
    });
  });

  it('keeps an interview later today and returns null when nothing is ahead', () => {
    expect(
      nextJobsInterview([event({ startsAt: '2026-11-16T18:00:00' })], new Map(), NOW)?.day,
    ).toBe('2026-11-16');
    expect(
      nextJobsInterview(
        [event({ status: 'completed', startsAt: '2026-12-01T10:00:00' })],
        new Map(),
        NOW,
      ),
    ).toBeNull();
  });

  it('skips a past session earlier today and a live round', () => {
    const next = nextJobsInterview(
      [
        event({ id: 'past', startsAt: '2026-11-16T07:00:00' }),
        event({ id: 'live', startsAt: '2026-11-16T09:00:00' }),
        event({ id: 'invalid', startsAt: 'invalid' }),
        event({ id: 'upcoming', startsAt: '2026-11-16T15:00:00' }),
      ],
      new Map(),
      NOW,
    );
    expect(next?.eventId).toBe('upcoming');
  });
});
