import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
  buildJobSearchQuery,
  createApplication,
  deleteApplication,
  deleteApplicationResult,
  fetchApplicationsPage,
  fetchJob,
  getApplication,
  getJobStats,
  getMatchCount,
  listApplicationsStrict,
  listContacts,
  listFollowUps,
  listJobs,
  listResumeMatches,
  matchJobs,
  suggestJobSearch,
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

/** The querystring listJobs actually put on the wire. */
function requestedQuery(): URLSearchParams {
  const path = mockPlatformFetchResult.mock.calls[0]?.[0] as string;
  return new URLSearchParams(path.slice(path.indexOf('?')));
}

describe('jobsApi resume-scoped browsing', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPlatformFetchResult.mockResolvedValue({
      ok: true,
      data: { jobs: [], total: 0, limit: 30, offset: 0 },
    });
  });

  it('sends the fit floor to the server so it filters the board, not the page', async () => {
    await listJobs({
      country: 'United States',
      resumeId: 'r-1',
      matchFloor: 60,
      sort: 'match',
      status: 'active',
    });
    const q = requestedQuery();

    expect(q.get('country')).toBe('United States');
    expect(q.get('resumeId')).toBe('r-1');
    expect(q.get('matchFloor')).toBe('60');
    expect(q.get('sort')).toBe('match');
    // Session cookie required for requireOwnedResume — never auth:false here.
    expect(mockPlatformFetchResult.mock.calls[0]?.[1]).toEqual({});
  });

  it('sends the tech role filter as one server-side role list', async () => {
    await listJobs({ roles: ['backend', 'qa'], status: 'active' });

    expect(requestedQuery().get('role')).toBe('backend,qa');
  });

  it('sends the session cookie on plain catalog browse — the catalog answers only the Jobs audience', async () => {
    await listJobs({ status: 'active' });

    expect(mockPlatformFetchResult.mock.calls[0]?.[1]).toEqual({});
  });

  it('serializes advanced filters and exclusions into the shared catalog contract', async () => {
    await listJobs({
      workMode: 'hybrid',
      employmentType: 'full_time',
      seniority: 'senior',
      salaryMin: 120000,
      salaryMax: 180000,
      salaryCurrency: 'USD',
      sponsorship: 'true',
      benefits: ['health', '401k'],
      industry: 'software',
      companySize: '51-200',
      applicationChannel: 'internal',
      postedWithinDays: 7,
      excludedCompanies: ['Acme'],
      excludedSkills: ['PHP'],
      sort: 'salary',
    });
    const q = requestedQuery();

    expect(q.get('workMode')).toBe('hybrid');
    expect(q.get('employmentType')).toBe('full_time');
    expect(q.get('salaryMin')).toBe('120000');
    expect(q.get('salaryMax')).toBe('180000');
    expect(q.get('benefits')).toBe('health,401k');
    expect(q.get('excludeCompanies')).toBe('Acme');
    expect(q.get('excludeSkills')).toBe('PHP');
    expect(q.get('sort')).toBe('salary');
  });

  it('never sends a floor without a resume — the server rejects that pair', async () => {
    await listJobs({ matchFloor: 60, status: 'active' });

    expect(requestedQuery().has('matchFloor')).toBe(false);
  });

  it('preserves an explicit zero floor when a résumé is scoped', async () => {
    await listJobs({ resumeId: 'r-1', matchFloor: 0, status: 'active' });

    expect(requestedQuery().get('matchFloor')).toBe('0');
  });

  it('omits both when no resume is scoped, keeping the browse read public', async () => {
    await listJobs({ status: 'active' });
    const q = requestedQuery();

    expect(q.has('resumeId')).toBe(false);
    expect(q.has('matchFloor')).toBe(false);
  });

  it('reads the board-wide match count for the tile', async () => {
    mockPlatformFetch.mockResolvedValue({ resumeId: 'r-1', minScore: 70, count: 258 });

    await expect(getMatchCount('r-1', 70)).resolves.toEqual({
      resumeId: 'r-1',
      minScore: 70,
      count: 258,
    });
    expect(mockPlatformFetch).toHaveBeenCalledWith(
      '/api/jobs/match-count?resumeId=r-1&minScore=70',
    );
  });

  it('reports a failed count as null so the tile omits rather than showing zero', async () => {
    mockPlatformFetch.mockResolvedValue(null);

    await expect(getMatchCount('r-1')).resolves.toBeNull();
  });

  it('reads catalog-ranked matches for ResumeLab', async () => {
    mockPlatformFetch.mockResolvedValue({
      resumeId: 'r-1',
      scoring: 'ready',
      matches: [],
    });

    await expect(
      listResumeMatches('r-1', { limit: 20, minScore: 0, country: 'United States' }),
    ).resolves.toEqual({
      resumeId: 'r-1',
      scoring: 'ready',
      matches: [],
    });
    expect(mockPlatformFetch).toHaveBeenCalledWith(
      '/api/jobs/matches?resumeId=r-1&limit=20&minScore=0&country=United+States',
    );
  });

  // The server 400s outside 1..50 and platformFetch collapses that to null,
  // which would render as an empty panel — so the client clamps.
  it('clamps the matches limit into the server-accepted 1..50 range', async () => {
    mockPlatformFetch.mockResolvedValue({ resumeId: 'r-1', scoring: 'ready', matches: [] });

    await listResumeMatches('r-1', { limit: 200 });
    expect(mockPlatformFetch).toHaveBeenCalledWith('/api/jobs/matches?resumeId=r-1&limit=50');

    mockPlatformFetch.mockClear();
    await listResumeMatches('r-1', { limit: 0 });
    expect(mockPlatformFetch).toHaveBeenCalledWith('/api/jobs/matches?resumeId=r-1&limit=1');
  });
});

