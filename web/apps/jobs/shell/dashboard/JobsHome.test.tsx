/**
 * @vitest-environment happy-dom
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Application, JobSummary } from '@jobs/lib/types/jobTypes';
import { SiteConfigContext, useSiteConfig } from '@/platform/config/siteConfigContext';

vi.mock('@jobs/shell/pipeline/useSchedulingAvailable', () => ({
  useSchedulingAvailable: () => true,
}));

const toastPush = vi.hoisted(() => vi.fn());
vi.mock('@linearbits/shared/ui/toast', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useToast: () => ({ push: toastPush }),
}));

const auth = vi.hoisted(() => ({
  loading: false,
  isAnonymous: false,
  impersonating: false,
  userId: 'u1',
  identityEpoch: 1,
}));

vi.mock('@jobs/shell/onboarding/onboardingApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@jobs/shell/onboarding/onboardingApi')>()),
  getSetupStatus: vi.fn(() => new Promise(() => {})),
}));
vi.mock('@jobs/shell/jobs/data/featuresApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@jobs/shell/jobs/data/featuresApi')>()),
  getDailyBattlePlan: vi.fn().mockResolvedValue(null),
}));
vi.mock('@/platform/session/authContext', () => ({
  useAuth: () => ({
    configured: true,
    loading: auth.loading,
    userId: auth.isAnonymous ? null : auth.userId,
    profile: auth.isAnonymous ? null : { id: auth.userId },
    identityEpoch: auth.identityEpoch,
    isAnonymous: auth.isAnonymous,
    impersonating: auth.impersonating,
  }),
}));
vi.mock('@/hooks/useEntitlements', () => ({
  useEntitlements: () => ({ can: () => false }),
}));
const openAuthDialog = vi.hoisted(() => vi.fn());
vi.mock('@/platform/session/authDialogStore', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/platform/session/authDialogStore')>()),
  openAuthDialog,
}));
vi.mock('@/store/workspace', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/store/workspace')>()),
  useWorkspaceNavigation: () => ({ openProblem: vi.fn(), enterLearn: vi.fn() }),
}));
vi.mock('@jobs/hooks/useGuestMigrationRefresh', () => ({ useGuestMigrationRefresh: () => {} }));
vi.mock('@jobs/shell/pipeline', () => ({
  useInboxUnread: () => (auth.isAnonymous || auth.impersonating ? 0 : 2),
}));
vi.mock('@jobs/shell/jobs/data/jobsApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@jobs/shell/jobs/data/jobsApi')>()),
  fetchApplicationsPage: vi.fn(),
  listApplicationsStrict: vi.fn(),
  listFollowUps: vi.fn(),
  listSavedSearchesStrict: vi.fn(),
  getMatchCount: vi.fn(),
  listResumeMatches: vi.fn(),
  suggestJobSearch: vi.fn(),
  updateWeeklyGoal: vi.fn().mockResolvedValue({ ok: true, data: { weeklyGoal: 2 } }),
}));
vi.mock('@jobs/shell/hub/auto-apply/autoApplyApi', () => ({ listInterviewEvents: vi.fn() }));
vi.mock('@jobs/shell/resumes/data/resumesApi', () => ({ listResumesResult: vi.fn() }));
vi.mock('@jobs/shell/pipeline/inbox/mailActionsApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@jobs/shell/pipeline/inbox/mailActionsApi')>()),
  getMailCounts: vi.fn(),
}));
const discover = vi.hoisted(() => ({
  value: null as null | import('./useHomeDiscover').HomeDiscoverData,
}));
vi.mock('./useHomeDiscover', () => ({
  useHomeDiscover: () =>
    discover.value ?? {
      stats: null,
      newest: { status: 'ready', data: [] },
      companies: { status: 'ready', data: { items: [], total: 0 } },
      matches: {},
      savedJobIds: new Set<string>(),
      saveRole: null,
      retry: () => {},
    },
}));
vi.mock('@jobs/shell/hub/job-search/nearbyLocation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@jobs/shell/hub/job-search/nearbyLocation')>()),
  searchLocations: vi.fn().mockResolvedValue([]),
}));

import {
  fetchApplicationsPage,
  getMatchCount,
  listApplicationsStrict,
  listFollowUps,
  listResumeMatches,
  listSavedSearchesStrict,
  suggestJobSearch,
  updateWeeklyGoal,
} from '@jobs/shell/jobs/data/jobsApi';
import { listInterviewEvents } from '@jobs/shell/hub/auto-apply/autoApplyApi';
import { listResumesResult } from '@jobs/shell/resumes/data/resumesApi';
import { EMPTY_MAIL_COUNTS, getMailCounts } from '@jobs/shell/pipeline/inbox/mailActionsApi';
import { clearGuestApplications, createGuestApplication } from '@jobs/store/guestPersistence';
import { STRONG_FIT_SCORE } from '@jobs/shell/jobs/data/fitThresholds';
import { JobsHome } from './JobsHome';

function Where() {
  const { pathname, search } = useLocation();
  return <p data-testid="where">{`${pathname}${search}`}</p>;
}

function homeTree() {
  return (
    <MemoryRouter initialEntries={['/']}>
      <Routes>
        <Route path="/" element={<JobsHome />} />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>
  );
}

function renderHome() {
  return render(homeTree());
}

function HomeWithFlags({ flags }: { flags: Record<string, boolean> }) {
  const context = useSiteConfig();
  return (
    <SiteConfigContext.Provider
      value={{ ...context, config: { ...context.config, featureFlags: flags } }}
    >
      {homeTree()}
    </SiteConfigContext.Provider>
  );
}

/** Opens the "Needs attention" pill and returns its popover. */
async function openNeedsAttention(name: RegExp = /^Needs attention: \d+ items?$/) {
  fireEvent.click(await screen.findByRole('button', { name }));
  return screen.getByRole('dialog', { name: 'Needs attention' });
}

