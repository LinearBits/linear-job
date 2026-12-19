import { describe, expect, it } from 'vitest';
import type { Application, InterviewEvent } from '@jobs/lib/types/jobTypes';
import type { SavedSearch } from '@jobs/shell/jobs/data/jobsApi';
import {
  nextActions,
  resumeReadiness,
  savedSearchPath,
  stagesFromApplications,
  stagesFromCounts,
  summarizeSavedSearches,
  upcomingInterviews,
  weeklyApplied,
  type HomeActionInput,
} from './jobsHomeModel';

const NOW = Date.parse('2026-11-10T12:00:00Z');

function application(patch: Partial<Application>): Application {
  return {
    id: 'a1',
    jobId: 'j1',
    status: 'saved',
    notes: '',
    resumeId: null,
    resumeVariantId: null,
    jobTitle: 'Backend Engineer',
    jobCompany: 'Acme',
    job: null,
    appliedAt: null,
    createdAt: '2026-11-01T00:00:00Z',
    updatedAt: '2026-11-01T00:00:00Z',
    ...patch,
  };
}

function interview(patch: Partial<InterviewEvent>): InterviewEvent {
  return {
    id: 'i1',
    threadId: 't1',
    status: 'scheduled',
    title: 'Onsite',
    counterpart: 'Acme recruiting',
    summary: '',
    confidence: 1,
    createdAt: '2026-11-01T00:00:00Z',
    updatedAt: '2026-11-01T00:00:00Z',
    ...patch,
  };
}

function savedSearch(patch: Partial<SavedSearch>): SavedSearch {
  return {
    id: 's1',
    name: 'Go backend',
    filter: {},
    matchFloor: 0,
    channels: ['in_app'],
    cadence: 'daily',
    timezone: 'UTC',
    dailyCap: 10,
    cursorAt: '2026-11-01T00:00:00Z',
    active: true,
    hitCount: 0,
    createdAt: '2026-11-01T00:00:00Z',
    updatedAt: '2026-11-01T00:00:00Z',
    ...patch,
  };
}

const BASE: HomeActionInput = {
  stages: null,
  savedSearches: null,
  interviews: null,
  unread: 0,
  now: NOW,
};

describe('pipeline stages', () => {
  it('counts only applications still in play', () => {
    const stages = stagesFromApplications([
      application({ status: 'saved' }),
      application({ id: 'a2', status: 'applied' }),
      application({ id: 'a3', status: 'rejected' }),
      application({ id: 'a4', status: 'tentative' }),
      application({ id: 'a5', status: 'no_response' }),
      application({ id: 'a6', status: 'accepted' }),
      application({ id: 'a7', status: 'in_progress' }),
    ]);
    expect(stages).toEqual({
      active: 4,
      stages: { tentative: 1, saved: 1, in_progress: 1, applied: 1, interviewing: 0, offer: 0 },
      closed: 3,
      appliedLast7: 0,
      appliedLast30: 0,
    });
    expect(
      stagesFromCounts({
        total: 9,
        saved: 2,
        applied: 3,
        interviewing: 1,
        offer: 1,
        rejected: 2,
        withdrawn: 0,
        appliedLast7: 0,
        appliedLast30: 0,
      }).active,
    ).toBe(7);
    expect(
      stagesFromCounts({
        total: 4,
        saved: 0,
        applied: 0,
        interviewing: 0,
        offer: 0,
        accepted: 1,
        rejected: 1,
        withdrawn: 1,
        no_response: 1,
        appliedLast7: 0,
        appliedLast30: 0,
      }).closed,
    ).toBe(4);
  });
});

