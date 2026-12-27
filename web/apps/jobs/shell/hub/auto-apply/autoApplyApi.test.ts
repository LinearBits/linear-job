/**
 * @vitest-environment happy-dom
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@linearbits/shared/api/config', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@linearbits/shared/api/config')>()),
  apiServerHttpBase: () => '',
}));

import { getActiveRole, setActiveRole } from '@jobs/shell/roles/activeRole';
import {
  createCoverLetter,
  fetchReviewDeck,
  getApplyPreferences,
  getCandidateInboxActivity,
  getCandidateInboxUnread,
  getFirstPartyMessageThread,
  listFirstPartyMessageThreads,
  listInbox,
  listInterviewEvents,
  normalizeApplyPreferences,
  pageAnswers,
  pageCoverLetters,
  replyFirstPartyApplication,
} from './autoApplyApi';

afterEach(() => {
  vi.unstubAllGlobals();
});

it('reports missing interview data as unavailable and accepts an empty schedule', async () => {
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({}) })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ interviewEvents: [] }),
      }),
  );
  await expect(listInterviewEvents()).rejects.toThrow('Interview requests are unavailable');
  await expect(listInterviewEvents()).resolves.toEqual([]);
});

it('saves a letter without its job when the posting is gone', async () => {
  const jobId = '11111111-1111-4111-8111-111111111111';
  const gone = { ok: false, status: 404, json: async () => ({ error: 'job not found' }) };
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce(gone)
    .mockResolvedValueOnce({
      ok: true,
      status: 201,
      json: async () => ({ coverLetter: { id: 'letter-1' } }),
    })
    .mockResolvedValue(gone);
  vi.stubGlobal('fetch', fetchMock);

  await expect(createCoverLetter({ jobId, jobTitle: 'Engineer', body: 'Hello' })).resolves.toEqual({
    id: 'letter-1',
  });
  const sent = fetchMock.mock.calls.map((call) => JSON.parse(String(call[1].body)));
  expect(sent).toEqual([
    { jobId, jobTitle: 'Engineer', body: 'Hello' },
    { jobTitle: 'Engineer', body: 'Hello' },
  ]);

  await expect(createCoverLetter({ body: 'Hello' })).rejects.toThrow('job not found');
  expect(fetchMock).toHaveBeenCalledTimes(3);
});

it('requests a bounded cover-letter page with server search', async () => {
  const fetchMock = vi.fn().mockResolvedValue({
    ok: true,
    status: 200,
    json: async () => ({ coverLetters: [], hasMore: true }),
  });
  vi.stubGlobal('fetch', fetchMock);

  await expect(
    pageCoverLetters({ search: '  Data Engineer  ', limit: 12, offset: 24 }),
  ).resolves.toEqual({
    coverLetters: [],
    hasMore: true,
  });
  expect(fetchMock).toHaveBeenCalledWith(
    '/api/jobs/cover-letters?limit=12&offset=24&q=Data+Engineer',
    expect.objectContaining({ credentials: 'include' }),
  );
});

it('requests categorized answer pages with server search', async () => {
  const fetchMock = vi.fn().mockResolvedValue({
    ok: true,
    status: 200,
    json: async () => ({ answers: [], totals: { work_auth: 12 } }),
  });
  vi.stubGlobal('fetch', fetchMock);

  await expect(
    pageAnswers({ search: '  authorized  ', category: 'work_auth', limit: 10, offset: 10 }),
  ).resolves.toEqual({ answers: [], totals: { work_auth: 12 } });
  expect(fetchMock).toHaveBeenCalledWith(
    '/api/jobs/answers?limit=10&offset=10&q=authorized&category=work_auth',
    expect.objectContaining({ credentials: 'include' }),
  );
});

describe('first-party candidate messaging api', () => {
  it('lists searchable conversations with pagination', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        threads: [],
        total: 0,
        unread: 0,
        limit: 30,
        offset: 30,
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    await listFirstPartyMessageThreads({ q: 'Linear Labs', limit: 30, offset: 30 });

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/jobs/first-party/messages?q=Linear+Labs&limit=30&offset=30',
      expect.objectContaining({ credentials: 'include' }),
    );
  });

  it('sends the same idempotency key in the reply header and body', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 201,
      json: async () => ({
        message: {
          id: 'message-1',
          threadId: 'thread-1',
          direction: 'candidate',
          body: 'Tuesday works.',
          deliveryStatus: 'sent',
          createdAt: '2026-01-01T00:00:00Z',
        },
        created: true,
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    await replyFirstPartyApplication('application/1', 'Tuesday works.', 'reply-key-1');

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      '/api/jobs/applications/application%2F1/messages/reply',
    );
    expect(new Headers(init.headers).get('Idempotency-Key')).toBe('reply-key-1');
    expect(JSON.parse(String(init.body))).toEqual({
      body: 'Tuesday works.',
      idempotencyKey: 'reply-key-1',
    });
  });

  it('combines unread sources without double-counting apply-mail notifications', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => ({
        ok: true,
        status: 200,
        json: async () => {
          if (url.includes('/api/jobs/inbox')) {
            return {
              notifications: [
                {
                  id: 1,
                  kind: 'stage_change',
                  title: 'Stage changed',
                  body: 'Interview',
                  createdAt: '2026-01-01T00:00:00Z',
                },
                {
                  id: 2,
                  kind: 'email_reply',
                  title: 'Reply',
                  body: 'mail-thread:mail-1\nReply received',
                  createdAt: '2026-01-01T00:00:00Z',
                },
              ],
              unread: 2,
            };
          }
          if (url.includes('/first-party/messages')) {
            return { threads: [], total: 0, unread: 3, limit: 1, offset: 0 };
          }
          return { threads: [], total: 0, unread: 2 };
        },
      })),
    );

    await expect(getCandidateInboxUnread()).resolves.toBe(6);
  });

  it('uses the server-wide update count while fetching one inbox row for the badge', async () => {
    const fetchMock = vi.fn(async (url: string) => ({
      ok: true,
      status: 200,
      json: async () =>
        url.includes('/api/jobs/inbox')
          ? { notifications: [], unread: 151, unreadUpdates: 150 }
          : { threads: [], total: 0, unread: url.includes('/mail/threads') ? 3 : 2 },
    }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(getCandidateInboxUnread()).resolves.toBe(155);
    expect(fetchMock).toHaveBeenCalledWith('/api/jobs/inbox?limit=1', expect.anything());
  });

  it('reads the newest notification before the thread counts that must include it', async () => {
    const order: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        order.push(url);
        await Promise.resolve();
        return {
          ok: true,
          status: 200,
          json: async () => {
            order.push(`read ${url}`);
            return url.includes('/api/jobs/inbox')
              ? { notifications: [{ id: 42, kind: 'match' }], unread: 1, unreadUpdates: 1 }
              : { threads: [], total: 0, unread: 1 };
          },
        };
      }),
    );

    await expect(getCandidateInboxActivity()).resolves.toEqual({
      unread: 3,
      newestNotificationId: 42,
    });
    expect(order.slice(0, 2)).toEqual(['/api/jobs/inbox?limit=1', 'read /api/jobs/inbox?limit=1']);
  });

  it('requests only matching update pages', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        notifications: [],
        unread: 0,
        unreadUpdates: 0,
        hasMore: false,
        offset: 30,
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    await listInbox({ q: 'new role', limit: 30, offset: 30, source: 'updates' });
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/jobs/inbox?q=new+role&limit=30&offset=30&source=updates',
      expect.anything(),
    );
  });

  it('does not report a false unread total when one source is unavailable', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => ({
        ok: !url.includes('/mail/threads'),
        status: url.includes('/mail/threads') ? 503 : 200,
        json: async () =>
          url.includes('/api/jobs/inbox')
            ? { notifications: [], unread: 0 }
            : { threads: [], total: 0, unread: 0, limit: 1, offset: 0 },
      })),
    );

    await expect(getCandidateInboxUnread()).rejects.toThrow();
  });
});

describe('normalizeApplyPreferences', () => {
  it('turns null lists and out-of-range numbers into a form-safe shape', () => {
    expect(
      normalizeApplyPreferences({
        titles: null as unknown as string[],
        locations: ['Austin', 3 as unknown as string],
        remotePref: 'unrecognized' as never,
        matchFloor: 140,
        dailyCap: Number.NaN,
        autopilotEnabled: true,
      }),
    ).toEqual({
      titles: [],
      locations: ['Austin'],
      remotePref: 'any',
      matchFloor: 100,
      dailyCap: 5,
      sources: [],
      excludedCompanies: [],
      autopilotEnabled: true,
      experienceLevels: [],
      jobTypes: [],
      contractTypes: [],
      industries: [],
      locationPrefs: [],
      radiusKm: null,
      minSalary: null,
      minHourlyRate: null,
      salaryCurrency: 'USD',
      weeklyGoal: 10,
    });
  });

  it('keeps the fields the form saves back, so a save does not reset them', () => {
    expect(
      normalizeApplyPreferences({
        weeklyGoal: 22,
        contractTypes: ['w2', 'c2c'],
        minHourlyRate: 90,
      }),
    ).toMatchObject({ weeklyGoal: 22, contractTypes: ['w2', 'c2c'], minHourlyRate: 90 });
  });

  it('keeps valid places and drops bad modes and coordinates', () => {
    const prefs = normalizeApplyPreferences({
      locations: ['Austin', 'Remote US'],
      locationPrefs: [
        { name: 'Austin, Texas', modes: ['hybrid', 'beach' as never], lat: 30.27, lng: -97.74 },
        { name: '  ', modes: [] },
        { name: 'Remote US', modes: ['remote'], lat: 1 } as never,
      ],
      radiusKm: 40.4,
      minSalary: 'lots' as never,
    });
    expect(prefs.locationPrefs).toEqual([
      { name: 'Austin, Texas', modes: ['hybrid'], lat: 30.27, lng: -97.74 },
      { name: 'Remote US', modes: ['remote'] },
    ]);
    expect(prefs.radiusKm).toBe(40);
    expect(prefs.minSalary).toBeNull();
  });

  it('defaults a missing row', () => {
    expect(normalizeApplyPreferences(null).matchFloor).toBe(60);
  });
});

it('scopes preferences and the deck to the active role, and drops a role that is gone', async () => {
  setActiveRole({ id: 'role-1', name: 'Data engineer' });
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ cards: [] }) })
    .mockResolvedValueOnce({
      ok: false,
      status: 404,
      json: async () => ({ error: 'role not found' }),
    })
    .mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ preferences: { titles: ['Main'] } }),
    });
  vi.stubGlobal('fetch', fetchMock);

  await fetchReviewDeck('11111111-1111-4111-8111-111111111111', 5);
  expect(fetchMock.mock.calls[0]![0]).toBe(
    '/api/jobs/review?resumeId=11111111-1111-4111-8111-111111111111&limit=5&roleId=role-1',
  );
  const prefs = await getApplyPreferences();
  expect(fetchMock.mock.calls[1]![0]).toBe('/api/jobs/apply-preferences?roleId=role-1');
  expect(fetchMock.mock.calls[2]![0]).toBe('/api/jobs/apply-preferences');
  expect(prefs.titles).toEqual(['Main']);
  expect(getActiveRole()).toBeNull();
});
