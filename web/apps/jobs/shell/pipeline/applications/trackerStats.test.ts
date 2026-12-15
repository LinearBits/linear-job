import { describe, expect, it } from 'vitest';
import type { Application } from '@jobs/shell/jobs/data/jobsApi';
import type { InterviewEvent } from '@jobs/shell/hub/auto-apply/autoApplyApi';
import { formatDays, formatRate, trackerStats } from './trackerStats';

function makeApp(id: string, overrides: Partial<Application> = {}): Application {
  return {
    id,
    jobId: `job-${id}`,
    status: 'applied',
    notes: '',
    resumeId: null,
    resumeVariantId: null,
    jobTitle: 'Engineer',
    jobCompany: 'Acme',
    job: null,
    appliedAt: '2026-11-01T00:00:00Z',
    createdAt: '2026-10-30T00:00:00Z',
    updatedAt: '2026-11-01T00:00:00Z',
    ...overrides,
  };
}

function interview(applicationId: string, createdAt: string, status: InterviewEvent['status']) {
  return {
    id: `e-${applicationId}-${createdAt}`,
    threadId: 't',
    applicationId,
    status,
    title: 'Interview',
    counterpart: '',
    summary: '',
    confidence: 90,
    createdAt,
    updatedAt: createdAt,
  } satisfies InterviewEvent;
}

describe('trackerStats', () => {
  it('counts no response as submitted without fabricating a reply, and excludes tentative entries', () => {
    const stats = trackerStats([
      makeApp('silent', { status: 'no_response' }),
      makeApp('draft', { status: 'tentative' }),
    ]);
    expect(stats.submitted).toBe(1);
    expect(stats.responded).toBe(0);
    expect(stats.responseRate).toBe(0);
  });
  it('computes response, interview, and offer numbers over sent applications', () => {
    const apps = [
      makeApp('saved', { status: 'saved', appliedAt: null }),
      makeApp('waiting'),
      makeApp('screen', { status: 'interviewing', updatedAt: '2026-11-05T00:00:00Z' }),
      makeApp('offer', { status: 'offer', updatedAt: '2026-11-11T00:00:00Z' }),
      makeApp('no', { status: 'rejected', updatedAt: '2026-11-03T00:00:00Z' }),
      // Rejected after an interview: the event dates the reply and counts the interview.
      makeApp('loop', { status: 'rejected', updatedAt: '2026-11-20T00:00:00Z' }),
      makeApp('quit', { status: 'withdrawn' }),
    ];
    const stats = trackerStats(apps, [
      interview('loop', '2026-11-08T00:00:00Z', 'completed'),
      interview('offer', '2026-11-02T00:00:00Z', 'completed'),
      interview('waiting', '2026-11-09T00:00:00Z', 'dismissed'),
    ]);

    expect(stats.submitted).toBe(6);
    expect(stats.responded).toBe(4);
    expect(stats.interviewed).toBe(3);
    expect(stats.offers).toBe(1);
    expect(formatRate(stats.responseRate)).toBe('67%');
    expect(formatRate(stats.interviewRate)).toBe('50%');
    // Days to first reply: offer 1, no 2, screen 4, loop 7 → median 3.
    expect(stats.timedResponses).toBe(4);
    expect(stats.medianDaysToResponse).toBe(3);
    expect(formatDays(stats.medianDaysToResponse)).toBe('3d');
  });

  it('reports no rates before anything is sent, and skips replies without an apply date', () => {
    expect(trackerStats([makeApp('s', { status: 'saved', appliedAt: null })]).responseRate).toBe(
      null,
    );
    const undated = trackerStats([makeApp('r', { status: 'rejected', appliedAt: null })]);
    expect(undated.responded).toBe(1);
    expect(undated.medianDaysToResponse).toBe(null);
    expect(formatDays(undated.medianDaysToResponse)).toBe('—');
    expect(formatDays(0.4)).toBe('<1d');
  });
});
