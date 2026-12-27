/**
 * @vitest-environment happy-dom
 */
import { GUEST_DATA_MIGRATED_EVENT } from '@jobs/store/guestPersistence/events';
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
  unread: 2,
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
  useInboxUnread: () => (auth.isAnonymous || auth.impersonating ? 0 : auth.unread),
}));
vi.mock('@jobs/shell/jobs/data/jobsApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@jobs/shell/jobs/data/jobsApi')>()),
  fetchApplicationsPage: vi.fn(),
  updateWeeklyGoal: vi.fn().mockResolvedValue({ ok: true, data: { weeklyGoal: 2 } }),
}));
vi.mock('@jobs/shell/jobs/data/followUpsHistoryApi', () => ({ getOpenFollowUps: vi.fn() }));
vi.mock('@jobs/shell/jobs/data/applicationReads', () => ({ listSentDates: vi.fn() }));
// It talks to the browser extension; HomeCompanion.test.tsx covers it.
vi.mock('./HomeCompanion', () => ({ HomeCompanion: () => null }));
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
      companies: [{ n: 'Acme Robotics', s: 'acme-robotics', p: 'greenhouse', t: 'acme' }],
      total: 1,
      watching: [],
      featured: [],
      error: '',
      retry: () => {},
    },
}));
vi.mock('@jobs/shell/hub/job-search/nearbyLocation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@jobs/shell/hub/job-search/nearbyLocation')>()),
  searchLocations: vi.fn().mockResolvedValue([]),
}));

import { fetchApplicationsPage, updateWeeklyGoal } from '@jobs/shell/jobs/data/jobsApi';
import { getOpenFollowUps } from '@jobs/shell/jobs/data/followUpsHistoryApi';
import { listSentDates } from '@jobs/shell/jobs/data/applicationReads';
import { notifyApplicationsChanged } from '@jobs/lib/events/applicationsChanged';
import { listInterviewEvents } from '@jobs/shell/hub/auto-apply/autoApplyApi';
import { listResumesResult } from '@jobs/shell/resumes/data/resumesApi';
import { EMPTY_MAIL_COUNTS, getMailCounts } from '@jobs/shell/pipeline/inbox/mailActionsApi';
import { clearGuestApplications, createGuestApplication } from '@jobs/store/guestPersistence';
import { STRONG_FIT_SCORE } from '@jobs/shell/jobs/data/fitThresholds';
import { JobsHome } from './JobsHome';

const NO_FOLLOW_UPS = {
  due: [],
  upcoming: [],
  history: [],
  counts: { due: 0, upcoming: 0, history: 0 },
};

/** The number before "active" in the pipeline card. */
function activeCount(): string | undefined {
  const pipeline = screen.getByRole('region', { name: 'Pipeline' });
  return /(\d+) active/.exec(pipeline.textContent ?? '')?.[1];
}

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

