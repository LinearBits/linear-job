import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SERVER_ERROR_MESSAGE } from '@linearbits/shared/api/request';

const { mockPlatformFetch, mockPlatformFetchResult, realClient } = vi.hoisted(() => ({
  mockPlatformFetch: vi.fn(),
  mockPlatformFetchResult: vi.fn(),
  realClient: {} as { platformFetchResult?: (...args: never[]) => unknown },
}));
vi.mock('@jobs/platform/api/platformClient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@jobs/platform/api/platformClient')>();
  realClient.platformFetchResult = actual.platformFetchResult as never;
  return {
    ...actual,
    platformFetch: mockPlatformFetch,
    platformFetchResult: mockPlatformFetchResult,
  };
});
// Writes (jobsRequest) go through the real client to the stubbed fetch unless a test mocks them.
beforeEach(() => {
  mockPlatformFetchResult.mockImplementation((...args: never[]) =>
    realClient.platformFetchResult!(...args),
  );
});
vi.mock('@linearbits/shared/api/config', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@linearbits/shared/api/config')>()),
  apiServerHttpBase: () => 'https://api.test',
}));

import {
  applyToPlatformJob,
  createApplication,
  deleteApplication,
  deleteApplicationResult,
  fetchApplicationsPage,
  fetchJob,
  getApplication,
  listApplicationsStrict,
  listContacts,
  listFollowUps,
} from './jobsApi';

it('lets contact screens distinguish an unavailable list from an empty list', async () => {
  mockPlatformFetch
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce({ contacts: [] })
    .mockResolvedValueOnce({ followUps: [] });

  await expect(listContacts({ applicationId: 'a', requireFresh: true })).rejects.toThrow();
  await expect(listFollowUps('a', { requireFresh: true })).rejects.toThrow();
  await expect(listContacts({ applicationId: 'a', requireFresh: true })).resolves.toEqual([]);
  await expect(listFollowUps('a', { requireFresh: true })).resolves.toEqual([]);
});

it('distinguishes a missing application from a transient tracker failure', async () => {
  mockPlatformFetchResult
    .mockResolvedValueOnce({ ok: false, status: 404, error: 'Gone' })
    .mockResolvedValueOnce({ ok: false, status: 503, error: 'Try again' });
  await expect(getApplication('application-id')).resolves.toBeNull();
  await expect(getApplication('application-id')).rejects.toThrow('Try again');
});

it('preserves deletion conflict details and the boolean API contract', async () => {
  const error = 'Stop active AI Apply runs and resolve pending email delivery first.';
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockImplementation(async () => new Response(JSON.stringify({ error }), { status: 409 })),
  );
  try {
    await expect(deleteApplicationResult('application-id')).resolves.toEqual({
      ok: false,
      status: 409,
      error,
    });
    await expect(deleteApplication('application-id')).resolves.toBe(false);
  } finally {
    vi.unstubAllGlobals();
  }
});

describe('jobsApi application pages', () => {
  beforeEach(() => {
    mockPlatformFetchResult.mockReset();
    mockPlatformFetchResult.mockReset().mockResolvedValue({
      ok: true,
      data: { applications: [], total: 2, limit: 8, offset: 0 },
    });
  });

  it('requests a status-filtered page for the Interviews card', async () => {
    await expect(fetchApplicationsPage(8, 'interviewing')).resolves.toMatchObject({ total: 2 });
    expect(mockPlatformFetchResult).toHaveBeenCalledWith(
      '/api/jobs/applications?view=summary&limit=8&offset=0&status=interviewing',
    );
  });

  it('requests only saved jobs for AI Apply and keeps a failed read distinct from an empty list', async () => {
    await expect(
      listApplicationsStrict({ limit: 100, offset: 100, status: 'saved' }),
    ).resolves.toMatchObject({
      total: 2,
    });
    expect(mockPlatformFetchResult).toHaveBeenCalledWith(
      '/api/jobs/applications?view=summary&limit=100&offset=100&status=saved',
    );

    mockPlatformFetchResult.mockResolvedValueOnce({ ok: false, status: 503, error: 'Unavailable' });
    await expect(listApplicationsStrict({ status: 'saved' })).rejects.toThrow('Unavailable');
  });

  it('searches the full saved-job collection on the server', async () => {
    await listApplicationsStrict({
      limit: 100,
      offset: 0,
      status: 'saved',
      search: '  older role  ',
    });
    expect(mockPlatformFetchResult).toHaveBeenCalledWith(
      '/api/jobs/applications?view=summary&limit=100&offset=0&status=saved&q=older+role',
    );
  });
});