/** Opens the Customize dropdown and returns its card list. */
function openCustomize() {
  fireEvent.click(screen.getByRole('button', { name: /^Customize Home/ }));
  return screen.getByRole('list', { name: 'Home cards' });
}

const roleJob = {
  id: 'j9',
  title: 'Senior Go Engineer',
  companyName: 'Acme',
  roleCategory: 'backend',
} as JobSummary;

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  discover.value = null;
  auth.loading = false;
  auth.isAnonymous = false;
  auth.impersonating = false;
  auth.userId = 'u1';
  auth.identityEpoch = 1;
  vi.mocked(fetchApplicationsPage).mockResolvedValue({
    applications: [],
    total: 5,
    limit: 4,
    offset: 0,
    counts: {
      total: 6,
      saved: 2,
      applied: 2,
      interviewing: 1,
      offer: 0,
      rejected: 1,
      withdrawn: 0,
      appliedLast7: 0,
      appliedLast30: 0,
    },
  });
  vi.mocked(listApplicationsStrict).mockResolvedValue({
    applications: [],
    total: 0,
    limit: 100,
    offset: 0,
  });
  vi.mocked(listFollowUps).mockResolvedValue([]);
  vi.mocked(listSavedSearchesStrict).mockResolvedValue([
    {
      id: 's1',
      name: 'Remote Go',
      filter: {},
      matchFloor: 0,
      channels: [],
      cadence: 'daily',
      timezone: 'UTC',
      dailyCap: 10,
      cursorAt: '',
      active: true,
      hitCount: 4,
      lastAlertAt: new Date().toISOString(),
      createdAt: '',
      updatedAt: '',
    },
  ]);
  vi.mocked(listInterviewEvents).mockResolvedValue([
    {
      id: 'i1',
      threadId: 't1',
      status: 'scheduled',
      title: 'Platform onsite',
      counterpart: 'Acme',
      summary: '',
      confidence: 1,
      startsAt: '2099-01-01T15:00:00Z',
      createdAt: '',
      updatedAt: '',
    },
  ]);
  vi.mocked(listResumesResult).mockResolvedValue({
    ok: true,
    data: [
      {
        id: 'r1',
        title: 'Backend CV',
        originalFilename: 'cv.pdf',
        isPublic: false,
        parseStatus: 'ready',
        updatedAt: '',
      },
    ],
  });
  vi.mocked(getMatchCount).mockResolvedValue({ resumeId: 'r1', minScore: 65, count: 12 });
  vi.mocked(listResumeMatches).mockResolvedValue({
    resumeId: 'r1',
    scoring: 'ready',
    matches: [{ job: roleJob, match: { score: 91, matchedSkills: [], missingSkills: [] } }],
  });
  vi.mocked(suggestJobSearch).mockResolvedValue([]);
  vi.mocked(getMailCounts).mockReset().mockResolvedValue(EMPTY_MAIL_COUNTS);
});

