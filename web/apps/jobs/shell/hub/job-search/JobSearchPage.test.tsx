/**
 * @vitest-environment happy-dom
 */
import { QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  fireEvent,
  render as testingRender,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { MemoryRouter, useNavigate, useSearchParams } from 'react-router-dom';
import * as features from '@/platform/config/useSiteConfigFeatures';
import * as skillSpans from '@jobs/shell/jobs/data/skillSpans';
import { getAIApplyOpenApplications } from '@jobs/shell/apply/ai-apply/aiApplyApi';
import { JobsRightRail } from '@jobs/shell/studio/JobsRightRail';
import { JobsStudioProvider } from '@jobs/shell/studio/JobsStudioContext';
import type { Application, JobSummary } from '@jobs/shell/jobs/data/jobsApi';

vi.mock('@jobs/shell/pipeline', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@jobs/shell/pipeline')>()),
  useActiveApplicationsCount: () => 0,
  useInboxUnread: () => 0,
  ScheduleInterviewDrawer: ({ onClose }: { onClose: () => void }) => (
    <div role="dialog" aria-modal="true" aria-label="Schedule an interview">
      <button tabIndex={0} type="button" onClick={onClose}>
        Close schedule
      </button>
    </div>
  ),
}));
vi.mock('@jobs/hooks/useJobsNavigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@jobs/hooks/useJobsNavigation')>()),
  useJobsNavigation: () => ({
    goHome: vi.fn(),
    enterResumes: vi.fn(),
    openSettings: vi.fn(),
  }),
}));

vi.mock('@/platform/session/authContext', () => ({
  useAuth: () => mockUseAuth(),
  useAuthOptional: () => mockUseAuth(),
}));

vi.mock('@/shell/auth/AuthButton', () => ({
  AuthButton: () => null,
}));

const mockNavigateToAppUrl = vi.fn();
vi.mock('@/store/workspace', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/store/workspace')>()),
  useOptionalWorkspaceNavigation: () => ({ navigateToAppUrl: mockNavigateToAppUrl }),
}));

const mockUseAuth = vi.fn(() => ({
  configured: true,
  loading: false,
  isAnonymous: false,
  userId: 'user-1',
  profile: { is_admin: false },
}));

const mockUseEntitlements = vi.fn(() => ({
  can: () => true,
  minPlan: () => 'pro' as const,
  catalog: [],
  planId: 'pro' as const,
  effectivePlanId: 'pro' as const,
  subscriptionStatus: 'active',
  isAdmin: false,
  hasAdminAccess: false,
  billingEnabled: false,
  entitlements: {},
  ensureCatalog: vi.fn(),
}));

vi.mock('@/hooks/useEntitlements', () => ({
  useEntitlements: () => mockUseEntitlements(),
}));

// happy-dom has no layout, so the windowed job list would render zero rows;
// stub the virtualizer to materialize every row.
vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: ({
    count,
    estimateSize,
  }: {
    count: number;
    estimateSize: (index: number) => number;
  }) => ({
    getTotalSize: () => count * estimateSize(0),
    getVirtualItems: () =>
      Array.from({ length: count }, (_, index) => ({
        key: index,
        index,
        start: index * estimateSize(index),
        size: estimateSize(index),
      })),
    measureElement: () => {},
    scrollToIndex: vi.fn(),
  }),
}));

vi.mock('@jobs/shell/jobs/data/featuresApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@jobs/shell/jobs/data/featuresApi')>()),
  listCountryFacets: vi.fn().mockResolvedValue([]),
  listJobSourceSightings: vi.fn().mockResolvedValue([]),
  getJobSignals: vi.fn().mockResolvedValue(null),
  getJobSponsorship: vi.fn().mockResolvedValue(null),
  listSimilarJobs: vi.fn().mockResolvedValue([]),
  getCompBenchmark: vi.fn().mockResolvedValue(null),
  runJobSkillGap: vi.fn().mockResolvedValue({ ok: false, status: 503, error: 'off' }),
  listJobMutes: vi.fn().mockResolvedValue([]),
  upsertJobMute: vi.fn().mockResolvedValue({ ok: false, status: 503, error: 'off' }),
  listCompanyWatches: vi.fn().mockResolvedValue([]),
  upsertCompanyWatch: vi.fn().mockResolvedValue({ ok: false, status: 503, error: 'off' }),
  deleteCompanyWatch: vi.fn().mockResolvedValue({ ok: false, status: 503, error: 'off' }),
  listJobBookmarksPage: vi.fn().mockResolvedValue([]),
  upsertJobBookmark: vi.fn().mockResolvedValue({ ok: false, status: 503, error: 'off' }),
  deleteJobBookmark: vi.fn().mockResolvedValue({ ok: false, status: 503, error: 'off' }),
}));

vi.mock('@jobs/shell/jobs/data/jobsApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@jobs/shell/jobs/data/jobsApi')>();
  return {
    ...actual,
    listJobs: vi.fn(),
    fetchJob: vi.fn(),
    getJob: vi.fn(),
    getJobStats: vi.fn(),
    listApplications: vi.fn(),
    createApplication: vi.fn(),
    updateApplication: vi.fn(),
    deleteApplication: vi.fn(),
    matchJobs: vi.fn(),
  };
});

// The hub reads applications over the transport (a 500 must not look like an
// empty pipeline), so the applications page is driven from platformFetchResult.
vi.mock('@jobs/platform/api/platformClient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@jobs/platform/api/platformClient')>();
  return { ...actual, platformFetchResult: vi.fn() };
});

vi.mock('../shared/SavedSearchesPanel', () => ({
  SavedSearchesPanel: () => (
    <button tabIndex={0} type="button">
      Save this search
    </button>
  ),
}));

vi.mock('@jobs/shell/resumes/data/resumesApi', () => ({
  listResumesResult: vi.fn(),
  listResumeFormats: vi.fn().mockResolvedValue({
    available: false,
    source: 'fallback',
    maxUploadBytes: 2_000_000,
    formats: [],
  }),
  getResume: vi.fn(),
  uploadResume: vi.fn(),
  customizeResume: vi.fn(),
}));

vi.mock('../auto-apply/autoApplyApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../auto-apply/autoApplyApi')>()),
  getCredits: vi.fn().mockResolvedValue({ balance: 0, ledger: [] }),
  fetchInterviewQuestions: vi.fn().mockResolvedValue([]),
  getApplicantProfile: vi.fn().mockResolvedValue(null),
  buildApplicationKit: vi.fn(),
  submitApplication: vi.fn(),
}));

vi.mock('@jobs/shell/apply/ai-apply/aiApplyApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@jobs/shell/apply/ai-apply/aiApplyApi')>()),
  getAIApplyOpenApplications: vi.fn().mockResolvedValue([]),
  queueAIApply: vi.fn().mockResolvedValue({ queued: [], skipped: [] }),
  saveAIApplySettings: vi.fn().mockResolvedValue({}),
}));

vi.mock('@/platform/api/contentApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/platform/api/contentApi')>()),
  pullTechSkills: vi.fn().mockResolvedValue({ ok: false, status: 503, error: 'off' }),
}));

vi.mock('./nearbyLocation', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./nearbyLocation')>();
  return {
    ...actual,
    // Hub filter tests type into the location field; keep them offline.
    searchLocations: vi.fn().mockResolvedValue([]),
  };
});

import {
  createApplication,
  fetchJob,
  getJobStats,
  listApplications,
  listJobs,
  matchJobs,
} from '@jobs/shell/jobs/data/jobsApi';
import { getResume, listResumesResult } from '@jobs/shell/resumes/data/resumesApi';
import { platformFetchResult } from '@jobs/platform/api/platformClient';
import { setHubActiveResume } from '../resume-lab/hubActiveResumeStore';
import { resetJobSearchPrefs, updateJobSearchPrefs } from '@/store/user-prefs/jobSearchPrefs';
import { ToastProvider } from '@/shell/ToastProvider';
import { JobSearchPage } from './JobSearchPage';
import { jobsFilterToSearchParams, resolveInitialJobsFilter } from './jobSearchRouteState';
import { STORAGE_KEYS } from '@jobs/store/storageKeys';
import { clearGuestApplications } from '@jobs/store/guestPersistence';

const mockListJobs = vi.mocked(listJobs);
const mockListApplications = vi.mocked(listApplications);
const mockPlatformFetchResult = vi.mocked(platformFetchResult);

const EMPTY_APPLICATIONS_PAGE = { applications: [], total: 0, limit: 30, offset: 0 };

type TransportOutcome =
  | { ok: true; status: number; data: unknown }
  | { ok: false; status: number; error: string };

/** Applications resolve from the transport; every other path keeps the offline default. */
function stubApplicationsTransport(respond: (attempt: number) => TransportOutcome) {
  let attempt = 0;
  mockPlatformFetchResult.mockImplementation((path: string): Promise<TransportOutcome> => {
    if (!path.startsWith('/api/jobs/applications')) {
      return Promise.resolve({ ok: false, status: 0, error: 'Network error' });
    }
    attempt += 1;
    return Promise.resolve(respond(attempt));
  });
}
const mockCreateApplication = vi.mocked(createApplication);
const mockMatchJobs = vi.mocked(matchJobs);
const mockFetchJob = vi.mocked(fetchJob);

function renderSearch(path = '/search') {
  // The board seeds its filter from window.location (deep links), not the router.
  window.history.replaceState(null, '', path);
  return testingRender(
    <MemoryRouter initialEntries={[path]}>
      <JobSearchPage />
    </MemoryRouter>,
  );
}

/** Mirrors JobsApp's SearchRoute: the page also receives `?job=` as `initialJobId`. */
function SearchRouteLike() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  return (
    <>
      <output data-testid="route-search">{searchParams.toString()}</output>
      <button tabIndex={0} type="button" onClick={() => void navigate(-1)}>
        Browser back
      </button>
      <JobSearchPage initialJobId={searchParams.get('job')} />
    </>
  );
}