describe('first-party application client', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.unstubAllGlobals();
  });

  it('submits consented application data with the same idempotency key in header and body', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      status: 201,
      ok: true,
      json: async () => ({
        created: true,
        submission: {
          id: 'submission-1',
          organizationId: 'org-1',
          postingId: 'posting-1',
          jobTitle: 'Backend Engineer',
          candidateName: 'Ada',
          candidateEmail: 'ada@example.com',
          stage: 'new',
          submittedAt: '2026-07-28T12:00:00Z',
          updatedAt: '2026-07-28T12:00:00Z',
        },
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const result = await applyToPlatformJob(
      'job/with spaces',
      {
        resumeId: 'resume-1',
        coverLetter: 'Hello',
        answers: { 'work-auth': true },
        consent: true,
      },
      'first-party:app-1',
    );

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data.created).toBe(true);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.test/api/jobs/jobs/job%2Fwith%20spaces/apply');
    expect(init.method).toBe('POST');
    expect(new Headers(init.headers).get('Idempotency-Key')).toBe('first-party:app-1');
    expect(JSON.parse(init.body as string)).toEqual({
      resumeId: 'resume-1',
      coverLetter: 'Hello',
      answers: { 'work-auth': true },
      consent: true,
      idempotencyKey: 'first-party:app-1',
    });
  });

  it('returns a server validation error without throwing', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        status: 400,
        ok: false,
        json: async () => ({ error: 'required answers missing' }),
      }),
    );

    const result = await applyToPlatformJob('job-1', {
      resumeId: 'resume-1',
      answers: {},
      consent: true,
    });

    expect(result).toEqual({
      ok: false,
      status: 400,
      error: 'required answers missing',
    });
  });

  it('reads a server failure as the generic message, never its raw text', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        status: 500,
        ok: false,
        json: async () => ({ error: 'pq: relation "jobtrace_applications" does not exist' }),
      }),
    );
    const result = await applyToPlatformJob('job-1', {
      resumeId: 'resume-1',
      answers: {},
      consent: true,
    });
    expect(result).toEqual({ ok: false, status: 500, error: SERVER_ERROR_MESSAGE });
  });

  it('surfaces the missing screening-question ids from the error body', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        status: 400,
        ok: false,
        json: async () => ({
          error: 'required answers missing',
          fields: { missingQuestionIds: ['work-auth', 'locations'] },
        }),
      }),
    );

    const result = await applyToPlatformJob('job-1', {
      resumeId: 'resume-1',
      answers: {},
      consent: true,
    });

    expect(result).toEqual({
      ok: false,
      status: 400,
      error: 'required answers missing',
      missingQuestionIds: ['work-auth', 'locations'],
    });
  });
});

describe('jobsApi local-id guards', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('never requests postings or POSTs applications for guest local-* ids', async () => {
    await expect(fetchJob('local-stripe-backend')).resolves.toEqual({
      ok: false,
      reason: 'not_found',
    });
    await expect(createApplication('local-stripe-backend')).resolves.toEqual({
      ok: false,
      status: 404,
      error: 'not found',
    });
    expect(mockPlatformFetch).not.toHaveBeenCalled();
  });
});

describe('jobsApi application creation', () => {
  it('preserves the server result when a saved job already exists', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ application: { id: 'older-app' }, created: false }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
    );
    try {
      await expect(createApplication('existing-job')).resolves.toMatchObject({
        ok: true,
        data: { id: 'older-app' },
        created: false,
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