/** Opens Home's More menu and returns its card list. */
function openCustomize() {
  fireEvent.click(screen.getByRole('button', { name: /^More Home actions/ }));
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
  vi.mocked(listSentDates).mockResolvedValue([]);
  vi.mocked(getOpenFollowUps).mockResolvedValue(NO_FOLLOW_UPS);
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
  vi.mocked(getMailCounts).mockReset().mockResolvedValue(EMPTY_MAIL_COUNTS);
  auth.unread = 2;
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
    await waitFor(() => expect(activeCount()).toBe('0'));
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
    expect(activeCount()).toBe('0');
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
    expect(await screen.findByRole('region', { name: 'Pipeline' })).toBeTruthy();
    expect(listResumesResult).not.toHaveBeenCalled();
    expect(listInterviewEvents).not.toHaveBeenCalled();
    expect(getMailCounts).not.toHaveBeenCalled();
    expect(screen.queryByText('Get interview-ready')).toBeNull();
    expect(screen.queryByRole('region', { name: 'Inbox' })).toBeNull();
    const menu = openCustomize();
    expect(within(menu).queryByText('Upcoming interviews')).toBeNull();
    expect(within(menu).queryByText('Résumé readiness')).toBeNull();
    expect(within(menu).queryByText('Inbox')).toBeNull();
    expect(screen.queryByRole('link', { name: 'My résumés' })).toBeNull();
    expect(screen.queryByText('Top matches')).toBeNull();
  });

  it('keeps interviews routed within Jobs even when Learn is disabled', async () => {
    render(<HomeWithFlags flags={{ learn: false, interview: true, jobs_interviews: true }} />);
    const practice = await screen.findByRole('link', { name: 'Practice for Platform onsite' });
    expect(practice.getAttribute('href')).toBe('/jobs/pipeline/interviews/mock');
    expect(screen.queryByText('Get interview-ready')).toBeNull();
    expect(screen.queryByText('Practice problems')).toBeNull();
    expect(screen.queryByText('Certifications')).toBeNull();
  });

  it('shows the next steps, pipeline, interviews, and résumé readiness', async () => {
    renderHome();
    const next = await openNeedsAttention(/^Needs attention: 2 items$/);
    expect(within(next).getAllByRole('link')).toHaveLength(2);
    expect(within(next).getByText('2 unread messages')).toBeTruthy();

    await waitFor(() => expect(activeCount()).toBe('5'));

    const interviews = screen.getByRole('region', { name: 'Upcoming interviews' });
    expect(await within(interviews).findByText('Platform onsite')).toBeTruthy();
    expect(
      within(interviews)
        .getByRole('link', { name: /^Practice for / })
        .getAttribute('href'),
    ).toBe('/jobs/pipeline/interviews/mock');

    const outreach = screen.getByRole('region', { name: 'Inbox' });
    expect(within(outreach).getByText('unread messages')).toBeTruthy();

    const resume = screen.getByRole('region', { name: 'Résumé readiness' });
    expect(await within(resume).findByText('Backend CV')).toBeTruthy();
  });

  it('says the inbox could not be read instead of calling it caught up', async () => {
    auth.unread = 0;
    vi.mocked(getMailCounts).mockRejectedValue(new Error('down'));
    renderHome();
    const inbox = screen.getByRole('region', { name: 'Inbox' });
    expect(await within(inbox).findByText(/Couldn’t load this right now/)).toBeTruthy();
    expect(within(inbox).queryByText('All caught up')).toBeNull();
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
      const pipeline = screen.getByRole('region', { name: 'Pipeline' });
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
    vi.mocked(listInterviewEvents).mockRejectedValue(new Error('offline'));
    renderHome();
    const interviews = screen.getByRole('region', { name: 'Upcoming interviews' });
    expect(await within(interviews).findByText(/Couldn’t load this right now/)).toBeTruthy();
    await waitFor(() => expect(activeCount()).toBe('5'));
  });

  it('shows fast cards while résumé loading is still in flight', async () => {
    vi.mocked(listResumesResult).mockReturnValueOnce(new Promise(() => {}));
    renderHome();
    await waitFor(() => expect(activeCount()).toBe('5'));
    const resume = screen.getByRole('region', { name: 'Résumé readiness' });
    expect(within(resume).getByLabelText('Loading')).toBeTruthy();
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
    // One sign-in card; no counters, no More menu, no empty cards.
    const card = screen.getByRole('region', { name: 'Track jobs across devices' });
    expect(screen.getByRole('link', { name: 'My watchlist' }).getAttribute('href')).toBe(
      '/jobs/search?watchlist=1',
    );
    fireEvent.click(within(card).getByRole('button', { name: /Sign in/ }));
    expect(openAuthDialog).toHaveBeenCalledWith({ source: 'jobs-home-hero' });
    expect(screen.queryByRole('group', { name: 'Job search summary' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^More Home actions/ })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Company watchlist' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Pipeline' })).toBeNull();
    view.unmount();

    createGuestApplication({ ...roleJob, companySlug: 'acme' } as JobSummary);
    try {
      renderHome();
      const tracker = await screen.findByRole('region', { name: 'Pipeline' });
      expect(within(tracker).getByText('On this device')).toBeTruthy();
      expect(fetchApplicationsPage).not.toHaveBeenCalled();
    } finally {
      clearGuestApplications();
    }
  });

  it('lays the cards out by Home’s own width, not the window’s', () => {
    renderHome();
    const grid = screen.getByRole('region', { name: 'Upcoming interviews' }).parentElement!;
    expect(grid.className).toMatch(/@min-\[\d+rem\]\/jobs-home:grid-cols-4/);
    expect(grid.className).not.toMatch(/(?:^|\s)(?:lg|xl|2xl):grid-cols/);
  });

  it('shows where a recent job came from and why it matches, and links to its card', async () => {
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
          sourceUrl: 'https://www.indeed.com/viewjob?jk=1',
          seenOn: [
            {
              url: 'https://www.linkedin.com/jobs/view/2',
              site: 'linkedin.com',
              firstSeenAt: '2026-12-01T00:00:00Z',
            },
          ],
          fit: {
            score: 82,
            verdict: 'strong',
            matchedSkills: ['go', 'kubernetes'],
            missingSkills: [],
          },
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
    const pipeline = screen.getByRole('region', { name: 'Pipeline' });
    const row = await within(pipeline).findByRole('link', { name: /^(?!Open).*Platform Engineer/ });
    expect(row.getAttribute('href')).toBe('/jobs/pipeline?app=app-1');
    expect(within(row).getByText('Acme · from Indeed, also on LinkedIn')).toBeTruthy();
    expect(row.textContent).toContain('You match Go, Kubernetes');
    expect(
      within(pipeline)
        .getByRole('link', { name: 'Open Platform Engineer on Indeed' })
        .getAttribute('href'),
    ).toBe('https://www.indeed.com/viewjob?jk=1');
    expect(within(row).getByText('2h ago')).toBeTruthy();
  });

  it('charts applications sent per week against the weekly goal', async () => {
    const DAY = 86_400_000;
    const sent = (daysAgo: number) => new Date(Date.now() - daysAgo * DAY).toISOString();
    vi.mocked(listSentDates).mockResolvedValue([
      ...Array.from({ length: 101 }, () => sent(1)),
      sent(15),
    ]);
    localStorage.setItem('linearbits:jobs:ui-prefs:v1', JSON.stringify({ weeklyGoal: 3 }));
    renderHome();

    const pipeline = screen.getByRole('region', { name: 'Pipeline' });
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
    // One small read covers the window, however many applications it holds.
    expect(listSentDates).toHaveBeenCalledTimes(1);
    const since = vi.mocked(listSentDates).mock.calls[0]![0];
    expect(Math.round((Date.now() - since.getTime()) / DAY)).toBe(84);
  });

  it('leaves the weekly chart out until something has been sent', async () => {
    renderHome();
    const pipeline = screen.getByRole('region', { name: 'Pipeline' });
    expect(await within(pipeline).findByText('Saved')).toBeTruthy();
    await waitFor(() => expect(listSentDates).toHaveBeenCalledTimes(1));
    expect(within(pipeline).queryByText('Applications sent by week')).toBeNull();
  });

  it('pairs a ready résumé with direct capture', async () => {
    renderHome();
    const resume = screen.getByRole('region', { name: 'Résumé readiness' });
    expect(await within(resume).findByText('Ready to tailor')).toBeTruthy();
    expect(
      within(resume)
        .getByRole('link', { name: /Save a role/ })
        .getAttribute('href'),
    ).toBe('/jobs/search');
  });

  it('dismisses a next step and restores it from the same popover', async () => {
    renderHome();
    const next = await openNeedsAttention(/^Needs attention: 2 items$/);
    fireEvent.click(within(next).getByRole('button', { name: 'Dismiss 2 unread messages' }));
    expect(within(next).getAllByRole('link')).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Needs attention: 1 item' }).textContent).toContain(
      '1 to do',
    );
    fireEvent.click(within(next).getByRole('button', { name: 'Restore 1 dismissed' }));
    expect(within(next).getAllByRole('link')).toHaveLength(2);
  });

  it('hides, reorders, and resets Home cards from the More menu, and remembers it', async () => {
    const view = renderHome();
    const cardOrder = () =>
      screen
        .getAllByRole('region')
        .map((region) => region.getAttribute('aria-labelledby'))
        .filter((id) => id?.startsWith('home-'))
        // Follow-ups and Pipeline lead and are not customizable.
        .slice(2);
    expect(cardOrder()).toEqual(['home-interviews', 'home-resume', 'home-alerts', 'home-outreach']);

    let list = openCustomize();
    fireEvent.click(within(list).getByRole('checkbox', { name: /Upcoming interviews/ }));
    expect(screen.queryByRole('region', { name: 'Upcoming interviews' })).toBeNull();
    expect(screen.getByRole('button', { name: 'More Home actions, 1 card hidden' })).toBeTruthy();
    fireEvent.click(within(list).getByRole('button', { name: 'Move Inbox up' }));
    expect(cardOrder()).toEqual(['home-resume', 'home-outreach', 'home-alerts']);
    // The list follows the new order; the first card cannot move up.
    expect(
      within(list)
        .getByRole('button', { name: 'Move Upcoming interviews up' })
        .getAttribute('aria-disabled'),
    ).toBe('true');

    const stored = JSON.parse(localStorage.getItem('linearbits:jobs:ui-prefs:v1') ?? '{}');
    expect(stored.homeHiddenCards).toEqual(['interviews']);
    expect(stored.homeCardOrder).toEqual(['interviews', 'resume', 'outreach', 'alerts']);

    view.unmount();
    renderHome();
    expect(cardOrder()).toEqual(['home-resume', 'home-outreach', 'home-alerts']);

    list = openCustomize();
    fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
    expect(cardOrder()).toEqual(['home-interviews', 'home-resume', 'home-alerts', 'home-outreach']);
    expect(
      within(list)
        .getAllByRole('checkbox')
        .every((box) => (box as HTMLInputElement).checked),
    ).toBe(true);
  });

  it('searches employers for a visitor and keeps punctuation in the directory URL', () => {
    auth.isAnonymous = true;
    renderHome();
    const box = screen.getByRole('searchbox', { name: 'Search employers' });
    fireEvent.change(box, { target: { value: 'Acme' } });
    expect(screen.getByRole('link', { name: 'Acme Robotics' }).getAttribute('href')).toBe(
      '/jobs/search?company=acme-robotics',
    );
    fireEvent.change(box, { target: { value: 'Able & Co' } });
    expect(screen.getByText('No matching companies')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Search companies' }));
    expect(screen.getByTestId('where').textContent).toBe(
      '/jobs/search?view=companies&q=Able+%26+Co',
    );
  });

  it('shows a role a visitor saves while Home is open', async () => {
    auth.isAnonymous = true;
    renderHome();
    expect(screen.queryByRole('region', { name: 'Pipeline' })).toBeNull();
    try {
      act(() => {
        createGuestApplication({ ...roleJob, companySlug: 'acme' } as JobSummary);
        window.dispatchEvent(new Event(GUEST_DATA_MIGRATED_EVENT));
      });
      expect(await screen.findByRole('region', { name: 'Pipeline' })).toBeTruthy();
    } finally {
      clearGuestApplications();
    }
  });

  it('labels the directory count as employers without advertising job counts or freshness', () => {
    auth.isAnonymous = true;
    renderHome();
    expect(screen.getByText('Explore 1 employer and what they have open.')).toBeTruthy();
    expect(screen.queryByText(/open tech role|new today/i)).toBeNull();
    expect(screen.queryByRole('region', { name: 'New on the board' })).toBeNull();
  });

  it('shows one recovery action when the directory is unavailable and keeps capture usable', () => {
    const retry = vi.fn();
    discover.value = {
      total: undefined,
      watching: [],
      featured: [],
      companies: [],
      error: 'The company list couldn’t load.',
      retry,
    };
    auth.isAnonymous = true;
    renderHome();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(retry).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('link', { name: 'Search open roles' })).toBeTruthy();
  });

  it('opens on follow-ups and the pipeline for members, and on search for visitors', () => {
    const order = () =>
      screen.getAllByRole('region').map((region) => region.getAttribute('aria-labelledby'));
    renderHome();
    expect(screen.getByRole('heading', { level: 1, name: 'Today' })).toBeTruthy();
    expect(order().slice(0, 2)).toEqual(['home-follow-ups', 'home-pipeline']);
    expect(screen.queryByRole('searchbox', { name: 'Search employers' })).toBeNull();
    cleanup();
    auth.isAnonymous = true;
    renderHome();
    expect(order()).toEqual(expect.arrayContaining(['jobs-home-visitor', 'jobs-home-companies']));
    expect(screen.queryByRole('region', { name: 'Follow-ups' })).toBeNull();
  });

  it('shows neither page until the session is known', () => {
    auth.loading = true;
    renderHome();
    expect(screen.getByLabelText('Loading')).toBeTruthy();
    expect(screen.queryByRole('heading', { level: 1 })).toBeNull();
    expect(screen.queryByRole('region')).toBeNull();
    expect(fetchApplicationsPage).not.toHaveBeenCalled();
  });

  it('uses the same watchlist in the member’s card and the visitor’s search panel', () => {
    const company = { n: 'Acme & Co', s: 'acme', p: 'greenhouse', t: 'acme' };
    discover.value = {
      total: 2325,
      watching: [company],
      featured: [company],
      companies: [company],
      error: '',
      retry: vi.fn(),
    };
    renderHome();
    const card = screen.getByRole('region', { name: 'Company watchlist' });
    expect(within(card).getByRole('link', { name: 'Acme & Co' }).getAttribute('href')).toBe(
      '/jobs/search?company=acme',
    );
    cleanup();
    auth.isAnonymous = true;
    renderHome();
    expect(screen.getByRole('link', { name: 'My watchlist (1)' })).toBeTruthy();
    expect(screen.getByText('Explore 2,325 employers and what they have open.')).toBeTruthy();
  });

  it('stops the weekly goal steppers at their bounds', async () => {
    localStorage.setItem('linearbits:jobs:ui-prefs:v1', JSON.stringify({ weeklyGoal: 1 }));
    renderHome();
    const pipeline = screen.getByRole('region', { name: 'Pipeline' });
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
    const pipeline = screen.getByRole('region', { name: 'Pipeline' });
    fireEvent.click(await within(pipeline).findByRole('button', { name: 'Increase weekly goal' }));
    expect(within(pipeline).getByText('0 of 5 sent this week')).toBeTruthy();
    expect(await within(pipeline).findByText('0 of 4 sent this week')).toBeTruthy();
    expect(toastPush).toHaveBeenCalledWith('Could not save your weekly goal. Try again.', 'bad');
  });

  it('shows the weekly goal without its steppers while an admin impersonates', async () => {
    auth.impersonating = true;
    renderHome();
    const pipeline = screen.getByRole('region', { name: 'Pipeline' });
    expect(
      await within(pipeline).findByRole('progressbar', {
        name: 'Applications this week against your weekly goal',
      }),
    ).toBeTruthy();
    expect(within(pipeline).queryByRole('button', { name: 'Increase weekly goal' })).toBeNull();
  });

  it('announces where the Home cards list moved a card', () => {
    renderHome();
    const list = openCustomize();
    fireEvent.click(within(list).getByRole('button', { name: 'Move Upcoming interviews down' }));
    expect(screen.getByText('Upcoming interviews moved to position 2 of 4')).toBeTruthy();
  });

  it('keeps follow-ups and pipeline when every other Home card is hidden', () => {
    localStorage.setItem(
      'linearbits:jobs:ui-prefs:v1',
      JSON.stringify({ homeHiddenCards: ['interviews', 'resume', 'alerts', 'outreach'] }),
    );
    renderHome();
    expect(screen.getByRole('region', { name: 'Follow-ups' })).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Pipeline' })).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Upcoming interviews' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show all cards' }));
    expect(screen.getByRole('region', { name: 'Upcoming interviews' })).toBeTruthy();
  });

  it('reads the pipeline again when a job is added elsewhere', async () => {
    renderHome();
    await waitFor(() => expect(activeCount()).toBe('5'));
    act(() => notifyApplicationsChanged(['app-9']));
    act(() => notifyApplicationsChanged(['app-10']));
    await waitFor(() => expect(fetchApplicationsPage).toHaveBeenCalledTimes(2));
    expect(getOpenFollowUps).toHaveBeenCalledTimes(2);
  });
});