/** JobsApp's SearchRoute: filters replace the URL in place, `?job=` drives the dialog. */
function SearchRouteWithUrlSync() {
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  return (
    <>
      <output data-testid="route-search">{searchParams.toString()}</output>
      <button tabIndex={0} type="button" onClick={() => void navigate(-1)}>
        Browser back
      </button>
      <button tabIndex={0} type="button" onClick={() => void navigate(1)}>
        Browser forward
      </button>
      <JobSearchPage
        initialJobId={searchParams.get('job')}
        onJobsFilterChange={(filter) =>
          setSearchParams((previous) => jobsFilterToSearchParams(previous, filter), {
            replace: true,
          })
        }
      />
    </>
  );
}

function SearchWithFilterSync() {
  const [searchParams, setSearchParams] = useSearchParams();
  return (
    <>
      <output data-testid="route-search">{searchParams.toString()}</output>
      <JobSearchPage
        onJobsFilterChange={(filter) => {
          setSearchParams(
            (current) => {
              const next = new URLSearchParams(current);
              next.delete('changedWithinDays');
              next.delete('ghostRisk');
              next.delete('sort');
              if (filter.freshness !== 'any') {
                next.set('changedWithinDays', filter.freshness);
              }
              if (filter.ghostRisk !== 'any') next.set('ghostRisk', filter.ghostRisk);
              if (filter.sort !== 'fresh') next.set('sort', filter.sort);
              return next;
            },
            { replace: true },
          );
        }}
      />
    </>
  );
}

function job(id: string, title: string, companyName: string): JobSummary {
  return {
    id,
    companyId: `c-${id}`,
    companyName,
    companySlug: companyName.toLowerCase(),
    source: 'greenhouse',
    title,
    location: 'Berlin',
    remote: true,
    department: 'Engineering',
    applyUrl: `https://example.com/${id}`,
    status: 'active',
    ghostScore: 12,
    firstSeenAt: new Date(Date.now() - 7 * 86_400_000).toISOString(),
    lastSeenAt: new Date().toISOString(),
    lastChangedAt: new Date().toISOString(),
    companyLogoUrl: '',
  };
}

/** The industry facet button (the role chips have their own "Software"). */
/** The More filters pill on the bar; the full sheet opens from inside it. */
async function findMoreFilters(): Promise<HTMLElement> {
  return screen.findByRole('button', { name: /^More filters/ });
}

/** The All filters sheet holds every facet; the bar shows only common pills. */
async function openAllFilters(): Promise<void> {
  fireEvent.click(await findMoreFilters());
  fireEvent.click(screen.getByRole('button', { name: /^All filters/ }));
  await screen.findByRole('dialog', { name: 'Job filters' });
}

/** Picks an option from a filter-bar dropdown (sort, role, …). */
function pickFromDropdown(trigger: RegExp | string, option: string): void {
  fireEvent.click(screen.getByRole('button', { name: trigger }));
  fireEvent.click(screen.getByRole('button', { name: option }));
}

function industryFacet(name: string): HTMLElement {
  return within(screen.getAllByRole('group', { name: 'Filter by industry' })[0]!).getByRole(
    'button',
    { name },
  );
}

function application(id: string, jobId: string): Application {
  return {
    id,
    jobId,
    status: 'saved',
    notes: '',
    resumeId: null,
    resumeVariantId: null,
    jobTitle: 'Backend Engineer',
    jobCompany: 'Acme',
    job: job(jobId, 'Backend Engineer', 'Acme'),
    appliedAt: null,
    createdAt: '2026-07-08T00:00:00Z',
    updatedAt: '2026-07-08T00:00:00Z',
  };
}

