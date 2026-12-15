import { describe, expect, it } from 'vitest';
import type { Application } from '@jobs/shell/jobs/data/jobsApi';
import type { InterviewEvent } from '@jobs/shell/hub/auto-apply/autoApplyApi';
import {
  followUpDue,
  followUpOverdueDays,
  isStaleApplication,
  needsFollowUp,
  nextInterviewByApplication,
} from './trackerSignals';

const NOW = Date.parse('2026-11-12T12:00:00Z');

function makeApp(overrides: Partial<Application> = {}): Application {
  return {
    id: 'a',
    jobId: 'job-a',
    status: 'applied',
    notes: '',
    resumeId: null,
    resumeVariantId: null,
    jobTitle: 'Engineer',
    jobCompany: 'Acme',
    job: null,
    appliedAt: '2026-11-01T12:00:00Z',
    createdAt: '2026-11-01T12:00:00Z',
    updatedAt: '2026-11-01T12:00:00Z',
    ...overrides,
  };
}

function makeEvent(overrides: Partial<InterviewEvent> = {}): InterviewEvent {
  return {
    id: 'e1',
    threadId: 't1',
    applicationId: 'a',
    status: 'scheduled',
    title: 'Phone screen',
    counterpart: '',
    summary: '',
    confidence: 100,
    startsAt: '2026-11-14T15:00:00Z',
    createdAt: '2026-11-10T00:00:00Z',
    updatedAt: '2026-11-10T00:00:00Z',
    ...overrides,
  };
}

describe('tracker signals', () => {
  it('owes a follow-up after 7 quiet days in Applied, and goes stale after 14', () => {
    const sixDays = makeApp({ pipelineActivityAt: '2026-11-06T13:00:00Z' });
    const sevenDays = makeApp({ pipelineActivityAt: '2026-11-05T12:00:00Z' });
    const fifteenDays = makeApp({ pipelineActivityAt: '2026-10-28T12:00:00Z' });
    expect(needsFollowUp(sixDays, NOW)).toBe(false);
    expect(needsFollowUp(sevenDays, NOW)).toBe(true);
    expect(isStaleApplication(sevenDays, NOW)).toBe(false);
    expect(isStaleApplication(fifteenDays, NOW)).toBe(true);
    expect(needsFollowUp(makeApp({ status: 'offer', updatedAt: '2026-10-01' }), NOW)).toBe(false);
    expect(needsFollowUp(makeApp({ pipelineActivityAt: 'not a date' }), NOW)).toBe(false);
  });

  it('flags an interview loop that has gone quiet, whatever bumped updatedAt', () => {
    // Applied in July, moved to Interviewing a month ago, a note edited yesterday.
    const silentLoop = makeApp({
      status: 'interviewing',
      appliedAt: '2026-07-10T12:00:00Z',
      pipelineActivityAt: '2026-10-12T12:00:00Z',
      updatedAt: '2026-11-11T16:00:00Z',
    });
    expect(needsFollowUp(silentLoop, NOW)).toBe(true);
    expect(isStaleApplication(silentLoop, NOW)).toBe(true);
    const freshLoop = makeApp({
      status: 'interviewing',
      pipelineActivityAt: '2026-11-08T12:00:00Z',
    });
    expect(needsFollowUp(freshLoop, NOW)).toBe(false);
  });

  it('does not reset silence when notes are edited', () => {
    expect(needsFollowUp(makeApp({ updatedAt: '2026-11-12T12:00:00Z' }), NOW)).toBe(true);
    expect(needsFollowUp(makeApp({ pipelineActivityAt: '2026-11-12T12:00:00Z' }), NOW)).toBe(false);
  });

  it('keeps the soonest upcoming interview per application', () => {
    const noTime = makeEvent({ id: 'no-time' });
    delete noTime.startsAt;
    const map = nextInterviewByApplication(
      [
        makeEvent({ id: 'later', startsAt: '2026-11-20T15:00:00Z' }),
        makeEvent({ id: 'sooner', startsAt: '2026-11-13T15:00:00Z' }),
        makeEvent({ id: 'past', startsAt: '2026-11-10T15:00:00Z' }),
        makeEvent({ id: 'dismissed', status: 'dismissed', startsAt: '2026-11-12T20:00:00Z' }),
        noTime,
        makeEvent({ id: 'other', applicationId: 'b', startsAt: '2026-11-15T15:00:00Z' }),
        makeEvent({ id: 'running', applicationId: 'c', startsAt: '2026-11-12T11:30:00Z' }),
      ],
      NOW,
    );
    expect(map.get('a')?.id).toBe('sooner');
    expect(map.get('b')?.id).toBe('other');
    expect(map.get('c')?.id).toBe('running');
    expect(map.size).toBe(3);
  });
});

describe('followUpDue', () => {
  it('says how overdue a contact follow-up is in calendar days', () => {
    const now = new Date(2026, 10, 12, 15, 0).getTime();
    expect(followUpDue(new Date(2026, 10, 12, 9, 0).toISOString(), now)).toBe('Due today');
    expect(followUpDue(new Date(2026, 10, 11, 18, 0).toISOString(), now)).toBe(
      'Overdue since yesterday',
    );
    expect(followUpDue(new Date(2026, 10, 9, 18, 0).toISOString(), now)).toBe('3 days overdue');
    expect(followUpDue(new Date(2026, 10, 12, 17, 0).toISOString(), now)).toMatch(/^Due /);
    expect(followUpDue('not a date', now)).toBe('Due');
  });

  it('counts overdue days by the calendar, not by elapsed 24-hour spans', () => {
    const morning = new Date(2026, 11, 10, 9, 0).getTime();
    expect(followUpOverdueDays(new Date(2026, 11, 9, 18, 0).getTime(), morning)).toBe(1);
    expect(followUpOverdueDays(new Date(2026, 11, 7, 23, 0).getTime(), morning)).toBe(3);
    expect(followUpOverdueDays(new Date(2026, 11, 10, 1, 0).getTime(), morning)).toBe(0);
  });

  it('counts calendar days across daylight-saving changes in the local zone', () => {
    for (let day = 0; day < 366; day += 1) {
      const twoDaysOn = new Date(2026, 0, 3 + day, 12).getTime();
      expect(followUpOverdueDays(new Date(2026, 0, 1 + day).getTime(), twoDaysOn)).toBe(2);
      expect(followUpOverdueDays(new Date(2026, 0, 1 + day, 23, 30).getTime(), twoDaysOn)).toBe(2);
    }
  });
});