describe('JobsHome', () => {
  it('clears the previous account’s cards before loading another account', async () => {
    let resolveOld: (value: Awaited<ReturnType<typeof fetchApplicationsPage>>) => void = () => {};
    vi.mocked(fetchApplicationsPage)
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveOld = resolve;
          }),
      )
      .mockResolvedValueOnce({
        applications: [],
        total: 0,
        limit: 4,
        offset: 0,
        counts: {
          total: 0,
          saved: 0,
          applied: 0,
          interviewing: 0,
          offer: 0,
          rejected: 0,
          withdrawn: 0,
          appliedLast7: 0,
          appliedLast30: 0,
        },
      });
    const view = renderHome();
    await waitFor(() => expect(fetchApplicationsPage).toHaveBeenCalledTimes(1));
    auth.userId = 'u2';
    auth.identityEpoch = 2;
    view.rerender(homeTree());
    const pipeline = screen.getByRole('region', { name: 'Job tracker' });
    const activeLabel = await within(pipeline).findByText('active applications');
    expect(activeLabel.previousElementSibling?.textContent).toBe('0');
    await act(async () => {
      resolveOld({
        applications: [],
        total: 5,
        limit: 4,
        offset: 0,
        counts: {
          total: 5,
          saved: 5,
          applied: 0,
          interviewing: 0,
          offer: 0,
          rejected: 0,
          withdrawn: 0,
          appliedLast7: 0,
          appliedLast30: 0,
        },
      });
    });
    expect(activeLabel.previousElementSibling?.textContent).toBe('0');
  });

  it('hides unavailable destinations and skips disabled workspace requests', async () => {
    render(
      <HomeWithFlags
        flags={{
          learn: false,
          interview: false,
          jobs_resumes: false,
          jobs_inbox: false,
          jobs_interviews: false,
        }}
      />,
    );
    expect(await screen.findByText('Remote Go')).toBeTruthy();
    expect(listResumesResult).not.toHaveBeenCalled();
    expect(listInterviewEvents).not.toHaveBeenCalled();
    expect(getMailCounts).not.toHaveBeenCalled();
    expect(screen.queryByText('Get interview-ready')).toBeNull();
    const menu = openCustomize();
    expect(within(menu).queryByText('Upcoming interviews')).toBeNull();
    expect(within(menu).queryByText('Résumé & top matches')).toBeNull();
    expect(within(menu).queryByText('Get interview-ready')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Browse quick searches and roles' }));
    expect(screen.queryByText('Top matches')).toBeNull();
  });

  it('keeps interviews accessible in Jobs when only interview rooms are available for prep', async () => {
    render(<HomeWithFlags flags={{ learn: false, interview: true, jobs_interviews: true }} />);
    const view = await screen.findByRole('link', { name: 'View Platform onsite' });
    expect(view.getAttribute('href')).toBe('/jobs/pipeline/interviews');
    expect(screen.queryByText('Practice problems')).toBeNull();
    expect(screen.queryByText('Certifications')).toBeNull();
    expect(screen.getByRole('link', { name: /Interview rooms/ })).toBeTruthy();
  });

  it('shows the next steps, pipeline, alerts, interviews, and résumé fit', async () => {
    renderHome();
    const next = await openNeedsAttention(/^Needs attention: 3 items$/);
    expect(within(next).getAllByRole('link')).toHaveLength(3);
    expect(within(next).getByText('2 unread messages')).toBeTruthy();

    const pipeline = screen.getByRole('region', { name: 'Job tracker' });
    expect(await within(pipeline).findByText('5')).toBeTruthy();

    const alerts = screen.getByRole('region', { name: 'Saved-search matches' });
    expect(
      (await within(alerts).findByRole('link', { name: /Remote Go/ })).getAttribute('href'),
    ).toBe('/jobs/search?savedSearch=s1');

    const interviews = screen.getByRole('region', { name: 'Upcoming interviews' });
    expect(await within(interviews).findByText('Platform onsite')).toBeTruthy();
    expect(
      within(interviews)
        .getByRole('link', { name: /^Practice for / })
        .getAttribute('href'),
    ).toBe('/learn/problems');

    const resume = screen.getByRole('region', { name: 'Résumé & top matches' });
    expect(await within(resume).findByText('12')).toBeTruthy();
    expect(within(resume).getByRole('img', { name: 'Machine learning' })).toBeTruthy();
    expect(
      within(resume)
        .getByRole('link', { name: /Senior Go Engineer/ })
        .getAttribute('href'),
    ).toBe('/jobs/search?job=j9');
  });

  it('removes a past interview and its preparation action when the tab becomes visible', async () => {
    const start = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(start);
    vi.mocked(listInterviewEvents).mockResolvedValue([
      {
        id: 'soon',
        threadId: 't-soon',
        status: 'scheduled',
        title: 'Platform onsite',
        counterpart: 'Acme',
        summary: '',
        confidence: 1,
        startsAt: new Date(start + 30 * 60_000).toISOString(),
        createdAt: '',
        updatedAt: '',
      },
    ]);
    try {
      renderHome();
      const interviews = screen.getByRole('region', { name: 'Upcoming interviews' });
      expect(await within(interviews).findByText('Platform onsite')).toBeTruthy();
      await waitFor(() =>
        expect(screen.getByRole('button', { name: /^Needs attention: 3 items$/ })).toBeTruthy(),
      );
      const next = await openNeedsAttention();
      expect(within(next).getByText('Get ready for Acme')).toBeTruthy();

      clock.mockReturnValue(start + 31 * 60_000);
      act(() => document.dispatchEvent(new Event('visibilitychange')));
      expect(within(interviews).queryByText('Platform onsite')).toBeNull();
      expect(within(next).queryByText('Get ready for Acme')).toBeNull();
    } finally {
      clock.mockRestore();
    }
  });

  it('refreshes older Home data on tab return while keeping cards visible', async () => {
    const start = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(start);
    try {
      renderHome();
      const pipeline = screen.getByRole('region', { name: 'Job tracker' });
      const activeCount = () =>
        within(pipeline).getByText('active applications').previousElementSibling?.textContent;
      await waitFor(() => expect(activeCount()).toBe('5'));

      let finishRefresh!: () => void;
      vi.mocked(fetchApplicationsPage).mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishRefresh = () =>
              resolve({
                applications: [],
                total: 2,
                limit: 4,
                offset: 0,
                counts: {
                  total: 2,
                  saved: 0,
                  applied: 2,
                  interviewing: 0,
                  offer: 0,
                  rejected: 0,
                  withdrawn: 0,
                  appliedLast7: 0,
                  appliedLast30: 0,
                },
              });
          }),
      );
      clock.mockReturnValue(start + 5 * 60_000 + 1);
      act(() => document.dispatchEvent(new Event('visibilitychange')));
      await waitFor(() => expect(fetchApplicationsPage).toHaveBeenCalledTimes(2));
      expect(activeCount()).toBe('5');
      expect(within(pipeline).queryByLabelText('Loading')).toBeNull();

      await act(async () => finishRefresh());
      await waitFor(() => expect(activeCount()).toBe('2'));

      vi.mocked(fetchApplicationsPage).mockRejectedValueOnce(new Error('offline'));
      clock.mockReturnValue(start + 10 * 60_000 + 2);
      act(() => document.dispatchEvent(new Event('visibilitychange')));
      expect(
        await screen.findByText('Some cards could not refresh. Showing earlier data.'),
      ).toBeTruthy();
      expect(activeCount()).toBe('2');
      fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
      await waitFor(() =>
        expect(
          screen.queryByText('Some cards could not refresh. Showing earlier data.'),
        ).toBeNull(),
      );
    } finally {
      clock.mockRestore();
    }
  });

  it('keeps a failing card honest without blanking the others', async () => {
    vi.mocked(listSavedSearchesStrict).mockRejectedValue(new Error('offline'));
    renderHome();
    const alerts = screen.getByRole('region', { name: 'Saved-search matches' });
    expect(await within(alerts).findByText(/Couldn’t load this right now/)).toBeTruthy();
    const pipeline = screen.getByRole('region', { name: 'Job tracker' });
    expect(await within(pipeline).findByText('5')).toBeTruthy();
  });

  it('shows fast cards while résumé matching is still loading', async () => {
    vi.mocked(listResumesResult).mockReturnValueOnce(new Promise(() => {}));
    renderHome();
    const pipeline = screen.getByRole('region', { name: 'Job tracker' });
    expect(await within(pipeline).findByText('5')).toBeTruthy();
    const resume = screen.getByRole('region', { name: 'Résumé & top matches' });
    expect(within(resume).getByLabelText('Loading')).toBeTruthy();
    expect(
      within(screen.getByRole('region', { name: 'Saved-search matches' })).getByText('Remote Go'),
    ).toBeTruthy();
    // Tracker, alerts, and interviews have settled, so the pill shows its count.
    expect(
      await screen.findByRole('button', { name: /^Needs attention: \d+ items?$/ }),
    ).toBeTruthy();
  });

  it('never loads interview requests while an admin impersonates the member', async () => {
    auth.impersonating = true;
    renderHome();
    const interviews = screen.getByRole('region', { name: 'Upcoming interviews' });
    expect(await within(interviews).findByText('Private to the member')).toBeTruthy();
    expect(listInterviewEvents).not.toHaveBeenCalled();
    expect(getMailCounts).not.toHaveBeenCalled();
  });

  it('nudges about sent mail still waiting on replies', async () => {
    vi.mocked(getMailCounts).mockResolvedValue({ ...EMPTY_MAIL_COUNTS, awaiting: 2 });
    renderHome();
    await waitFor(() => expect(getMailCounts).toHaveBeenCalled());
    const next = await openNeedsAttention();
    const nudge = await within(next).findByRole('link', { name: /Waiting on 2 replies/ });
    expect(nudge.getAttribute('href')).toBe('/jobs/pipeline/inbox?folder=awaiting');
  });

  it('keeps a visitor’s Home quiet until a role is saved on the device', async () => {
    auth.isAnonymous = true;
    const view = renderHome();
    // One sign-in card; no counters, no Customize, no empty cards.
    const card = screen.getByRole('region', { name: 'Track jobs across devices' });
    const shortcuts = screen.getByRole('navigation', { name: 'Explore by role' });
    expect(within(shortcuts).getByRole('link', { name: 'Backend' }).getAttribute('href')).toBe(
      '/jobs/search?role=backend',
    );
    fireEvent.click(within(card).getByRole('button', { name: /Sign in/ }));
    expect(openAuthDialog).toHaveBeenCalledWith({ source: 'jobs-home-hero' });
    expect(screen.queryByRole('group', { name: 'Job search summary' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Customize Home/ })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Saved-search matches' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Job tracker' })).toBeNull();
    view.unmount();

    createGuestApplication({ ...roleJob, companySlug: 'acme' } as JobSummary);
    try {
      renderHome();
      const tracker = await screen.findByRole('region', { name: 'Job tracker' });
      expect(within(tracker).getByText('On this device')).toBeTruthy();
      expect(fetchApplicationsPage).not.toHaveBeenCalled();
    } finally {
      clearGuestApplications();
    }
  });

  it('links a recent tracker row to its card on the board, dated relatively', async () => {
    vi.mocked(fetchApplicationsPage).mockResolvedValue({
      applications: [
        {
          id: 'app-1',
          jobId: 'job-1',
          status: 'applied',
          notes: '',
          resumeId: null,
          resumeVariantId: null,
          jobTitle: 'Platform Engineer',
          jobCompany: 'Acme',
          job: null,
          appliedAt: null,
          createdAt: '',
          updatedAt: new Date(Date.now() - 2 * 3_600_000).toISOString(),
        },
      ],
      total: 1,
      limit: 4,
      offset: 0,
    });
    renderHome();
    const pipeline = screen.getByRole('region', { name: 'Job tracker' });
    const row = await within(pipeline).findByRole('link', { name: /Platform Engineer/ });
    expect(row.getAttribute('href')).toBe('/jobs/pipeline?app=app-1');
    expect(within(row).getByText('2h ago')).toBeTruthy();
  });

  it('charts applications sent per week against the weekly goal', async () => {
    const DAY = 86_400_000;
    const sent = (daysAgo: number, id: string) =>
      ({
        id,
        status: 'applied',
        appliedAt: new Date(Date.now() - daysAgo * DAY).toISOString(),
        updatedAt: new Date(Date.now() - daysAgo * DAY).toISOString(),
      }) as Application;
    const fullPage = Array.from({ length: 100 }, (_, index) => sent(1, `a${index}`));
    vi.mocked(listApplicationsStrict)
      .mockResolvedValueOnce({ applications: fullPage, total: 103, limit: 100, offset: 0 })
      .mockResolvedValueOnce({
        applications: [sent(1, 'b1'), sent(15, 'b2'), { ...sent(120, 'b3'), appliedAt: null }],
        total: 103,
        limit: 100,
        offset: 100,
      });
    localStorage.setItem('linearbits:jobs:ui-prefs:v1', JSON.stringify({ weeklyGoal: 3 }));
    renderHome();

    const pipeline = screen.getByRole('region', { name: 'Job tracker' });
    const weeks = await within(pipeline).findByRole('list', {
      name: 'Applications sent in each of the last 12 weeks',
    });
    expect(within(weeks).getAllByRole('listitem')).toHaveLength(12);
    expect(within(weeks).getByText('This week: 101 sent')).toBeTruthy();
    expect(within(pipeline).getByText('Goal 3')).toBeTruthy();
    expect(within(pipeline).getByText('1 of 12 weeks at goal')).toBeTruthy();
    const data = within(pipeline).getByText('View weekly counts').closest('details');
    if (!data) throw new Error('Missing weekly chart detail');
    data.open = true;
    const table = within(data).getByRole('table', {
      name: 'Weekly application totals and goal status',
    });
    expect(within(table).getAllByRole('row')).toHaveLength(13);
    expect(within(table).getByText('Goal met')).toBeTruthy();
    expect(listApplicationsStrict).toHaveBeenNthCalledWith(2, { limit: 100, offset: 100 });
    expect(listApplicationsStrict).toHaveBeenCalledTimes(2);
  });

  it('leaves the weekly chart out until something has been sent', async () => {
    renderHome();
    const pipeline = screen.getByRole('region', { name: 'Job tracker' });
    expect(await within(pipeline).findByText('active applications')).toBeTruthy();
    await waitFor(() => expect(listApplicationsStrict).toHaveBeenCalledTimes(1));
    expect(within(pipeline).queryByText('Applications per week')).toBeNull();
  });

  it('counts strong fits from the Strong fit verdict floor, the same as Insights', async () => {
    renderHome();
    const resume = screen.getByRole('region', { name: 'Résumé & top matches' });
    expect(await within(resume).findByText(`at ${STRONG_FIT_SCORE}%+`)).toBeTruthy();
    expect(getMatchCount).toHaveBeenCalledWith('r1', STRONG_FIT_SCORE);
    expect(STRONG_FIT_SCORE).toBe(65);
  });

  it('says so when a scored résumé has no strong matches yet', async () => {
    vi.mocked(listResumeMatches).mockResolvedValue({
      resumeId: 'r1',
      scoring: 'ready',
      matches: [],
    });
    renderHome();
    const resume = screen.getByRole('region', { name: 'Résumé & top matches' });
    expect(await within(resume).findByText('No strong matches yet')).toBeTruthy();
    expect(
      within(resume)
        .getByRole('link', { name: /Browse roles/ })
        .getAttribute('href'),
    ).toBe('/jobs/search');
  });

  it('says the matches did not load instead of "Scoring roles"', async () => {
    vi.mocked(listResumeMatches).mockResolvedValue(null);
    renderHome();
    const resume = screen.getByRole('region', { name: 'Résumé & top matches' });
    expect(await within(resume).findByText('Matches did not load')).toBeTruthy();
    expect(within(resume).queryByText('Scoring roles')).toBeNull();
    expect(within(resume).getByRole('button', { name: 'Try again' })).toBeTruthy();
  });

  it('preserves the current search when narrowing to the last day', () => {
    renderHome();
    fireEvent.change(screen.getByRole('combobox', { name: 'Role, stack, or company' }), {
      target: { value: 'Data engineer' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Remote' }));
    expect(screen.getByRole('link', { name: 'Last 24 hours' }).getAttribute('href')).toBe(
      '/jobs/search?q=Data+engineer&remote=true&postedWithinDays=1',
    );
  });

  it('searches with the typed role, remote, and goes straight to a picked company', async () => {
    renderHome();
    const box = screen.getByRole('combobox', { name: 'Role, stack, or company' });
    fireEvent.change(box, { target: { value: 'platform engineer' } });
    fireEvent.click(screen.getByRole('button', { name: 'Remote' }));
    fireEvent.click(screen.getByRole('button', { name: 'Search jobs' }));
    expect(screen.getByTestId('where').textContent).toBe(
      '/jobs/search?q=platform+engineer&remote=true',
    );
  });

  it('applies an exact company filter when a company suggestion is picked', async () => {
    vi.mocked(suggestJobSearch).mockResolvedValue([
      { kind: 'company', label: 'Acme Robotics', companySlug: 'acme-robotics' },
    ]);
    renderHome();
    const box = screen.getByRole('combobox', { name: 'Role, stack, or company' });
    fireEvent.focus(box);
    fireEvent.change(box, { target: { value: 'acme' } });
    const option = await screen.findByRole('option', { name: /Acme Robotics/ });
    fireEvent.pointerDown(option);
    expect(screen.getByTestId('where').textContent).toBe('/jobs/search?company=acme-robotics');
  });

  it('sums up the search in linked pills on the search card', async () => {
    renderHome();
    // The pills wait for real numbers: no "— active" placeholder first.
    const summary = await screen.findByRole('group', { name: 'Job search summary' });
    expect(within(summary).queryByText('—')).toBeNull();
    expect(
      (await within(summary).findByRole('link', { name: /^5\s*active$/ })).getAttribute('href'),
    ).toBe('/jobs/pipeline');
    expect(
      (await within(summary).findByRole('link', { name: /^1\s*interview$/ })).getAttribute('href'),
    ).toBe('/jobs/pipeline/interviews');
  });

  it('dismisses a next step and restores it from the same popover', async () => {
    renderHome();
    const next = await openNeedsAttention(/^Needs attention: 3 items$/);
    fireEvent.click(within(next).getByRole('button', { name: 'Dismiss 2 unread messages' }));
    expect(within(next).getAllByRole('link')).toHaveLength(2);
    expect(screen.getByRole('button', { name: 'Needs attention: 2 items' }).textContent).toContain(
      '2 to do',
    );
    fireEvent.click(within(next).getByRole('button', { name: 'Restore 1 dismissed' }));
    expect(within(next).getAllByRole('link')).toHaveLength(3);
  });

  it('folds quick searches, every tech role, and recent searches into one Browse dropdown', () => {
    localStorage.setItem(
      'linearbits:jobs:ui-prefs:v1',
      JSON.stringify({
        recentSearches: [{ query: 'rust', location: '', remote: true, savedAt: '' }],
      }),
    );
    renderHome();
    expect(screen.queryByRole('link', { name: 'QA & test' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Browse quick searches and roles' }));
    const browse = screen.getByRole('dialog', { name: 'Browse' });
    expect(within(browse).getByRole('link', { name: 'Remote only' }).getAttribute('href')).toBe(
      '/jobs/search?remote=true',
    );
    expect(within(browse).getByRole('link', { name: 'QA & test' }).getAttribute('href')).toBe(
      '/jobs/search?role=qa',
    );
    expect(
      within(within(browse).getByRole('group', { name: 'Recent searches' }))
        .getByRole('link', { name: 'rust · Remote' })
        .getAttribute('href'),
    ).toBe('/jobs/search?q=rust&remote=true');
    fireEvent.click(within(browse).getByRole('button', { name: 'Clear recent searches' }));
    fireEvent.click(screen.getByRole('button', { name: 'Browse quick searches and roles' }));
    expect(screen.queryByRole('group', { name: 'Recent searches' })).toBeNull();
  });

  it('caps the summary pills and folds the rest into a +N popover', async () => {
    renderHome();
    const summary = await screen.findByRole('group', { name: 'Job search summary' });
    await within(summary).findByRole('link', { name: /^5\s*active$/ });
    expect(within(summary).queryByRole('link', { name: /strong fits$/ })).toBeNull();
    fireEvent.click(within(summary).getByRole('button', { name: '2 more: Job search summary' }));
    expect(screen.getByRole('link', { name: /strong fits$/ })).toBeTruthy();
  });

  it('hides, reorders, and resets Home cards from Customize, and remembers it', async () => {
    const view = renderHome();
    const cardOrder = () =>
      screen
        .getAllByRole('region')
        .map((region) => region.getAttribute('aria-labelledby'))
        .filter((id) => id?.startsWith('home-'));
    expect(cardOrder()).toEqual([
      'home-pipeline',
      'home-interviews',
      'home-resume',
      'home-alerts',
      'home-learn',
    ]);

    let list = openCustomize();
    fireEvent.click(within(list).getByRole('checkbox', { name: /Upcoming interviews/ }));
    expect(screen.queryByRole('region', { name: 'Upcoming interviews' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Customize Home, 1 card hidden' })).toBeTruthy();
    fireEvent.click(within(list).getByRole('button', { name: 'Move Get interview-ready up' }));
    fireEvent.click(within(list).getByRole('button', { name: 'Move Job tracker down' }));
    expect(cardOrder()).toEqual(['home-pipeline', 'home-resume', 'home-learn', 'home-alerts']);
    // The list follows the new order; the first card cannot move up.
    expect(
      within(list)
        .getByRole('button', { name: 'Move Upcoming interviews up' })
        .getAttribute('aria-disabled'),
    ).toBe('true');

    const stored = JSON.parse(localStorage.getItem('linearbits:jobs:ui-prefs:v1') ?? '{}');
    expect(stored.homeHiddenCards).toEqual(['interviews']);
    expect(stored.homeCardOrder).toEqual(['interviews', 'pipeline', 'resume', 'learn', 'alerts']);

    view.unmount();
    renderHome();
    expect(cardOrder()).toEqual(['home-pipeline', 'home-resume', 'home-learn', 'home-alerts']);

    list = openCustomize();
    fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
    expect(cardOrder()).toEqual([
      'home-pipeline',
      'home-interviews',
      'home-resume',
      'home-alerts',
      'home-learn',
    ]);
    expect(
      within(list)
        .getAllByRole('checkbox')
        .every((box) => (box as HTMLInputElement).checked),
    ).toBe(true);
  });

  it('opens on a search hero with the board size, then the newest roles and top companies', async () => {
    const retry = vi.fn();
    const saveRole = vi.fn().mockResolvedValue(null);
    discover.value = {
      stats: { activeTotal: 12035, newToday: 412, updatedToday: 0, highGhost: 0 },
      newest: {
        status: 'ready',
        data: [
          {
            ...roleJob,
            companySlug: 'acme',
            companyLogoUrl: '',
            location: 'Austin, TX',
            remote: false,
            firstSeenAt: new Date().toISOString(),
            postedAt: new Date().toISOString(),
          } as JobSummary,
        ],
      },
      companies: {
        status: 'ready',
        data: {
          total: 2012,
          items: [
            {
              id: 'c1',
              slug: 'acme',
              name: 'Acme',
              logoUrl: '',
              openRoles: 42,
              newRoles7d: 5,
              topRoles: [],
              remoteShare: 0.5,
              hasProfile: false,
            },
          ],
        },
      },
      matches: { j9: 92 },
      savedJobIds: new Set<string>(),
      saveRole,
      retry,
    };
    renderHome();
    expect(
      screen.getByRole('heading', { level: 1, name: 'Find your next tech role' }),
    ).toBeTruthy();
    expect(screen.getByText('12,035 open tech roles · 412 new today')).toBeTruthy();

    const newest = screen.getByRole('region', { name: 'New on the board' });
    const role = within(newest).getByRole('link', { name: /Senior Go Engineer/ });
    expect(role.getAttribute('href')).toBe('/jobs/search?job=j9');
    const tile = within(newest).getByRole('article', { name: 'Senior Go Engineer' });
    expect(tile.textContent).toContain('New today');
    expect(tile.textContent).toContain('92% match');
    fireEvent.click(within(tile).getByRole('button', { name: 'Save Senior Go Engineer at Acme' }));
    await waitFor(() =>
      expect(saveRole).toHaveBeenCalledWith(expect.objectContaining({ id: 'j9' })),
    );
    expect(
      within(newest)
        .getByRole('link', { name: /All jobs/ })
        .getAttribute('href'),
    ).toBe('/jobs/search');

    const companies = screen.getByRole('region', { name: 'Companies hiring now' });
    expect(within(companies).getByText('2,012 companies hiring')).toBeTruthy();
    expect(within(companies).getByRole('link', { name: /^Acme/ }).getAttribute('href')).toBe(
      '/jobs/search?company=acme',
    );
    expect(
      within(companies)
        .getByRole('link', { name: /All companies/ })
        .getAttribute('href'),
    ).toBe('/jobs/companies');
  });

  it('offers one retry when both catalog requests fail', () => {
    const retry = vi.fn();
    discover.value = {
      stats: null,
      newest: { status: 'error' },
      companies: { status: 'error' },
      matches: {},
      savedJobIds: new Set<string>(),
      saveRole: null,
      retry,
    };
    auth.isAnonymous = true;
    renderHome();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(retry).toHaveBeenCalledOnce();
    expect(screen.getByRole('search', { name: 'Search jobs' })).toBeTruthy();
  });

  it('offers a retry when a discovery row fails, without hiding the other', () => {
    const retry = vi.fn();
    discover.value = {
      stats: null,
      newest: { status: 'error' },
      companies: { status: 'loading' },
      matches: {},
      savedJobIds: new Set<string>(),
      saveRole: null,
      retry,
    };
    renderHome();
    const newest = screen.getByRole('region', { name: 'New on the board' });
    fireEvent.click(within(newest).getByRole('button', { name: 'Try again' }));
    expect(retry).toHaveBeenCalledOnce();
    const companies = screen.getByRole('region', { name: 'Companies hiring now' });
    expect(within(companies).getByRole('list', { name: 'Loading companies' })).toBeTruthy();
  });

  it('puts a member’s own search first and the sign-in card first for visitors', () => {
    const order = () =>
      screen
        .getAllByRole('region')
        .map((region) => region.getAttribute('aria-labelledby'))
        .filter((id) => id?.startsWith('jobs-home-') && !id.startsWith('jobs-home-role-'));
    renderHome();
    expect(order()).toEqual(['jobs-home-your-search', 'jobs-home-newest', 'jobs-home-companies']);
    cleanup();
    auth.isAnonymous = true;
    renderHome();
    expect(order()).toEqual(['jobs-home-visitor', 'jobs-home-newest', 'jobs-home-companies']);
  });

  it('shows only the search and what is hiring until the session is known', () => {
    auth.loading = true;
    renderHome();
    expect(
      screen.getByRole('heading', { level: 1, name: 'Find your next tech role' }),
    ).toBeTruthy();
    expect(screen.getByRole('region', { name: 'New on the board' })).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Make this search yours' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Your search' })).toBeNull();
  });

  it('shows a saved role as Saved, linking to the tracker', () => {
    discover.value = {
      stats: null,
      newest: {
        status: 'ready',
        data: [{ ...roleJob, companySlug: 'acme', location: '', remote: true } as JobSummary],
      },
      companies: { status: 'ready', data: { items: [], total: 0 } },
      matches: {},
      savedJobIds: new Set(['j9']),
      saveRole: vi.fn(),
      retry: () => {},
    };
    renderHome();
    const tile = screen.getByRole('article', { name: 'Senior Go Engineer' });
    expect(
      within(tile)
        .getByRole('link', { name: 'Senior Go Engineer is saved. Open your tracker' })
        .getAttribute('href'),
    ).toBe('/jobs/pipeline');
    expect(within(tile).queryByRole('button', { name: /^Save / })).toBeNull();
  });

  it('keeps the latest searches one click away under the bar', () => {
    localStorage.setItem(
      'linearbits:jobs:ui-prefs:v1',
      JSON.stringify({
        recentSearches: [{ query: 'go', location: 'Austin, TX', remote: false, savedAt: '' }],
      }),
    );
    renderHome();
    const again = screen.getByRole('list', { name: 'Search again' });
    expect(within(again).getByRole('link', { name: 'go · Austin, TX' }).getAttribute('href')).toBe(
      '/jobs/search?q=go&location=Austin%2C+TX',
    );
  });

  it.each([
    {
      stats: { activeTotal: 1, newToday: Number.NaN, updatedToday: 0, highGhost: 0 },
      subline: '1 open tech role',
    },
    {
      stats: {
        activeTotal: 12,
        newToday: 3,
        updatedToday: 0,
        highGhost: 0,
        preview: true as const,
      },
      subline: '12 sample tech roles',
    },
  ])('shows $subline without an invalid or sample freshness count', ({ stats, subline }) => {
    discover.value = {
      stats,
      newest: { status: 'ready', data: [] },
      companies: { status: 'ready', data: { items: [], total: 0 } },
      matches: {},
      savedJobIds: new Set<string>(),
      saveRole: null,
      retry: () => {},
    };
    renderHome();
    expect(screen.getByText(subline)).toBeTruthy();
    expect(screen.queryByText(/new today/)).toBeNull();
  });

  it('stops the weekly goal steppers at their bounds', async () => {
    localStorage.setItem('linearbits:jobs:ui-prefs:v1', JSON.stringify({ weeklyGoal: 1 }));
    renderHome();
    const pipeline = screen.getByRole('region', { name: 'Job tracker' });
    const down = await within(pipeline).findByRole('button', { name: 'Decrease weekly goal' });
    expect(down.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(down);
    expect(
      within(pipeline)
        .getByRole('progressbar', {
          name: 'Applications this week against your weekly goal',
        })
        .getAttribute('aria-valuetext'),
    ).toBe('0 of 1 sent this week');
    fireEvent.click(within(pipeline).getByRole('button', { name: 'Increase weekly goal' }));
    expect(within(pipeline).getByText('0 of 2 sent this week')).toBeTruthy();
    expect(updateWeeklyGoal).toHaveBeenCalledWith(2);
  });

  it('puts the weekly goal back when the account refuses it', async () => {
    localStorage.setItem('linearbits:jobs:ui-prefs:v1', JSON.stringify({ weeklyGoal: 4 }));
    vi.mocked(updateWeeklyGoal).mockResolvedValueOnce({ ok: false, status: 500, error: 'down' });
    renderHome();
    const pipeline = screen.getByRole('region', { name: 'Job tracker' });
    fireEvent.click(await within(pipeline).findByRole('button', { name: 'Increase weekly goal' }));
    expect(within(pipeline).getByText('0 of 5 sent this week')).toBeTruthy();
    expect(await within(pipeline).findByText('0 of 4 sent this week')).toBeTruthy();
    expect(toastPush).toHaveBeenCalledWith('Could not save your weekly goal. Try again.', 'bad');
  });

  it('shows the weekly goal without its steppers while an admin impersonates', async () => {
    auth.impersonating = true;
    renderHome();
    const pipeline = screen.getByRole('region', { name: 'Job tracker' });
    expect(
      await within(pipeline).findByRole('progressbar', {
        name: 'Applications this week against your weekly goal',
      }),
    ).toBeTruthy();
    expect(within(pipeline).queryByRole('button', { name: 'Increase weekly goal' })).toBeNull();
  });

  it('says a follow-up is overdue instead of "due 2d ago"', async () => {
    vi.mocked(listFollowUps).mockResolvedValue([
      {
        id: 1,
        contactId: 'c1',
        applicationId: 'app-1',
        channel: 'email',
        summary: '',
        contactName: 'Dana',
        companyName: 'Acme',
        // Noon two calendar days back: "2d overdue" at any hour today.
        followUpAt: new Date(
          new Date().getFullYear(),
          new Date().getMonth(),
          new Date().getDate() - 2,
          12,
        ).toISOString(),
      },
    ]);
    renderHome();
    const pipeline = screen.getByRole('region', { name: 'Job tracker' });
    const due = await within(pipeline).findByRole('list', { name: 'Follow-ups due' });
    expect(within(due).getByText('2d overdue')).toBeTruthy();
  });

  it('announces where Customize moved a card', () => {
    renderHome();
    const list = openCustomize();
    fireEvent.click(within(list).getByRole('button', { name: 'Move Job tracker down' }));
    expect(screen.getByText('Job tracker moved to position 2 of 5')).toBeTruthy();
  });

  it('says how to bring cards back when every Home card is hidden', () => {
    localStorage.setItem(
      'linearbits:jobs:ui-prefs:v1',
      JSON.stringify({
        homeHiddenCards: ['pipeline', 'interviews', 'resume', 'alerts', 'learn'],
      }),
    );
    renderHome();
    expect(screen.queryByRole('region', { name: 'Job tracker' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show all cards' }));
    expect(screen.getByRole('region', { name: 'Job tracker' })).toBeTruthy();
  });
});