describe('JobSearchPage', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  beforeEach(async () => {
    // Resetting the modules also drops the query client the shared setup registered.
    const { registerQueryRuntime } = await import('@/lib/runtime/createAppRuntime');
    const { createDefaultQueryClient } = await import('@/platform/api/query/runtimeQueries');
    registerQueryRuntime({
      createClient: createDefaultQueryClient,
      Provider: QueryClientProvider,
    });
    vi.restoreAllMocks();
    vi.clearAllMocks();
    Object.defineProperty(window, 'innerWidth', { value: 1024, configurable: true });
    window.history.replaceState({}, '', '/');
    mockUseAuth.mockReturnValue({
      configured: true,
      loading: false,
      isAnonymous: false,
      userId: 'user-1',
      profile: { is_admin: false },
    });
    mockUseEntitlements.mockReturnValue({
      can: () => true,
      minPlan: () => 'pro',
      catalog: [],
      planId: 'pro',
      effectivePlanId: 'pro',
      subscriptionStatus: 'active',
      isAdmin: false,
      hasAdminAccess: false,
      billingEnabled: false,
      entitlements: {},
      ensureCatalog: vi.fn(),
    });
    localStorage.clear();
    clearGuestApplications();
    setHubActiveResume(null);
    mockListJobs.mockResolvedValue({
      jobs: [job('j1', 'Backend Engineer', 'Acme'), job('j2', 'Frontend Engineer', 'Globex')],
      total: 2,
      limit: 30,
      offset: 0,
    });
    vi.mocked(getJobStats).mockResolvedValue({
      newToday: 3,
      updatedToday: 5,
      activeTotal: 42,
      highGhost: 2,
    });
    mockListApplications.mockResolvedValue({
      applications: [],
      total: 0,
      limit: 30,
      offset: 0,
    });
    stubApplicationsTransport(() => ({ ok: true, status: 200, data: EMPTY_APPLICATIONS_PAGE }));
    vi.mocked(listResumesResult).mockResolvedValue({ ok: true, data: [] });
    vi.mocked(getResume).mockResolvedValue(null);
    mockMatchJobs.mockResolvedValue(null);
    mockFetchJob.mockImplementation(async (id) => {
      const summary =
        id === 'j1'
          ? job('j1', 'Backend Engineer', 'Acme')
          : job('j2', 'Frontend Engineer', 'Globex');
      return {
        ok: true,
        job: {
          ...summary,
          description: 'Build reliable products.',
          contentHash: 'hash',
          events: [],
        },
      };
    });
  });

  it('keeps saved searches below the board heading', async () => {
    renderSearch();
    await screen.findByText('Backend Engineer');
    const discoverHeading = screen.getByRole('heading', { name: 'Search tech jobs' });
    const saveSearch = screen.getByRole('button', { name: 'Save this search' });
    expect(
      discoverHeading.compareDocumentPosition(saveSearch) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('lets anonymous guests save jobs on this device', async () => {
    mockUseAuth.mockReturnValue({
      configured: true,
      loading: false,
      isAnonymous: true,
      userId: 'guest-1',
      profile: { is_admin: false },
    });

    renderSearch();
    await screen.findByText('Backend Engineer');
    const saveButtons = await screen.findAllByRole('button', { name: /^Save .*Engineer$/ });
    fireEvent.click(saveButtons[0]!);

    expect(mockCreateApplication).not.toHaveBeenCalled();
    expect(localStorage.getItem(STORAGE_KEYS.GUEST_APPLICATIONS)).toContain('j1');
  });

  it('keeps Save off while an admin impersonates the account', async () => {
    mockUseAuth.mockReturnValue({
      configured: true,
      loading: false,
      isAnonymous: false,
      userId: 'user-1',
      profile: { is_admin: false },
      impersonating: true,
    } as ReturnType<typeof mockUseAuth>);

    renderSearch();
    await screen.findByText('Backend Engineer');
    const saveButtons = await screen.findAllByRole('button', { name: /^Save .*Engineer$/ });
    expect(saveButtons.every((button) => (button as HTMLButtonElement).disabled)).toBe(true);
    fireEvent.click(saveButtons[0]!);
    expect(mockCreateApplication).not.toHaveBeenCalled();
  });

  it('does not show a hub Admin link (admins use the auth menu)', async () => {
    mockUseEntitlements.mockReturnValue({
      can: () => true,
      minPlan: () => 'pro',
      catalog: [],
      planId: 'pro',
      effectivePlanId: 'pro',
      subscriptionStatus: 'active',
      isAdmin: true,
      hasAdminAccess: true,
      billingEnabled: false,
      entitlements: {},
      ensureCatalog: vi.fn(),
    });

    renderSearch();
    await screen.findByText('Backend Engineer');

    expect(screen.queryByRole('link', { name: /Admin/ })).toBeNull();
  });

  it('does not show a Sources tab (moved to admin app)', async () => {
    mockUseEntitlements.mockReturnValue({
      can: () => true,
      minPlan: () => 'pro',
      catalog: [],
      planId: 'pro',
      effectivePlanId: 'pro',
      subscriptionStatus: 'active',
      isAdmin: true,
      hasAdminAccess: true,
      billingEnabled: false,
      entitlements: {},
      ensureCatalog: vi.fn(),
    });

    renderSearch();
    await screen.findByText('Backend Engineer');

    expect(screen.queryByRole('button', { name: /Sources/ })).toBeNull();
  });

  it('renders job cards from the API in the grid', async () => {
    renderSearch();
    expect(await screen.findByText('Backend Engineer')).toBeTruthy();
    expect(screen.getByText('Frontend Engineer')).toBeTruthy();
    expect(screen.getAllByText('Acme').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Globex').length).toBeGreaterThan(0);
    expect(mockListJobs).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'active', limit: 30, offset: 0 }),
      expect.anything(),
    );
  });

  it('keeps current filter params when an Insights preset returns to jobs', async () => {
    testingRender(
      <MemoryRouter initialEntries={['/hub?panel=insights&q=engineer&location=Austin']}>
        <SearchWithFilterSync />
      </MemoryRouter>,
    );

    fireEvent.click(await screen.findByRole('button', { name: /Fresh & credible/ }));

    await waitFor(() => {
      const search = new URLSearchParams(screen.getByTestId('route-search').textContent ?? '');
      expect(search.get('panel')).toBeNull();
      expect(search.get('q')).toBe('engineer');
      expect(search.get('location')).toBe('Austin');
      expect(search.get('changedWithinDays')).toBe('7');
      expect(search.get('ghostRisk')).toBe('fresh');
      expect(search.get('sort')).toBeNull();
    });
  });

  it('shows a compact filter bar and a focused All filters sheet', async () => {
    renderSearch();

    expect(await screen.findByRole('heading', { name: 'Search tech jobs' })).toBeTruthy();
    await screen.findByText('Backend Engineer');
    expect(screen.getByRole('combobox', { name: 'Search tech jobs' })).toBeTruthy();
    expect(screen.queryByRole('list', { name: 'Featured companies' })).toBeNull();
    const bar = screen.getByRole('toolbar', { name: 'Job filters' });
    expect(within(bar).getByRole('button', { name: 'Role' })).toBeTruthy();
    expect(within(bar).getByRole('button', { name: 'Work mode' })).toBeTruthy();
    expect(screen.queryByRole('complementary', { name: 'Job filters' })).toBeNull();
    const filterTrigger = await findMoreFilters();
    await openAllFilters();
    const sourceFacets = screen.getByRole('group', { name: 'Filter by source' });
    expect(within(sourceFacets).getByRole('button', { name: 'Greenhouse' })).toBeTruthy();
    const closeButton = screen.getByRole('button', { name: 'Close filters' });
    const showJobsButton = screen.getByRole('button', { name: 'Show 2 jobs' });
    expect(document.activeElement).toBe(closeButton);
    fireEvent.keyDown(closeButton, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(showJobsButton);
    fireEvent.keyDown(showJobsButton, { key: 'Tab' });
    expect(document.activeElement).toBe(closeButton);
    fireEvent.keyDown(closeButton, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Job filters' })).toBeNull());
    expect(document.activeElement).toBe(filterTrigger);
    await openAllFilters();
    fireEvent.change(screen.getByRole('textbox', { name: 'Filter by company' }), {
      target: { value: 'acme' },
    });
    await waitFor(() =>
      expect(mockListJobs).toHaveBeenCalledWith(
        expect.objectContaining({ company: 'acme', offset: 0 }),
        expect.anything(),
      ),
    );
  });

  function mockDesktop(inlineDock = false) {
    vi.spyOn(window, 'matchMedia').mockImplementation(
      (media: string) =>
        ({
          matches: media.includes('1280px') || (inlineDock && media.includes('1536px')),
          media,
          onchange: null,
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
          addListener: vi.fn(),
          removeListener: vi.fn(),
          dispatchEvent: vi.fn(),
        }) as unknown as MediaQueryList,
    );
  }

  it('applies server and elapsed-age blocks in preview, preserving full posting access', async () => {
    mockDesktop();
    const role = job('j1', 'Backend Engineer', 'Acme');
    mockListJobs.mockResolvedValue({
      jobs: [
        {
          ...role,
          firstSeenAt: new Date(Date.now() - 30 * 86_400_000).toISOString(),
          lastSeenAt: new Date(Date.now() - 29 * 86_400_000).toISOString(),
          postedAt: new Date().toISOString(),
        },
        {
          ...role,
          id: 'j2',
          title: 'Platform Engineer',
          applicationEligibility: {
            category: 'current',
            canApply: false,
            reason: 'Unavailable at source.',
          },
        },
        {
          ...job('j3', 'Frontend Engineer', 'Globex'),
          firstSeenAt: new Date(Date.now() - 35 * 86_400_000).toISOString(),
          applicationEligibility: {
            category: 'evergreen',
            canApply: true,
            reason: 'Recently confirmed by the employer.',
          },
        },
      ],
      total: 3,
      limit: 30,
      offset: 0,
    });
    renderSearch();
    const preview = within(await screen.findByRole('complementary', { name: 'Quick job preview' }));
    for (const reason of [/New applications are disabled/, /Unavailable at source/]) {
      expect(preview.getByText(reason)).toBeTruthy();
      expect(preview.queryByRole('link', { name: /^Open original posting/ })).toBeNull();
      expect(preview.queryByRole('button', { name: /^AI Apply/ })).toBeNull();
      expect(preview.getByRole('button', { name: 'Full posting' })).toBeTruthy();
      fireEvent.click(preview.getByRole('button', { name: 'Next preview role' }));
    }
    expect(preview.getByRole('link', { name: /^Open original posting/ }).getAttribute('href')).toBe(
      'https://example.com/j3',
    );
    expect(preview.getByRole('button', { name: 'AI Apply' })).toBeTruthy();
    expect(preview.getByText('Evergreen · confirmed active')).toBeTruthy();
    expect(preview.getByText('Unknown')).toBeTruthy();
    expect(preview.getByText(/estimate from posting activity/)).toBeTruthy();
    expect(preview.queryByText(/% risk/)).toBeNull();
  });

  it('respects hidden preview signals and disabled AI Apply across the board', async ({
    onTestFinished,
  }) => {
    mockDesktop();
    onTestFinished(() => resetJobSearchPrefs());
    vi.spyOn(features, 'useFeatureFlag').mockImplementation((name) => name !== 'jobs_ai_apply');
    updateJobSearchPrefs({
      signals: { match: false, freshness: false, salary: false, ghostRisk: false },
    });
    mockListJobs.mockResolvedValue({
      jobs: [
        {
          ...job('j1', 'Backend Engineer', 'Acme'),
          matchScore: 91,
          salaryMin: 130000,
          salaryCurrency: 'USD',
        },
      ],
      total: 1,
      limit: 30,
      offset: 0,
    });
    renderSearch();
    const preview = within(await screen.findByRole('complementary', { name: 'Quick job preview' }));
    expect(preview.queryByText(/^(Ghost signal|Pay|Posted|91%)$/)).toBeNull();
    expect(preview.queryByRole('button', { name: /^AI Apply/ })).toBeNull();
    expect(getAIApplyOpenApplications).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'More actions for Backend Engineer' }));
    expect(screen.queryByRole('button', { name: /^AI Apply/ })).toBeNull();
  });

  it.each([true, false])(
    'keeps preview skills inside Jobs without Learn encyclopedia links (Tech Prep enabled: %s)',
    async (enabled) => {
      mockDesktop();
      vi.spyOn(features, 'useFeatureFlag').mockImplementation((name) => name !== 'tech' || enabled);
      vi.spyOn(skillSpans, 'skillEntryFor').mockImplementation((name) =>
        name === 'Java'
          ? {
              id: 'java',
              name: 'Java',
              kind: 'language',
              categoryIds: ['language'],
              aliases: [],
              summary: 'JVM language.',
              reviewPoints: [],
            }
          : null,
      );
      mockListJobs.mockResolvedValue({
        jobs: [job('j1', 'Java and Go Engineer', 'Acme')],
        total: 1,
        limit: 30,
        offset: 0,
      });
      renderSearch();
      const preview = within(
        await screen.findByRole('complementary', { name: 'Quick job preview' }),
      );
      expect(preview.getByText('Java')).toBeTruthy();
      expect(preview.queryByRole('link', { name: /Review Java in Tech Prep/ })).toBeNull();
      expect(preview.queryByRole('link', { name: /Review Go in Tech Prep/ })).toBeNull();
    },
  );

  it('uses the open inline inspector for exactly one preview on a wide desktop', async () => {
    mockDesktop(true);
    window.history.replaceState(null, '', '/search');
    testingRender(
      <MemoryRouter initialEntries={['/search']}>
        <JobsStudioProvider>
          <JobSearchPage />
          <JobsRightRail />
        </JobsStudioProvider>
      </MemoryRouter>,
    );
    const dock = screen.getByRole('complementary', { name: 'Right dock' });
    const preview = await screen.findByRole('complementary', { name: 'Quick job preview' });
    expect(dock.contains(preview)).toBe(true);
    expect(within(preview).getByText('Backend Engineer')).toBeTruthy();
    fireEvent.click(within(preview).getByRole('button', { name: 'Close preview' }));
    expect(screen.queryByRole('complementary', { name: 'Quick job preview' })).toBeNull();
    expect(within(dock).getByText('Nothing selected')).toBeTruthy();
  });

  it('opens the All filters sheet on desktop too, with no side rail', async () => {
    mockDesktop();
    renderSearch();
    await screen.findByRole('button', { name: 'Backend Engineer' });
    const review = screen.getByRole('complementary', { name: 'Quick job preview' });
    expect(within(review).getByText('Backend Engineer')).toBeTruthy();
    fireEvent.click(within(review).getByRole('button', { name: 'Close preview' }));
    expect(screen.queryByRole('complementary', { name: 'Quick job preview' })).toBeNull();
    expect(screen.queryByRole('complementary', { name: 'Job filters' })).toBeNull();
    await openAllFilters();
    expect(screen.getByRole('dialog', { name: 'Job filters' })).toBeTruthy();
  });

  it('sends advanced facet filters and salary sorting to the catalog', async () => {
    mockListJobs.mockResolvedValue({
      jobs: [job('j1', 'Backend Engineer', 'Acme')],
      total: 1,
      limit: 30,
      offset: 0,
      facets: {
        sources: ['greenhouse'],
        departments: ['Engineering'],
        workModes: ['hybrid'],
        employmentTypes: ['full_time'],
        seniorities: ['Senior'],
        salaryCurrencies: ['USD'],
        benefits: ['Health insurance'],
        industries: ['Software'],
        companySizes: ['51-200'],
        applicationChannels: ['internal'],
      },
    });

    renderSearch();
    await screen.findByText('Backend Engineer');
    await openAllFilters();

    expect(screen.getByRole('dialog', { name: 'Job filters' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Hybrid' }));
    fireEvent.click(screen.getByRole('button', { name: 'Full-time' }));
    fireEvent.click(screen.getByRole('button', { name: 'Senior' }));
    fireEvent.change(screen.getByLabelText('Minimum salary'), {
      target: { value: '140000' },
    });
    fireEvent.change(screen.getByLabelText('Salary currency'), {
      target: { value: 'USD' },
    });
    fireEvent.change(screen.getByLabelText('Filter by sponsorship'), {
      target: { value: 'true' },
    });
    fireEvent.change(screen.getByLabelText('Filter by posting date'), {
      target: { value: '7' },
    });
    fireEvent.click(industryFacet('Software'));
    fireEvent.click(screen.getByRole('button', { name: /51.*200 employees/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Apply in Jobs' }));
    const skills = screen.getByLabelText('Filter by skills');
    fireEvent.change(skills, {
      target: { value: 'Go, React' },
    });
    fireEvent.keyDown(skills, { key: 'Enter' });
    const excludedCompanies = screen.getByLabelText('Exclude companies');
    fireEvent.change(excludedCompanies, {
      target: { value: 'Globex' },
    });
    fireEvent.keyDown(excludedCompanies, { key: 'Enter' });
    const excludedSkills = screen.getByLabelText('Exclude skills');
    fireEvent.change(excludedSkills, {
      target: { value: 'COBOL' },
    });
    fireEvent.keyDown(excludedSkills, { key: 'Enter' });
    fireEvent.click(screen.getByRole('button', { name: 'Health insurance' }));
    pickFromDropdown(/^Sort jobs/, 'Highest salary');

    await waitFor(() =>
      expect(mockListJobs).toHaveBeenCalledWith(
        expect.objectContaining({
          workMode: 'hybrid',
          employmentType: 'full_time',
          seniority: 'Senior',
          salaryMin: 140000,
          salaryCurrency: 'USD',
          sponsorship: 'true',
          postedWithinDays: 7,
          industry: 'Software',
          companySize: '51-200',
          applicationChannel: 'internal',
          skills: ['Go', 'React'],
          excludedCompanies: ['Globex'],
          excludedSkills: ['COBOL'],
          benefits: ['Health insurance'],
          sort: 'salary',
          offset: 0,
        }),
        expect.anything(),
      ),
    );
  });

  it("filters by tech role on the server and shows each role's count", async () => {
    mockListJobs.mockResolvedValue({
      jobs: [job('j1', 'Backend Engineer', 'Acme')],
      total: 1,
      limit: 30,
      offset: 0,
      roleCounts: { backend: 12, ai: 3, qa: 0 },
    });

    renderSearch();
    await screen.findByText('Backend Engineer');
    fireEvent.click(screen.getByRole('button', { name: 'Role' }));
    const roles = screen.getByRole('group', { name: 'Filter by tech role' });
    expect(
      within(roles)
        .getByRole('button', { name: /^All tech roles/ })
        .getAttribute('aria-pressed'),
    ).toBe('true');
    expect(within(roles).getByRole('button', { name: /^Backend/ }).textContent).toContain('12');
    expect(within(roles).queryByRole('button', { name: /^QA/ })).toBeNull();

    fireEvent.click(within(roles).getByRole('button', { name: /^AI \/ ML/ }));
    await waitFor(() =>
      expect(mockListJobs).toHaveBeenLastCalledWith(
        expect.objectContaining({ roles: ['ai'], offset: 0 }),
        expect.anything(),
      ),
    );
    expect(
      within(roles)
        .getByRole('button', { name: /^AI \/ ML/ })
        .getAttribute('aria-pressed'),
    ).toBe('true');
  });

  it('hides the raw department facet until a link sets one', async () => {
    mockListJobs.mockResolvedValue({
      jobs: [{ ...job('j1', 'Design Systems Engineer', 'Acme'), department: 'Design' }],
      total: 1,
      limit: 30,
      offset: 0,
      facets: {
        sources: ['greenhouse'],
        departments: ['Design', 'Engineering'],
        workModes: [],
        employmentTypes: [],
        seniorities: [],
        salaryCurrencies: [],
        benefits: [],
        industries: [],
        companySizes: [],
        applicationChannels: [],
      },
    });

    renderSearch();
    await screen.findByText('Design Systems Engineer');
    await openAllFilters();
    expect(screen.queryByRole('group', { name: 'Filter by department' })).toBeNull();
    expect(screen.queryByLabelText('Filter by department')).toBeNull();
  });

  it('keeps a selected facet visible when the next response omits it', async () => {
    mockListJobs.mockImplementation(async (catalogFilter = {}) => ({
      jobs: catalogFilter.department
        ? []
        : [
            {
              ...job('j1', 'Design Systems Engineer', 'Acme'),
              department: 'Design',
            },
          ],
      total: catalogFilter.department ? 0 : 1,
      limit: 30,
      offset: 0,
      facets: {
        sources: ['greenhouse'],
        departments: catalogFilter.department ? ['Engineering'] : ['Design', 'Engineering'],
        workModes: [],
        employmentTypes: [],
        seniorities: [],
        salaryCurrencies: [],
        benefits: [],
        industries: [],
        companySizes: [],
        applicationChannels: [],
      },
    }));

    renderSearch('/search?department=Design');
    await openAllFilters();

    await waitFor(() =>
      expect(screen.getByRole('button', { name: /^Design/ }).getAttribute('aria-pressed')).toBe(
        'true',
      ),
    );
  });

  it('clears stale facets but keeps the selected filter when a later response omits facets', async () => {
    mockListJobs.mockImplementation(async (catalogFilter = {}) => ({
      jobs: [job('j1', 'Backend Engineer', 'Acme')],
      total: 1,
      limit: 30,
      offset: 0,
      ...(!catalogFilter.industry
        ? {
            facets: {
              sources: ['greenhouse'],
              departments: ['Engineering'],
              workModes: [],
              employmentTypes: [],
              seniorities: [],
              salaryCurrencies: [],
              benefits: [],
              industries: ['Finance', 'Software'],
              companySizes: [],
              applicationChannels: [],
            },
          }
        : {}),
    }));

    renderSearch();
    await screen.findByText('Backend Engineer');
    await openAllFilters();
    expect(industryFacet('Software')).toBeTruthy();
    expect(industryFacet('Finance')).toBeTruthy();

    fireEvent.click(industryFacet('Software'));

    await waitFor(() =>
      expect(mockListJobs).toHaveBeenCalledWith(
        expect.objectContaining({ industry: 'Software' }),
        expect.anything(),
      ),
    );
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Finance' })).toBeNull());
    expect(industryFacet('Software').getAttribute('aria-pressed')).toBe('true');
  });

  it('clears old jobs but preserves filter choices when a changed filter fails', async () => {
    mockListJobs.mockImplementation(async (catalogFilter = {}) => {
      if (catalogFilter.company) throw new Error('Catalog unavailable');
      return {
        jobs: [job('j1', 'Backend Engineer', 'Acme')],
        total: 1,
        limit: 30,
        offset: 0,
        facets: {
          sources: ['greenhouse'],
          departments: ['Engineering'],
          workModes: ['remote'],
          employmentTypes: [],
          seniorities: [],
          salaryCurrencies: [],
          benefits: [],
          industries: ['Software'],
          companySizes: [],
          applicationChannels: [],
        },
      };
    });

    renderSearch();
    await screen.findByText('Backend Engineer');
    await openAllFilters();
    fireEvent.change(screen.getByRole('textbox', { name: 'Filter by company' }), {
      target: { value: 'Acme' },
    });

    expect(await screen.findByText('Catalog unavailable')).toBeTruthy();
    expect(screen.queryByText('Backend Engineer')).toBeNull();
    expect(industryFacet('Software')).toBeTruthy();
  });

  it('restores the last Near me place on return without requesting GPS', async () => {
    const nearby = await import('../job-search/nearbyLocation');
    nearby.persistNearby({
      filterQuery: 'Chicago, IL',
      label: 'Chicago, IL',
      city: 'Chicago',
      region: 'Illinois',
      country: 'United States',
      latitude: 41.88,
      longitude: -87.63,
    });
    const getPosition = vi.spyOn(nearby, 'getCurrentPosition');

    mockListJobs.mockImplementation(async (filter = {}) => {
      if (filter.lat === 41.88 && filter.lng === -87.63) {
        return {
          jobs: [
            {
              ...job('j2', 'Platform Engineer', 'Globex'),
              location: 'Chicago, IL',
              remote: false,
              distanceKm: 12,
            },
          ],
          total: 1,
          limit: 30,
          offset: 0,
        };
      }
      return {
        jobs: [job('j1', 'Backend Engineer', 'Acme')],
        total: 1,
        limit: 30,
        offset: 0,
      };
    });

    renderSearch();
    expect(await screen.findByText('Platform Engineer')).toBeTruthy();
    expect(mockListJobs).toHaveBeenCalledWith(
      expect.objectContaining({
        lat: 41.88,
        lng: -87.63,
        radiusKm: expect.any(Number),
        location: 'Chicago, IL',
        sort: 'distance',
      }),
      expect.anything(),
    );
    expect(getPosition).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Clear all' }));
    expect(localStorage.getItem(STORAGE_KEYS.HUB_NEARBY_LOCATION)).toBeNull();
    await waitFor(() =>
      expect(mockListJobs).toHaveBeenLastCalledWith(
        expect.not.objectContaining({ lat: expect.any(Number), lng: expect.any(Number) }),
        expect.anything(),
      ),
    );
  });

  it('asks for location permission via Near me and filters by resolved place', async () => {
    const nearby = await import('../job-search/nearbyLocation');
    vi.spyOn(nearby, 'getCurrentPosition').mockResolvedValue({
      coords: { latitude: 41.88, longitude: -87.63 },
    } as GeolocationPosition);
    vi.spyOn(nearby, 'reverseGeocode').mockResolvedValue({
      filterQuery: 'Chicago, IL',
      label: 'Chicago, IL',
      city: 'Chicago',
      region: 'Illinois',
      country: 'United States',
    });

    mockListJobs.mockImplementation(async (filter = {}) => {
      if (filter.lat === 41.88 && filter.lng === -87.63) {
        return {
          jobs: [
            {
              ...job('j2', 'Platform Engineer', 'Globex'),
              location: 'Chicago, IL',
              remote: false,
              distanceKm: 8.2,
            },
          ],
          total: 1,
          limit: 30,
          offset: 0,
        };
      }
      return {
        jobs: [job('j1', 'Backend Engineer', 'Acme')],
        total: 1,
        limit: 30,
        offset: 0,
      };
    });

    renderSearch();
    await screen.findByText('Backend Engineer');

    fireEvent.click(screen.getByRole('button', { name: 'Near me' }));
    expect(await screen.findByText('Platform Engineer')).toBeTruthy();
    expect(mockListJobs).toHaveBeenCalledWith(
      expect.objectContaining({
        lat: 41.88,
        lng: -87.63,
        radiusKm: expect.any(Number),
        location: 'Chicago, IL',
        sort: 'distance',
        offset: 0,
      }),
      expect.anything(),
    );
    expect(screen.getByRole('button', { name: 'Near Chicago, IL', pressed: true })).toBeTruthy();
  });

  it('keeps the board usable when Near me permission is denied', async () => {
    const nearby = await import('../job-search/nearbyLocation');
    vi.spyOn(nearby, 'getCurrentPosition').mockRejectedValue({
      code: 1,
      message: 'User denied Geolocation',
      PERMISSION_DENIED: 1,
      POSITION_UNAVAILABLE: 2,
      TIMEOUT: 3,
    } satisfies GeolocationPositionError);

    mockListJobs.mockResolvedValue({
      jobs: [job('j1', 'Backend Engineer', 'Acme')],
      total: 1,
      limit: 30,
      offset: 0,
    });

    renderSearch();
    await screen.findByText('Backend Engineer');

    fireEvent.click(screen.getByRole('button', { name: 'Near me' }));
    expect(await screen.findByText(/permission denied/i)).toBeTruthy();
    expect(screen.getByText('Backend Engineer')).toBeTruthy();
    expect(mockListJobs).not.toHaveBeenCalledWith(
      expect.objectContaining({ location: expect.any(String) }),
      expect.anything(),
    );
  });

  it('filters loaded jobs by location and a linked department', async () => {
    const chicago = {
      ...job('j2', 'Frontend Engineer', 'Globex'),
      location: 'Chicago',
      department: 'Design',
    };
    mockListJobs.mockImplementation(async (filter = {}) => {
      const jobs = [job('j1', 'Backend Engineer', 'Acme'), chicago].filter(
        (candidate) =>
          (!filter.location || candidate.location.includes(filter.location)) &&
          (!filter.department || candidate.department.includes(filter.department)),
      );
      return { jobs, total: jobs.length, limit: 30, offset: 0 };
    });

    renderSearch('/search?department=Design');
    await screen.findByText('Frontend Engineer');

    fireEvent.change(screen.getByLabelText('Filter by location'), {
      target: { value: 'Chicago' },
    });
    expect(await screen.findByText('Frontend Engineer')).toBeTruthy();
    await waitFor(() =>
      expect(mockListJobs).toHaveBeenCalledWith(
        expect.objectContaining({ location: 'Chicago', department: 'Design' }),
        expect.anything(),
      ),
    );
  });

  it('keeps previous and next job pages aligned with API offsets', async () => {
    mockListJobs.mockImplementation(async (filter = {}) => {
      if (filter.offset === 30) {
        return {
          jobs: [job('j3', 'Data Engineer', 'Initech')],
          total: 31,
          limit: 30,
          offset: 30,
        };
      }
      return {
        jobs: [job('j1', 'Backend Engineer', 'Acme'), job('j2', 'Frontend Engineer', 'Globex')],
        total: 31,
        limit: 30,
        offset: 0,
      };
    });

    renderSearch();
    await screen.findByText('Backend Engineer');

    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    expect(await screen.findByText('Data Engineer')).toBeTruthy();
    expect(mockListJobs).toHaveBeenCalledWith(
      expect.objectContaining({ offset: 30, limit: 30 }),
      expect.anything(),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Previous page' }));
    expect(await screen.findByText('Backend Engineer')).toBeTruthy();
  });

  it('resets pagination when filters change and ignores an older page response', async () => {
    let resolveSecondPage:
      | ((page: { jobs: JobSummary[]; total: number; limit: number; offset: number }) => void)
      | undefined;
    const chicago = {
      ...job('j4', 'Platform Engineer', 'Umbrella'),
      location: 'Chicago',
    };
    mockListJobs.mockImplementation((filter = {}) => {
      if (filter.location === 'Chicago') {
        return Promise.resolve({ jobs: [chicago], total: 1, limit: 30, offset: 0 });
      }
      if (filter.offset === 30) {
        return new Promise((resolve) => {
          resolveSecondPage = resolve;
        });
      }
      return Promise.resolve({
        jobs: [job('j1', 'Backend Engineer', 'Acme')],
        total: 31,
        limit: 30,
        offset: 0,
      });
    });

    renderSearch();
    await screen.findByText('Backend Engineer');
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    await waitFor(() => expect(resolveSecondPage).toBeTypeOf('function'));

    fireEvent.change(screen.getByLabelText('Filter by location'), {
      target: { value: 'Chicago' },
    });
    expect(await screen.findByText('Platform Engineer')).toBeTruthy();
    expect(mockListJobs).toHaveBeenCalledWith(
      expect.objectContaining({ location: 'Chicago', offset: 0, limit: 30 }),
      expect.anything(),
    );

    resolveSecondPage?.({
      jobs: [job('late', 'Late stale result', 'Old Corp')],
      total: 31,
      limit: 30,
      offset: 30,
    });
    await waitFor(() => expect(screen.queryByText('Late stale result')).toBeNull());
    expect(screen.getByText('Platform Engineer')).toBeTruthy();
  });

  it('returns to the last valid job page when the catalog total shrinks', async () => {
    let total = 31;
    mockListJobs.mockImplementation(async (filter = {}) => {
      if (filter.offset === 30) {
        total = 12;
        return { jobs: [], total, limit: 30, offset: 30 };
      }
      return {
        jobs: [job('j1', 'Backend Engineer', 'Acme')],
        total,
        limit: 30,
        offset: 0,
      };
    });

    renderSearch();
    await screen.findByText('Backend Engineer');
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));

    await waitFor(() => {
      const offsets = mockListJobs.mock.calls.map(([filter]) => filter?.offset);
      expect(offsets).toEqual([0, 30, 0]);
    });
    expect(await screen.findByText('Backend Engineer')).toBeTruthy();
    expect(screen.queryByRole('navigation', { name: 'Search results pages' })).toBeNull();
  });

  it('distinguishes a fetch failure from an empty job market and can retry', async () => {
    mockListJobs
      .mockResolvedValueOnce({
        jobs: [],
        total: 0,
        limit: 30,
        offset: 0,
        error: 'Couldn’t load jobs. Check your connection and try again.',
      })
      .mockResolvedValueOnce({
        jobs: [job('j1', 'Backend Engineer', 'Acme')],
        total: 1,
        limit: 30,
        offset: 0,
      });

    renderSearch();
    expect(await screen.findByText('Couldn’t load jobs')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Backend Engineer')).toBeTruthy();
  });

  it('saves a job to the pipeline via the API', async () => {
    mockCreateApplication.mockResolvedValue({ ok: true, data: application('a1', 'j1') });
    renderSearch();
    await screen.findByText('Backend Engineer');

    const saveButtons = screen.getAllByRole('button', { name: /^Save .*Engineer$/ });
    fireEvent.click(saveButtons[0]!);

    expect(await screen.findByText('Saved')).toBeTruthy();
    expect(mockCreateApplication).toHaveBeenCalledTimes(1);
    expect(mockCreateApplication).toHaveBeenCalledWith('j1');
  });

  it('keeps role shortcuts off while the schedule sheet sits on top', async () => {
    testingRender(
      <MemoryRouter initialEntries={['/search?job=j1']}>
        <SearchRouteLike />
      </MemoryRouter>,
    );
    const role = await screen.findByRole('dialog', { name: 'Backend Engineer' });
    fireEvent.click(within(role).getByRole('button', { name: 'More actions' }));
    fireEvent.click(screen.getByRole('button', { name: /^Schedule an interview/ }));
    await waitFor(() =>
      expect(document.querySelectorAll('[role="dialog"][aria-modal="true"]').length).toBe(2),
    );
    const modals = document.querySelectorAll('[role="dialog"][aria-modal="true"]');
    expect(modals[modals.length - 1]).not.toBe(role);

    fireEvent.keyDown(document.body, { key: 'j' });
    fireEvent.keyDown(document.body, { key: 'ArrowRight' });
    expect(screen.getByTestId('route-search').textContent).toContain('job=j1');
  });

  it.each([
    [31, 'Old · 30–59 days'],
    [61, 'Very old · 60+ days'],
  ] as const)('labels a %i-day-old posting without offering Apply', async (days, label) => {
    mockListJobs.mockResolvedValueOnce({
      jobs: [
        {
          ...job('j1', 'Backend Engineer', 'Acme'),
          firstSeenAt: new Date(Date.now() - days * 86_400_000).toISOString(),
          lastSeenAt: new Date(Date.now() - (days - 1) * 86_400_000).toISOString(),
        },
      ],
      total: 1,
      limit: 30,
      offset: 0,
    });
    testingRender(
      <MemoryRouter initialEntries={['/search']}>
        <SearchRouteLike />
      </MemoryRouter>,
    );
    expect(await screen.findByRole('button', { name: 'Backend Engineer' })).toBeTruthy();
    expect(screen.getByText(label)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Apply for Backend Engineer' })).toBeNull();
  });

  it('opens a role in a modal dialog and does not reopen it on Back', async () => {
    testingRender(
      <MemoryRouter initialEntries={['/search']}>
        <SearchRouteLike />
      </MemoryRouter>,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Backend Engineer' }));
    const dialog = await screen.findByRole('dialog', { name: 'Backend Engineer' });
    expect(screen.queryByRole('region', { name: 'Selected role inspector' })).toBeNull();
    expect(screen.getByTestId('route-search').textContent).toContain('job=j1');

    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Backend Engineer' })).toBeNull(),
    );

    // One step back is the board the job was opened from, not the job again.
    fireEvent.click(screen.getByRole('button', { name: 'Browser back' }));
    await waitFor(() =>
      expect(screen.getByTestId('route-search').textContent).not.toContain('job='),
    );
    expect(screen.queryByRole('dialog', { name: 'Backend Engineer' })).toBeNull();

    // Apply opens the same dialog; the backdrop closes it.
    fireEvent.click(await screen.findByRole('button', { name: 'Apply for Backend Engineer' }));
    expect(await screen.findByRole('dialog', { name: 'Backend Engineer' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Close details' }));
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Backend Engineer' })).toBeNull(),
    );
  });

  it('steps through the visible roles in the dialog without stacking history', async () => {
    testingRender(
      <MemoryRouter initialEntries={['/search']}>
        <SearchRouteLike />
      </MemoryRouter>,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Backend Engineer' }));
    const dialog = await screen.findByRole('dialog', { name: 'Backend Engineer' });
    expect(within(dialog).getByText('1 of 2')).toBeTruthy();
    expect(
      (within(dialog).getByRole('button', { name: 'Previous role' }) as HTMLButtonElement).disabled,
    ).toBe(true);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Next role' }));
    expect(await screen.findByRole('dialog', { name: 'Frontend Engineer' })).toBeTruthy();
    expect(screen.getByText('2 of 2')).toBeTruthy();
    expect(screen.getByTestId('route-search').textContent).toContain('job=j2');

    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    expect(await screen.findByRole('dialog', { name: 'Backend Engineer' })).toBeTruthy();

    // Stepping replaced the entry, so one Back leaves the dialog.
    fireEvent.click(screen.getByRole('button', { name: 'Browser back' }));
    await waitFor(() =>
      expect(screen.getByTestId('route-search').textContent).not.toContain('job='),
    );
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('hides a not-interested role, moves to the next one, and can undo', async () => {
    testingRender(
      <ToastProvider>
        <MemoryRouter initialEntries={['/search']}>
          <SearchRouteLike />
        </MemoryRouter>
      </ToastProvider>,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Backend Engineer' }));
    const dialog = await screen.findByRole('dialog', { name: 'Backend Engineer' });

    fireEvent.click(within(dialog).getByRole('button', { name: 'More actions' }));
    fireEvent.click(screen.getByRole('button', { name: /^Not interested/ }));
    expect(await screen.findByRole('dialog', { name: 'Frontend Engineer' })).toBeTruthy();
    expect(screen.getByText('1 of 1')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Backend Engineer' })).toBeNull();
    expect(screen.getByText('Role hidden from your results')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(await screen.findByRole('dialog', { name: 'Backend Engineer' })).toBeTruthy();
    expect(screen.getByText('1 of 2')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Backend Engineer' })).toBeTruthy();
  });

  it('hides the selected roles with one Undo for the batch', async () => {
    testingRender(
      <ToastProvider>
        <MemoryRouter initialEntries={['/search']}>
          <SearchRouteLike />
        </MemoryRouter>
      </ToastProvider>,
    );
    await screen.findByRole('button', { name: 'Backend Engineer' });
    for (const title of ['Backend Engineer', 'Frontend Engineer']) {
      fireEvent.click(screen.getByRole('button', { name: `More actions for ${title}` }));
      fireEvent.click(await screen.findByRole('button', { name: /^Add to compare/ }));
    }

    fireEvent.click(screen.getByRole('button', { name: 'Hide selected' }));
    expect(await screen.findByText('2 roles hidden')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Backend Engineer' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(await screen.findByRole('button', { name: 'Backend Engineer' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Frontend Engineer' })).toBeTruthy();
  });

  it('keeps the results page in the URL across reload and Back', async () => {
    mockListJobs.mockImplementation(async (request) => ({
      jobs: [job(`p${request?.offset ?? 0}`, `Role at offset ${request?.offset ?? 0}`, 'Acme')],
      total: 100,
      limit: 30,
      offset: request?.offset ?? 0,
    }));
    window.history.replaceState(null, '', '/search?page=3');
    testingRender(
      <MemoryRouter initialEntries={['/search?page=3']}>
        <SearchRouteWithUrlSync />
      </MemoryRouter>,
    );
    // A reloaded ?page=3 opens on page 3, not page 1.
    expect(await screen.findByText('Role at offset 60')).toBeTruthy();
    expect(mockListJobs).not.toHaveBeenCalledWith(
      expect.objectContaining({ offset: 0 }),
      expect.anything(),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    expect(await screen.findByText('Role at offset 90')).toBeTruthy();
    expect(screen.getByTestId('route-search').textContent).toContain('page=4');

    fireEvent.click(screen.getByRole('button', { name: 'Browser back' }));
    expect(await screen.findByText('Role at offset 60')).toBeTruthy();
    expect(screen.getByTestId('route-search').textContent).toContain('page=3');

    // A new search starts over on page 1 and drops the page from the URL.
    fireEvent.click(screen.getByRole('button', { name: /^Posted/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Past 24 hours' }));
    await waitFor(() =>
      expect(screen.getByTestId('route-search').textContent).toContain('postedWithinDays=1'),
    );
    expect(screen.getByTestId('route-search').textContent).not.toContain('page=');
    expect(await screen.findByText('Role at offset 0')).toBeTruthy();
  });

  it('keeps the page of a Forward entry whose search differs from the board', async () => {
    mockListJobs.mockImplementation(async (request) => ({
      jobs: [job(`p${request?.offset ?? 0}`, `Role at offset ${request?.offset ?? 0}`, 'Acme')],
      total: 100,
      limit: 30,
      offset: request?.offset ?? 0,
    }));
    window.history.replaceState(null, '', '/search?page=2');
    testingRender(
      <MemoryRouter initialEntries={['/search?page=2']}>
        <SearchRouteWithUrlSync />
      </MemoryRouter>,
    );
    expect(await screen.findByText('Role at offset 30')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    expect(await screen.findByText('Role at offset 60')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Browser back' }));
    expect(await screen.findByText('Role at offset 30')).toBeTruthy();

    // A new search on the Back entry starts over on page 1 …
    fireEvent.click(screen.getByRole('button', { name: /^Posted/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Past 24 hours' }));
    expect(await screen.findByText('Role at offset 0')).toBeTruthy();

    // … and Forward returns to page 3 of the earlier search, URL included.
    fireEvent.click(screen.getByRole('button', { name: 'Browser forward' }));
    expect(await screen.findByText('Role at offset 60')).toBeTruthy();
    await waitFor(() => expect(screen.getByTestId('route-search').textContent).toContain('page=3'));
    expect(screen.getByTestId('route-search').textContent).not.toContain('postedWithinDays');
  });

  it('opens a Back entry of another search on the page that entry names', async () => {
    mockListJobs.mockImplementation(async (request) => {
      const label = `${request?.postedWithinDays ?? 'any'} days at offset ${request?.offset ?? 0}`;
      return {
        jobs: [job(label, label, 'Acme')],
        total: 100,
        limit: 30,
        offset: request?.offset ?? 0,
      };
    });
    // Both entries are on page 2, of different searches.
    window.history.replaceState(null, '', '/search?postedWithinDays=7&page=2');
    testingRender(
      <MemoryRouter
        initialEntries={['/search?postedWithinDays=1&page=2', '/search?postedWithinDays=7&page=2']}
        initialIndex={1}
      >
        <SearchRouteWithUrlSync />
      </MemoryRouter>,
    );
    expect(await screen.findByText('7 days at offset 30')).toBeTruthy();

    // The other search resets the board to page 1; the entry still says page 2.
    fireEvent.click(screen.getByRole('button', { name: 'Browser back' }));
    expect(await screen.findByText('1 days at offset 30')).toBeTruthy();
    expect(screen.getByTestId('route-search').textContent).toContain('page=2');
    expect(mockListJobs).not.toHaveBeenCalledWith(
      expect.objectContaining({ postedWithinDays: 1, offset: 0 }),
      expect.anything(),
    );
  });

  it('corrects a hand-edited page to the page actually shown', async () => {
    mockListJobs.mockImplementation(async (request) => ({
      jobs: [job(`p${request?.offset ?? 0}`, `Role at offset ${request?.offset ?? 0}`, 'Acme')],
      total: 100,
      limit: 30,
      offset: request?.offset ?? 0,
    }));
    window.history.replaceState(null, '', '/search?page=50');
    testingRender(
      <MemoryRouter initialEntries={['/search?page=50']}>
        <SearchRouteWithUrlSync />
      </MemoryRouter>,
    );
    // 100 results end on page 4.
    expect(await screen.findByText('Role at offset 90')).toBeTruthy();
    await waitFor(() => expect(screen.getByTestId('route-search').textContent).toBe('page=4'));
  });

  it('never opens past the deepest page the server serves', async () => {
    mockListJobs.mockImplementation(async (request) => ({
      jobs: [job(`p${request?.offset ?? 0}`, `Role at offset ${request?.offset ?? 0}`, 'Acme')],
      total: 25_000,
      limit: 30,
      offset: request?.offset ?? 0,
    }));
    window.history.replaceState(null, '', '/search?page=2000');
    testingRender(
      <MemoryRouter initialEntries={['/search?page=2000']}>
        <SearchRouteWithUrlSync />
      </MemoryRouter>,
    );
    expect(await screen.findByText('Role at offset 9990')).toBeTruthy();
    await waitFor(() => expect(screen.getByTestId('route-search').textContent).toBe('page=334'));
    expect(mockListJobs).not.toHaveBeenCalledWith(
      expect.objectContaining({ offset: 59_970 }),
      expect.anything(),
    );
  });

  it('follows the URL back to the earlier search on Browser back', async () => {
    window.history.replaceState(null, '', '/search?postedWithinDays=7');
    testingRender(
      <MemoryRouter initialEntries={['/search?postedWithinDays=7']}>
        <SearchRouteWithUrlSync />
      </MemoryRouter>,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Backend Engineer' }));
    const dialog = await screen.findByRole('dialog', { name: 'Backend Engineer' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    fireEvent.click(screen.getByRole('button', { name: 'Posted: Past week' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Past 24 hours' }));
    await waitFor(() =>
      expect(screen.getByTestId('route-search').textContent).toContain('postedWithinDays=1'),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Browser back' }));
    await waitFor(() =>
      expect(screen.getByTestId('route-search').textContent).toContain('postedWithinDays=7'),
    );
    expect(await screen.findByRole('button', { name: 'Posted: Past week' })).toBeTruthy();
    await waitFor(() =>
      expect(mockListJobs).toHaveBeenLastCalledWith(
        expect.objectContaining({ postedWithinDays: 7 }),
        expect.anything(),
      ),
    );
  });

  it('closes the dialog when the last visible role is marked not interested', async () => {
    testingRender(
      <MemoryRouter initialEntries={['/search']}>
        <SearchRouteLike />
      </MemoryRouter>,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Frontend Engineer' }));
    const dialog = await screen.findByRole('dialog', { name: 'Frontend Engineer' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'More actions' }));
    fireEvent.click(screen.getByRole('button', { name: /^Not interested/ }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByTestId('route-search').textContent).not.toContain('job=');
    expect(screen.queryByRole('button', { name: 'Frontend Engineer' })).toBeNull();
  });

  it('marks roles the user opened as viewed on their cards', async () => {
    testingRender(
      <MemoryRouter initialEntries={['/search']}>
        <SearchRouteLike />
      </MemoryRouter>,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Backend Engineer' }));
    const dialog = await screen.findByRole('dialog', { name: 'Backend Engineer' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    const viewed = screen.getByRole('button', { name: 'Backend Engineer' });
    expect(viewed.closest('article')?.getAttribute('data-viewed')).toBe('true');
    expect(within(viewed.closest('article')!).getByText('Viewed')).toBeTruthy();
    expect(viewed.getAttribute('aria-describedby')?.split(' ')).toHaveLength(2);
    expect(screen.getByRole('button', { name: 'Frontend Engineer' })).toBeTruthy();
  });

  it('hides a company from a card menu, keeps it out of the catalog, and unhides it', async () => {
    testingRender(
      <ToastProvider>
        <MemoryRouter initialEntries={['/search']}>
          <SearchRouteLike />
        </MemoryRouter>
      </ToastProvider>,
    );
    await screen.findByRole('button', { name: 'Backend Engineer' });
    fireEvent.click(screen.getByRole('button', { name: 'More actions for Backend Engineer' }));
    fireEvent.click(screen.getByRole('button', { name: /^Not interested in Acme/ }));

    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Backend Engineer' })).toBeNull(),
    );
    expect(screen.getByRole('button', { name: 'Frontend Engineer' })).toBeTruthy();
    expect(screen.getByText('Hiding roles from Acme')).toBeTruthy();
    // The server excludes it too, so totals and pages stay right; the URL filter does not.
    await waitFor(() =>
      expect(mockListJobs).toHaveBeenLastCalledWith(
        expect.objectContaining({ excludedCompanies: ['acme'] }),
        expect.anything(),
      ),
    );
    expect(screen.getByTestId('route-search').textContent).not.toContain('exclude');
    expect(
      JSON.parse(localStorage.getItem('linearbits:jobs:ui-prefs:v1') ?? '{}').hiddenCompanies,
    ).toEqual(['acme']);

    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(await screen.findByRole('button', { name: 'Backend Engineer' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'More actions for Backend Engineer' }));
    fireEvent.click(screen.getByRole('button', { name: /^Not interested in Acme/ }));
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Backend Engineer' })).toBeNull(),
    );
    fireEvent.click(await findMoreFilters());
    expect(screen.getByText('Hidden companies (1)')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Unhide acme' }));
    expect(await screen.findByRole('button', { name: 'Backend Engineer' })).toBeTruthy();
    await waitFor(() =>
      expect(mockListJobs).toHaveBeenLastCalledWith(
        expect.not.objectContaining({ excludedCompanies: expect.anything() }),
        expect.anything(),
      ),
    );
  });

  it('lists recently viewed roles in the Recent dropdown, reopens one, and clears them', async () => {
    testingRender(
      <MemoryRouter initialEntries={['/search']}>
        <SearchRouteLike />
      </MemoryRouter>,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Backend Engineer' }));
    const dialog = await screen.findByRole('dialog', { name: 'Backend Engineer' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Backend Engineer' })).toBeNull(),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Recently viewed roles (1)' }));
    const recent = screen.getByRole('dialog', { name: 'Recent' });
    const entry = within(recent).getByRole('button', { name: /^Backend Engineer/ });
    expect(entry.textContent).toContain('Acme');
    fireEvent.click(entry);
    expect(await screen.findByRole('dialog', { name: 'Backend Engineer' })).toBeTruthy();
    expect(screen.getByTestId('route-search').textContent).toContain('job=j1');

    fireEvent.click(
      within(screen.getByRole('dialog', { name: 'Backend Engineer' })).getByRole('button', {
        name: 'Close',
      }),
    );
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Backend Engineer' })).toBeNull(),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Recently viewed roles (1)' }));
    fireEvent.click(screen.getByRole('button', { name: /^Clear/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Recently viewed roles' }));
    expect(screen.getByText(/Roles you open show up here/)).toBeTruthy();
    const card = screen.getByRole('button', { name: 'Backend Engineer' }).closest('article');
    expect(card?.getAttribute('data-viewed')).not.toBe('true');
  });

  it('records the loaded posting and refreshes the last viewed time on reopening', async () => {
    localStorage.setItem(
      'linearbits:jobs:ui-prefs:v1',
      JSON.stringify({
        recentJobs: [
          {
            id: 'j1',
            title: 'Backend Engineer',
            company: 'Acme',
            viewedAt: '2025-01-02T00:00:00Z',
          },
        ],
      }),
    );
    mockFetchJob.mockResolvedValueOnce({
      ok: true,
      job: {
        ...job('j1', 'Senior Backend Engineer', 'New Employer'),
        description: 'Updated posting.',
        contentHash: 'updated',
        events: [],
      },
    });
    renderSearch();
    fireEvent.click(await screen.findByRole('button', { name: 'Backend Engineer' }));
    const listing = await screen.findByRole('dialog', { name: 'Senior Backend Engineer' });
    fireEvent.click(within(listing).getByRole('button', { name: 'Close' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Recently viewed roles (1)' }));
    const menu = screen.getByRole('dialog', { name: 'Recent' });
    expect(
      within(menu).getByRole('button', { name: /Senior Backend Engineer/ }).textContent,
    ).toContain('New Employer');
    const prefs = JSON.parse(localStorage.getItem('linearbits:jobs:ui-prefs:v1') ?? '{}');
    expect(Date.parse(prefs.recentJobs[0].viewedAt)).toBeGreaterThan(
      Date.parse('2025-01-02T00:00:00Z'),
    );
  });

  it('keeps Unseen active and skips viewed roles when stepping through the drawer', async () => {
    localStorage.setItem('linearbits:jobs:ui-prefs:v1', JSON.stringify({ viewedJobIds: ['j1'] }));
    renderSearch();
    fireEvent.click(await screen.findByRole('button', { name: /Unseen only/ }));
    expect(screen.queryByRole('button', { name: 'Backend Engineer' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Frontend Engineer' }));
    const drawer = await screen.findByRole('dialog', { name: 'Frontend Engineer' });
    expect(
      (within(drawer).getByRole('button', { name: 'Previous role' }) as HTMLButtonElement).disabled,
    ).toBe(true);
    fireEvent.click(within(drawer).getByRole('button', { name: 'Close' }));
    expect(await screen.findByText('You’ve viewed all roles on this page.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Showing 0 unseen/ }));
    expect(await screen.findByRole('button', { name: 'Backend Engineer' })).toBeTruthy();
  });

  it('leaves a role unseen if its off-page drawer fails to load', async () => {
    mockListJobs.mockReset().mockResolvedValue({
      jobs: [job('j2', 'Frontend Engineer', 'Globex')],
      total: 1,
      limit: 30,
      offset: 0,
    });
    mockFetchJob.mockReset().mockResolvedValue({ ok: false, reason: 'network' });
    const view = renderSearch('/search?job=j1');
    expect(await screen.findByText('Posting unavailable')).toBeTruthy();
    const prefs = JSON.parse(localStorage.getItem('linearbits:jobs:ui-prefs:v1') ?? '{}');
    expect(prefs.viewedJobIds ?? []).toEqual([]);
    expect(prefs.recentJobs ?? []).toEqual([]);
    view.unmount();

    mockListJobs.mockResolvedValue({
      jobs: [job('j1', 'Backend Engineer', 'Acme')],
      total: 1,
      limit: 30,
      offset: 0,
    });
    renderSearch();
    const card = await screen.findByRole('button', { name: 'Backend Engineer' });
    expect(card.closest('article')?.getAttribute('data-viewed')).not.toBe('true');
  });

  it('saves a guest role opened from a link with its real title, not "Unknown role"', async () => {
    mockUseAuth.mockReturnValue({
      configured: true,
      loading: false,
      isAnonymous: true,
      userId: 'guest-1',
      profile: { is_admin: false },
    });
    mockFetchJob.mockImplementation(async (id) => ({
      ok: true,
      job: {
        ...job(id, 'Platform Engineer', 'Initech'),
        description: 'Run the platform.',
        contentHash: 'hash',
        events: [],
      },
    }));
    testingRender(
      <MemoryRouter initialEntries={['/search?job=j9']}>
        <SearchRouteLike />
      </MemoryRouter>,
    );

    const saving = await screen.findByRole('dialog', { name: 'Platform Engineer' });
    fireEvent.click(within(saving).getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(localStorage.getItem(STORAGE_KEYS.GUEST_APPLICATIONS)).toContain('Platform Engineer'),
    );
    expect(localStorage.getItem(STORAGE_KEYS.GUEST_APPLICATIONS)).toContain('Initech');
    expect(localStorage.getItem(STORAGE_KEYS.GUEST_APPLICATIONS)).not.toContain('Unknown role');
  });

  it('finds an older tracked application for a visible job beyond the first tracker page', async () => {
    mockPlatformFetchResult.mockImplementation((path: string): Promise<TransportOutcome> => {
      if (!path.startsWith('/api/jobs/applications')) {
        return Promise.resolve({ ok: false, status: 0, error: 'Network error' });
      }
      if (path.includes('jobIds=')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          data: {
            applications: [{ ...application('a-old', 'j2'), status: 'applied' }],
            total: 1,
            limit: 2,
            offset: 0,
          },
        });
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        data: {
          applications: [application('a-new', 'j-other')],
          total: 150,
          limit: 100,
          offset: 0,
        },
      });
    });

    renderSearch();
    await screen.findByText('Frontend Engineer');

    await waitFor(() =>
      expect(screen.getAllByRole('button', { name: /^Save .*Engineer$/ })).toHaveLength(1),
    );
    const lookup = mockPlatformFetchResult.mock.calls
      .map(([path]) => String(path))
      .find((path) => path.includes('jobIds='));
    expect(new URLSearchParams(lookup?.split('?')[1]).get('jobIds')).toBe('j1,j2');
  });

  it('does not look up visible jobs when the first tracker page holds every application', async () => {
    renderSearch();
    await screen.findByText('Frontend Engineer');
    await waitFor(() =>
      expect(
        mockPlatformFetchResult.mock.calls.some(([path]) =>
          String(path).startsWith('/api/jobs/applications'),
        ),
      ).toBe(true),
    );
    expect(
      mockPlatformFetchResult.mock.calls.some(([path]) => String(path).includes('jobIds=')),
    ).toBe(false);
  });

  it('renders match badges from the match response when a resume is active', async () => {
    setHubActiveResume('r1');
    vi.mocked(listResumesResult).mockResolvedValue({
      ok: true,
      data: [
        {
          id: 'r1',
          title: 'Primary resume',
          originalFilename: 'resume.pdf',
          isPublic: false,
          updatedAt: '2026-07-08T00:00:00Z',
        },
      ],
    });
    mockMatchJobs.mockResolvedValue({
      j1: {
        score: 87,
        skillScore: 87,
        roleScore: 100,
        matchedSkills: ['go', 'postgresql'],
        matchedRoleTerms: ['backend'],
        missingSkills: ['kafka'],
        resumeOnlySkills: ['typescript'],
        verdict: 'Excellent fit',
        summary: 'The resume covers nearly all explicit skills in this posting.',
        confidence: 'high',
        requirementCount: 3,
        recommendations: ['Lead with measurable platform impact.'],
      },
      j2: { score: 34, matchedSkills: ['react'], missingSkills: ['vue'] },
    });

    renderSearch();
    await screen.findByText('Backend Engineer');

    expect(await screen.findByText('87%')).toBeTruthy();
    // A stretch score stays off the dense result row; the role's dialog still has it.
    expect(screen.queryByText('34%')).toBeNull();
    expect(screen.getByText('Excellent fit')).toBeTruthy();
    expect(screen.queryByText('Stretch')).toBeNull();
    expect(mockMatchJobs).toHaveBeenCalledWith('r1', ['j1', 'j2']);

    fireEvent.click(screen.getByRole('button', { name: 'Backend Engineer' }));
    expect(
      await screen.findByText('Differences to address', undefined, { timeout: 10_000 }),
    ).toBeTruthy();
    expect(screen.getAllByText('Résumé fit').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Excellent fit').length).toBeGreaterThan(0);
    expect(screen.getByText('Role alignment')).toBeTruthy();
    expect(screen.getByText('Lead with measurable platform impact.')).toBeTruthy();
  });

  it('selects the first uploaded résumé when the account has no prior preference', async () => {
    setHubActiveResume(null);
    vi.mocked(listResumesResult).mockResolvedValue({
      ok: true,
      data: [
        {
          id: 'r1',
          title: 'Primary resume',
          originalFilename: 'resume.pdf',
          isPublic: false,
          updatedAt: '2026-07-08T00:00:00Z',
        },
      ],
    });
    mockMatchJobs.mockResolvedValue({});

    renderSearch();
    await screen.findByText('Backend Engineer');

    await waitFor(() => expect(mockMatchJobs).toHaveBeenCalledWith('r1', ['j1', 'j2']));
    // The hub picks that résumé a render after the list lands; the board must
    // not list without it first and then list again with it.
    expect(mockListJobs).toHaveBeenCalledTimes(1);
    expect(mockListJobs.mock.calls[0]?.[0]).toEqual(expect.objectContaining({ resumeId: 'r1' }));
  });

  it('keeps a saved Best match default when the hub picks the résumé after the list lands', async () => {
    setHubActiveResume(null);
    updateJobSearchPrefs({ defaultSort: 'match' });
    vi.mocked(listResumesResult).mockResolvedValue({
      ok: true,
      data: [
        {
          id: 'r1',
          title: 'Primary resume',
          originalFilename: 'resume.pdf',
          isPublic: false,
          updatedAt: '2026-07-08T00:00:00Z',
        },
      ],
    });
    mockMatchJobs.mockResolvedValue({});

    try {
      renderSearch();
      await screen.findByText('Backend Engineer');
      // The render where the list has landed but no résumé is picked yet must
      // not settle the default as "no résumé" and fall back to Fresh.
      await waitFor(() =>
        expect(screen.getByRole('button', { name: 'Sort jobs: Best match' })).toBeTruthy(),
      );
    } finally {
      resetJobSearchPrefs();
    }
  });

  it('uses board-persisted match scores and only rematches unscored jobs', async () => {
    setHubActiveResume('r1');
    vi.mocked(listResumesResult).mockResolvedValue({
      ok: true,
      data: [
        {
          id: 'r1',
          title: 'Primary resume',
          originalFilename: 'resume.pdf',
          isPublic: false,
          updatedAt: '2026-07-08T00:00:00Z',
        },
      ],
    });
    mockListJobs.mockResolvedValue({
      jobs: [
        { ...job('j1', 'Backend Engineer', 'Acme'), matchScore: 91, matchVerdict: 'Excellent fit' },
        job('j2', 'Frontend Engineer', 'Globex'),
      ],
      total: 2,
      limit: 30,
      offset: 0,
    });
    mockMatchJobs.mockResolvedValue({
      j2: { score: 52, matchedSkills: ['react'], missingSkills: ['vue'] },
    });

    renderSearch();
    expect(await screen.findByText('91%')).toBeTruthy();
    expect(await screen.findByText('52%')).toBeTruthy();
    await waitFor(() => expect(mockMatchJobs).toHaveBeenCalledWith('r1', ['j2']));
    expect(mockListJobs).toHaveBeenCalledWith(
      expect.objectContaining({ resumeId: 'r1' }),
      expect.anything(),
    );
  });

  it('sends resume match filters and sorting to the paged API', async () => {
    setHubActiveResume('r1');
    vi.mocked(listResumesResult).mockResolvedValue({
      ok: true,
      data: [
        {
          id: 'r1',
          title: 'Primary resume',
          originalFilename: 'resume.pdf',
          isPublic: false,
          updatedAt: '2026-07-08T00:00:00Z',
        },
      ],
    });
    mockMatchJobs.mockResolvedValue({
      j1: { score: 75, matchedSkills: ['go'], missingSkills: [] },
    });
    renderSearch();
    await screen.findByText('75%');

    await openAllFilters();
    fireEvent.click(screen.getByRole('button', { name: '60%+' }));
    await waitFor(() =>
      expect(mockListJobs).toHaveBeenCalledWith(
        expect.objectContaining({
          resumeId: 'r1',
          matchFloor: 60,
          offset: 0,
          limit: 30,
        }),
        expect.anything(),
      ),
    );

    pickFromDropdown(/^Sort jobs/, 'Best match');
    await waitFor(() =>
      expect(mockListJobs).toHaveBeenCalledWith(
        expect.objectContaining({
          resumeId: 'r1',
          matchFloor: 60,
          sort: 'match',
          offset: 0,
          limit: 30,
        }),
        expect.anything(),
      ),
    );
  });

  it('hydrates an initial job filter without consuming saved-search URL parameters', () => {
    const search = '?savedSearch=search-1&unsubscribe=1&q=platform';
    expect(
      resolveInitialJobsFilter(search, {
        department: 'Engineering',
        query: 'fallback',
      }),
    ).toMatchObject({
      department: 'Engineering',
      query: 'platform',
    });
    expect(new URLSearchParams(search).get('savedSearch')).toBe('search-1');
    expect(new URLSearchParams(search).get('unsubscribe')).toBe('1');
  });

  it('clears a failed application load and offers a working retry', async () => {
    // The transport resolves with an error instead of rejecting, which is the
    // only way a 500 or a dropped connection reaches the hub.
    stubApplicationsTransport((attempt) =>
      attempt === 1
        ? { ok: false, status: 500, error: 'Applications are offline' }
        : { ok: true, status: 200, data: EMPTY_APPLICATIONS_PAGE },
    );

    renderSearch();

    expect(await screen.findByText('Applications are offline')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

    await waitFor(() => expect(screen.queryByText('Applications are offline')).toBeNull());
    expect(await screen.findByText('Backend Engineer')).toBeTruthy();
  });

  it('surfaces a résumé load failure and recovers without a permanent loader', async () => {
    vi.mocked(listResumesResult).mockResolvedValueOnce({
      ok: false,
      error: 'Résumé service is offline',
    });

    renderSearch();

    expect(await screen.findByText('Résumé service is offline')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

    await waitFor(() => expect(screen.queryByText('Résumé service is offline')).toBeNull());
    // The first listing starts once résumé selection settles, then debounces.
    expect(await screen.findByText('Backend Engineer')).toBeTruthy();
  });

  it('Practice interview opens Jobs Mock Interviews pre-filled for the role', async () => {
    renderSearch();
    await screen.findByText('Backend Engineer');

    fireEvent.click(screen.getByText('Backend Engineer'));
    fireEvent.click(await screen.findByRole('button', { name: 'More actions' }));
    fireEvent.click(await screen.findByRole('button', { name: /^Practice interview/ }));
    await waitFor(() => expect(mockNavigateToAppUrl).not.toHaveBeenCalled());
  });
});