describe('saved searches', () => {
  it('lists active searches with alert hits, latest alert first', () => {
    const latest = summarizeSavedSearches([
      savedSearch({ id: 'old', hitCount: 20, lastAlertAt: '2026-10-01T00:00:00Z' }),
      savedSearch({ id: 'new', hitCount: 2, lastAlertAt: '2026-11-09T00:00:00Z' }),
    ]);
    expect(latest.withHits.map((search) => search.id)).toEqual(['new', 'old']);
  });

  it('lists active searches with hits, most hits first when none alerted', () => {
    const summary = summarizeSavedSearches([
      savedSearch({ id: 'a', hitCount: 2 }),
      savedSearch({ id: 'b', hitCount: 9 }),
      savedSearch({ id: 'c', hitCount: 0 }),
      savedSearch({ id: 'd', hitCount: 5, active: false }),
    ]);
    expect(summary.total).toBe(3);
    expect(summary.withHits.map((search) => search.id)).toEqual(['b', 'a']);
    expect(savedSearchPath('s 1')).toBe('/jobs/search?savedSearch=s%201');
  });
});

describe('upcomingInterviews', () => {
  it('keeps future and reply-needed events, soonest first', () => {
    const events = upcomingInterviews(
      [
        interview({ id: 'past', startsAt: '2026-11-01T10:00:00Z' }),
        interview({ id: 'later', startsAt: '2026-11-20T10:00:00Z' }),
        interview({ id: 'soon', startsAt: '2026-11-11T10:00:00Z' }),
        interview({ id: 'undated' }),
        interview({ id: 'invalid', startsAt: 'not-a-date' }),
        interview({ id: 'reply', status: 'action_required' }),
        interview({ id: 'done', status: 'completed', startsAt: '2026-11-12T10:00:00Z' }),
      ],
      NOW,
    );
    expect(events.map((event) => event.id)).toEqual(['soon', 'later', 'reply']);
  });
});

describe('resumeReadiness', () => {
  it('reads the parse status', () => {
    expect(resumeReadiness(null)).toBe('missing');
    expect(
      resumeReadiness({
        id: 'r1',
        title: 'CV',
        originalFilename: 'cv.pdf',
        isPublic: false,
        parseStatus: 'needs_review',
        updatedAt: '',
      }),
    ).toBe('needs_review');
    expect(
      resumeReadiness({
        id: 'r1',
        title: 'CV',
        originalFilename: '',
        isPublic: false,
        updatedAt: '',
      }),
    ).toBe('ready');
  });
});