describe('jobsApi search suggestions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('reads typeahead rows for the hero search box', async () => {
    const suggestions = [{ kind: 'company' as const, label: 'Stripe', companySlug: 'stripe' }];
    mockPlatformFetch.mockResolvedValue({ suggestions });

    await expect(suggestJobSearch('  stri  ', { limit: 6 })).resolves.toEqual(suggestions);
    expect(mockPlatformFetch).toHaveBeenCalledWith('/api/jobs/suggest?q=stri&limit=6', {});
  });

  // The box fires on every keystroke, so a one-character query must not reach
  // the network and a failed lookup must not break the free-text search.
  it('skips short queries and degrades to no suggestions on failure', async () => {
    await expect(suggestJobSearch('s')).resolves.toEqual([]);
    expect(mockPlatformFetch).not.toHaveBeenCalled();

    mockPlatformFetch.mockResolvedValue(null);
    await expect(suggestJobSearch('stripe')).resolves.toEqual([]);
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
          missingQuestionIds: ['work-auth', 'locations'],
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

describe('jobsApi local browsing fallback', () => {
  beforeEach(() => {
    vi.stubEnv('VITE_JOBS_DEMO_DATA', '1');
    vi.clearAllMocks();
    mockPlatformFetch.mockResolvedValue(null);
    mockPlatformFetchResult.mockResolvedValue({ ok: true, data: null });
  });
  afterEach(() => vi.unstubAllEnvs());

  it('shows an empty real catalog and rejects sample detail links when demo data is off', async () => {
    vi.stubEnv('VITE_JOBS_DEMO_DATA', '');
    const page = { jobs: [], total: 0, limit: 30, offset: 0 };
    const stats = { activeTotal: 0, newToday: 0, updatedToday: 0, highGhost: 0 };
    mockPlatformFetchResult.mockResolvedValueOnce({ ok: true, data: page });
    mockPlatformFetch.mockResolvedValueOnce(stats);

    await expect(listJobs()).resolves.toEqual(page);
    await expect(getJobStats()).resolves.toEqual(stats);
    await expect(fetchJob('local-stripe-backend')).resolves.toEqual({
      ok: false,
      reason: 'not_found',
    });
  });

  it('keeps the public job board populated when the local API is unavailable', async () => {
    const page = await listJobs({ status: 'active', limit: 3 });

    expect(page.jobs).toHaveLength(3);
    expect(page.total).toBeGreaterThan(page.jobs.length);
    expect(page.jobs.every((job) => job.source === 'local')).toBe(true);
    expect(page.error).toBeUndefined();
    expect(page.preview).toBe(true);
  });

  it('filters the sample listings when the API reports an empty catalog', async () => {
    mockPlatformFetchResult.mockResolvedValueOnce({
      ok: true,
      data: { jobs: [], total: 0, limit: 30, offset: 0 },
    });
    mockPlatformFetch.mockResolvedValueOnce({
      activeTotal: 0,
      newToday: 0,
      updatedToday: 0,
      highGhost: 0,
    });

    await expect(listJobs({ q: 'stripe', status: 'active' })).resolves.toMatchObject({
      jobs: [{ id: 'local-stripe-backend' }],
      total: 1,
      preview: true,
    });
  });

  it('preserves zero search results when the real catalog has active jobs', async () => {
    const page = { jobs: [], total: 0, limit: 30, offset: 0 };
    mockPlatformFetchResult.mockResolvedValueOnce({ ok: true, data: page });
    mockPlatformFetch.mockResolvedValueOnce({
      activeTotal: 42,
      newToday: 0,
      updatedToday: 0,
      highGhost: 0,
    });

    await expect(listJobs({ q: 'stripe', status: 'active' })).resolves.toBe(page);
  });

  it('applies the global country to local preview jobs', async () => {
    const page = await listJobs({ country: 'United States', status: 'active' });

    expect(page.jobs.length).toBeGreaterThan(0);
    expect(page.jobs.every((job) => /US$|, [A-Z]{2}$/.test(job.location))).toBe(true);
  });

  it('keeps local pagination offsets disjoint and reports the unpaged total', async () => {
    const first = await listJobs({ status: 'active', limit: 5, offset: 0 });
    const second = await listJobs({ status: 'active', limit: 5, offset: 5 });

    expect(first.total).toBe(12);
    expect(second.total).toBe(first.total);
    expect(first.jobs).toHaveLength(5);
    expect(second.jobs).toHaveLength(5);
    expect(first.jobs.map((job) => job.id)).not.toEqual(second.jobs.map((job) => job.id));
    expect(new Set([...first.jobs, ...second.jobs].map((job) => job.id)).size).toBe(10);
  });

  it('applies skill and résumé-score filters instead of returning unrelated preview rows', async () => {
    const skillPage = await listJobs({ skills: ['TypeScript'], status: 'active' });
    const scoredPage = await listJobs({ resumeId: 'resume-1', matchFloor: 50, status: 'active' });

    expect(skillPage.total).toBeGreaterThan(0);
    expect(skillPage.total).toBeLessThan(12);
    expect(scoredPage).toMatchObject({ jobs: [], total: 0, preview: true });
  });

  it('provides local stats and details without a session', async () => {
    await expect(getJobStats()).resolves.toMatchObject({ activeTotal: 12, preview: true });
    const detail = await fetchJob('local-stripe-backend');

    expect(detail.ok).toBe(true);
    if (detail.ok) {
      expect(detail.job.description).toContain('preview posting');
    }
    expect(mockPlatformFetch).toHaveBeenCalledTimes(1);
  });
});

describe('jobsApi local-id guards', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('never POSTs applications or matches for guest local-* ids', async () => {
    await expect(createApplication('local-stripe-backend')).resolves.toEqual({
      ok: false,
      status: 404,
      error: 'not found',
    });
    await expect(matchJobs('local-resume-1', ['job-1'])).resolves.toBeNull();
    await expect(getMatchCount('local-resume-1')).resolves.toBeNull();
    expect(mockPlatformFetch).not.toHaveBeenCalled();
  });

  it('strips a guest resumeId from catalog browse instead of scoping the board', async () => {
    mockPlatformFetchResult.mockResolvedValue({
      ok: true,
      data: { jobs: [], total: 0, limit: 30, offset: 0 },
    });
    await listJobs({ resumeId: 'local-resume-1', matchFloor: 60, status: 'active' });
    const path = mockPlatformFetchResult.mock.calls[0]?.[0] as string;
    const q = new URLSearchParams(path.slice(path.indexOf('?')));
    expect(q.get('resumeId')).toBeNull();
    expect(q.get('matchFloor')).toBeNull();
    expect(mockPlatformFetchResult.mock.calls[0]?.[1]).toEqual({});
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

describe('jobsApi board query params', () => {
  it('sends comma-bearing names whole and salary bounds whole and ordered', () => {
    const params = new URLSearchParams(
      buildJobSearchQuery({
        excludedCompanies: ['acme', 'toast, inc.'],
        benefits: ['equity', '€1,000 referral bonus'],
        salaryMin: 150000.6,
        salaryMax: 100000,
      }),
    );
    expect(params.get('excludeCompanies')).toBe('acme');
    expect(params.getAll('excludeCompany')).toEqual(['toast, inc.']);
    expect(params.get('benefits')).toBe('equity');
    expect(params.getAll('benefit')).toEqual(['€1,000 referral bonus']);
    expect(params.get('salaryMin')).toBe('100000');
    expect(params.get('salaryMax')).toBe('150000');
  });
});

describe('jobsApi production catalog failures', () => {
  it('preserves server failures instead of misreporting a network outage', async () => {
    vi.stubEnv('DEV', false);
    vi.stubEnv('VITE_JOBS_DEMO_DATA', '1');
    mockPlatformFetchResult.mockResolvedValueOnce({
      ok: false,
      status: 503,
      error: 'Server temporarily unavailable',
    });
    try {
      await expect(listJobs({ q: 'Java', postedWithinDays: 14 })).rejects.toMatchObject({
        status: 503,
        message: 'Server temporarily unavailable',
      });
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