describe('nextActions', () => {
  it('keeps time-sensitive links in Jobs when practice and inbox are off', () => {
    const actions = nextActions({
      ...BASE,
      interviews: [
        interview({ startsAt: '2026-11-11T09:00:00Z' }),
        interview({ id: 'i2', status: 'action_required' }),
      ],
      canPractice: false,
      hasInbox: false,
      unread: 2,
      awaitingReplies: 1,
    });
    expect(actions.map((action) => 'to' in action && action.to)).toEqual([
      '/jobs/pipeline/interviews',
      '/jobs/pipeline/interviews',
    ]);
  });

  it('puts an interview in the next two days first, linking to Mock Interviews', () => {
    const actions = nextActions({
      ...BASE,
      interviews: [interview({ id: 'interview-1', startsAt: '2026-11-11T09:00:00Z' })],
      unread: 3,
      savedSearches: {
        total: 1,
        withHits: [
          { id: 's1', name: 'Go backend', hitCount: 4, lastAlertAt: '2026-11-09T12:00:00Z' },
        ],
      },
    });
    expect(actions.map((action) => action.id)).toEqual([
      'interview-soon:interview-1',
      'unread',
      'alert-matches',
    ]);
    expect(actions[0]).toMatchObject({ to: '/jobs/pipeline/interviews/mock' });
    expect(actions[2]).toMatchObject({ to: '/jobs/search?savedSearch=s1' });
  });

  it('does not recommend practice for an interview that has already passed', () => {
    const actions = nextActions({
      ...BASE,
      interviews: [interview({ startsAt: '2026-11-09T09:00:00Z' })],
    });
    expect(actions).toEqual([]);
  });

  it('calls attention to saved roles awaiting applications', () => {
    const actions = nextActions(
      {
        ...BASE,
        stages: {
          active: 3,
          stages: { tentative: 0, saved: 3, applied: 0, interviewing: 0, offer: 0 },
          closed: 0,
          appliedLast7: null,
          appliedLast30: null,
        },
        savedSearches: { total: 0, withHits: [] },
      },
      5,
    );
    expect(actions.map((action) => action.id)).toEqual(['apply-saved']);
    expect(actions[0]).toMatchObject({
      title: 'Apply to 3 saved roles',
      to: '/jobs/pipeline?stage=saved',
    });
  });

  it('raises only a recent alert, never an old cumulative hit count', () => {
    const stale = nextActions({
      ...BASE,
      savedSearches: {
        total: 1,
        withHits: [{ id: 's1', name: 'Go', hitCount: 40, lastAlertAt: '2026-10-01T00:00:00Z' }],
      },
    });
    expect(stale).toEqual([]);
  });

  it('puts due follow-ups before unread mail, linking to the tracker card', () => {
    const actions = nextActions({
      ...BASE,
      unread: 1,
      followUps: [
        {
          id: 1,
          contactId: 'c1',
          applicationId: 'app 1',
          channel: 'email',
          summary: '',
          followUpAt: '2026-11-09T09:00:00Z',
          contactName: 'Dana',
          companyName: 'Acme',
        },
        {
          id: 2,
          contactId: 'c2',
          channel: 'email',
          summary: '',
          followUpAt: '2026-12-09T09:00:00Z',
          contactName: 'Later',
          companyName: 'Beta',
        },
      ],
    });
    expect(actions.map((action) => action.id)).toEqual(['follow-up', 'unread']);
    expect(actions[0]).toMatchObject({
      title: 'Follow up with Dana',
      to: '/jobs/pipeline?app=app%201',
    });
  });

  it('nudges about sent mail waiting on replies after unread mail, opening the Awaiting folder', () => {
    const actions = nextActions({ ...BASE, unread: 1, awaitingReplies: 2 });
    expect(actions.map((action) => action.id)).toEqual(['unread', 'awaiting-replies']);
    expect(actions[1]).toMatchObject({
      title: 'Waiting on 2 replies',
      to: '/jobs/pipeline/inbox?folder=awaiting',
    });
    expect(nextActions({ ...BASE, awaitingReplies: 1 })[0]).toMatchObject({
      title: 'Waiting on 1 reply',
    });
    expect(nextActions({ ...BASE, awaitingReplies: 0 })).toEqual([]);
  });

  it('leaves setup prompts to the cards instead of repeating them', () => {
    expect(nextActions({ ...BASE, savedSearches: { total: 0, withHits: [] } })).toEqual([]);
  });

  it('has nothing to suggest when everything is done', () => {
    expect(nextActions(BASE)).toEqual([]);
  });
});

describe('weeklyApplied', () => {
  const DAY = 86_400_000;
  const ago = (days: number) => new Date(NOW - days * DAY).toISOString();

  it('buckets sent dates into rolling weeks ending now, oldest first', () => {
    const weeks = weeklyApplied([ago(0), ago(6.9), ago(7), ago(13), ago(83), null, 'bad'], NOW);
    expect(weeks).toHaveLength(12);
    expect(weeks.map((week) => week.applied)).toEqual([1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2, 2]);
    expect(weeks[11]).toMatchObject({ start: NOW - 7 * DAY, end: NOW });
  });

  it('ignores applications outside the window or in the future', () => {
    const weeks = weeklyApplied([ago(84), ago(200), new Date(NOW + DAY).toISOString()], NOW, 12);
    expect(weeks.every((week) => week.applied === 0)).toBe(true);
  });

  it('matches the rolling 7-day count the goal uses', () => {
    const sent = [ago(1), ago(3), ago(8)];
    const lastWeek = weeklyApplied(sent, NOW).at(-1)!;
    const apps = sent.map((appliedAt, index) =>
      application({ id: `a${index}`, status: 'applied', appliedAt }),
    );
    expect(lastWeek.applied).toBe(stagesFromApplications(apps, NOW).appliedLast7);
  });
});
