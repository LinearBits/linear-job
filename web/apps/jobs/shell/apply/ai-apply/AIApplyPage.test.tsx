/**
 * @vitest-environment happy-dom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { Link, MemoryRouter, useLocation } from 'react-router-dom';
import type { AIApplyOverview, AIApplyRun } from './aiApplyApi';
import { notifyCreditsChanged } from '@jobs/shell/hub/shared/creditsSignal';

const virtualWindow = vi.hoisted(() => ({ start: 0 }));
vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: ({
    count,
    getItemKey,
  }: {
    count: number;
    getItemKey: (index: number) => string | number;
  }) => ({
    getTotalSize: () => count * 94,
    getVirtualItems: () =>
      Array.from(
        { length: Math.min(Math.max(0, count - virtualWindow.start), 12) },
        (_, offset) => {
          const index = virtualWindow.start + offset;
          return { index, key: getItemKey(index), start: index * 94 };
        },
      ),
    measureElement: () => {},
  }),
}));

const api = vi.hoisted(() => ({
  getAIApplyOverview: vi.fn(),
  getAIApplyRun: vi.fn(),
  getAIApplyActivity: vi.fn(),
  getAIApplyActive: vi.fn(),
  getAIApplyOpenApplications: vi.fn(),
  getAIApplyHistory: vi.fn(),
  searchAIApplyRuns: vi.fn(),
  saveAIApplySettings: vi.fn(),
  revealSiteAccountPassword: vi.fn(),
  updateSiteAccountPassword: vi.fn(),
  deleteSiteAccount: vi.fn(),
  queueAIApply: vi.fn(),
  cancelAIApplyRun: vi.fn(),
  retryAIApplyRun: vi.fn(),
  completeAIApplyRun: vi.fn(),
  autopickAIApply: vi.fn(),
  getEmailApplyReviews: vi.fn().mockResolvedValue({ reviews: [], hasMore: false }),
  resolveEmailApplyReview: vi.fn(),
  getAIApplyPreflight: vi.fn().mockResolvedValue({
    ready: true,
    score: 100,
    targetJobs: 0,
    checks: [],
    warnings: [],
    blockers: [],
    atsCompatibility: {},
    estimatedMinutes: 0,
  }),
}));
vi.mock('./aiApplyApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./aiApplyApi')>()),
  getAIApplyRunAnswers: vi.fn().mockResolvedValue({ answers: [] }),
  ...api,
}));
vi.mock('./aiApplyCockpitApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./aiApplyCockpitApi')>()),
  getAIApplyAnalytics: vi.fn().mockResolvedValue({
    window: '30d',
    funnel: {
      totalRuns: 0,
      queued: 0,
      running: 0,
      needsUser: 0,
      submitted: 0,
      failed: 0,
      canceled: 0,
      replies: 0,
      interviews: 0,
      offers: 0,
    },
    rates: { submitRate: 0, replyRate: 0, interviewRate: 0, offerRate: 0 },
    estimatedMinutesSaved: 0,
    dailyVelocity: [],
    byAts: [],
    topBlockers: [],
  }),
  getAIApplyReadiness: vi.fn().mockResolvedValue({
    ready: true,
    score: 100,
    blockersCount: 0,
    warningsCount: 0,
    answerCount: 5,
    unansweredCount: 0,
    items: [],
  }),
  batchAIApplyRuns: vi.fn().mockResolvedValue({
    action: 'cancel',
    succeeded: [],
    failed: [],
    runs: [],
  }),
}));
vi.mock('./learningApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./learningApi')>()),
  listRejectionPatterns: vi.fn().mockResolvedValue([]),
  listAnswerRequests: vi.fn().mockResolvedValue({ requests: [], total: 0 }),
}));
vi.mock('./AIApplyProvidersCard', () => ({
  AIApplyProvidersCard: () => <div>AI connections panel</div>,
}));
// Setup also hosts the match-deck preferences and the extension card (their own suites cover them).
vi.mock('../ApplySettingsPage', () => ({
  ApplySettingsPage: ({ section }: { section?: 'preferences' | 'extension' }) =>
    section === 'extension' ? (
      <div id="extension">extension panel</div>
    ) : (
      <div id="apply-preferences">
        apply preferences
        <input aria-label="Draft targeting" />
      </div>
    ),
}));

const listApplicationsStrict = vi.hoisted(() => vi.fn());
vi.mock('@jobs/shell/jobs/data/jobsApi', () => ({ listApplicationsStrict }));
vi.mock('@jobs/shell/resumes/data/resumesApi', () => ({
  listResumesResult: vi.fn().mockResolvedValue({ ok: true, data: [] }),
}));
vi.mock('@jobs/shell/hub/shared/creditsSignal', () => ({ notifyCreditsChanged: vi.fn() }));
vi.mock('@jobs/shell/jobs/data/featuresApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@jobs/shell/jobs/data/featuresApi')>();
  return {
    ...actual,
    listJobMutes: vi.fn().mockResolvedValue([]),
    upsertJobMute: vi.fn().mockResolvedValue({ ok: true }),
    deleteJobMute: vi.fn().mockResolvedValue(true),
    getAIApplyATSHealth: vi.fn().mockResolvedValue({ providers: [], cooldowns: [] }),
    autofixAIApplyPreflight: vi.fn().mockResolvedValue({ ok: true, applied: 0 }),
    checkReapplyConflicts: vi.fn().mockResolvedValue({ ok: false }),
  };
});

vi.mock('@jobs/hooks/useSignedIn', () => ({ useSignedIn: () => true }));
vi.mock('@jobs/hooks/useExcludedCompanies', () => ({ useExcludedCompanies: () => new Set() }));

const bridge = vi.hoisted(() => ({
  state: {
    installed: false,
    connected: false,
    aiApplyEnabled: false,
    aiApplyBusy: false,
    version: null,
    activeRunTitle: null,
  },
  setAiApplyRunner: vi.fn(),
  runAiApplyNow: vi.fn(),
  focusRunTab: vi.fn().mockResolvedValue(false),
}));
vi.mock('@jobs/shell/hub/shared/useCompanionBridge', () => ({ useCompanionBridge: () => bridge }));

const can = vi.hoisted(() => vi.fn(() => true));
const auth = vi.hoisted(() => ({ identityEpoch: 1, profileId: 'account-a' }));
vi.mock('@/hooks/useEntitlements', () => ({ useEntitlements: () => ({ can }) }));
vi.mock('@/platform/session/authContext', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/platform/session/authContext')>()),
  useAuthOptional: () => ({ identityEpoch: auth.identityEpoch, profile: { id: auth.profileId } }),
}));
vi.mock('./AIApplyUpsell', () => ({
  AIApplyUpsell: ({ title }: { title: string }) => <div>{title}</div>,
}));

import { AIApplyPage } from './AIApplyPage';

function run(over: Partial<AIApplyRun>): AIApplyRun {
  return {
    id: 'run-1',
    applicationId: 'app-1',
    jobId: 'job-1',
    origin: 'manual',
    channel: 'browser',
    status: 'queued',
    applyUrl: 'https://acme.wd5.myworkdayjobs.com/External/job/1/apply',
    atsProvider: 'workday',
    siteKey: 'workday:acme.wd5.myworkdayjobs.com',
    attempts: 0,
    totalAttempts: 0,
    steps: [],
    creditCharged: false,
    jobTitle: 'Platform Engineer',
    jobCompany: 'Acme',
    queuedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    ...over,
  };
}

function overview(over: Partial<AIApplyOverview> = {}): AIApplyOverview {
  return {
    settings: { enabled: true, mode: 'manual', acceptRequiredConsents: false },
    identity: {
      email: 'sam.k2x9@careers.linearbits.com',
      inboxStatus: 'active',
      forwardsTo: 'sam@personal.example',
      username: 'samrivera4821',
      secretsReady: true,
    },
    runner: { connected: true, lastSeenAt: new Date().toISOString() },
    counts: { queued: 1, needs_user: 1, submitted: 1 },
    runs: [
      run({ id: 'run-need', status: 'needs_user', reason: 'captcha', jobTitle: 'Data Engineer' }),
      run({ id: 'run-q' }),
      run({
        id: 'run-done',
        status: 'submitted',
        jobTitle: 'SRE',
        confirmation: 'Thank you for applying!',
        steps: [{ at: new Date().toISOString(), step: 'submit', detail: 'Clicked Submit' }],
      }),
    ],
    accounts: [
      {
        id: 'acct-1',
        siteKey: 'workday:acme.wd5.myworkdayjobs.com',
        siteLabel: 'Acme (Workday)',
        loginUrl: 'https://acme.wd5.myworkdayjobs.com/External/login',
        username: 'sam.k2x9@careers.linearbits.com',
        status: 'created',
        createdBy: 'ai',
        createdAt: new Date().toISOString(),
      },
    ],
    credits: { balance: 7, monthly: 200 },
    entitled: true,
    accountSites: ['Workday', 'iCIMS', 'Taleo', 'SuccessFactors'],
    ...over,
  };
}

/** The engine pill's popover holds the companion, apply email, capacity and refresh. */
async function openEngineMenu() {
  fireEvent.click(await screen.findByRole('button', { name: /^AI Apply engine:/ }));
}

/** Opens a run row's ⋯ menu and picks one of its actions. */
async function chooseRunAction(title: string, action: string | RegExp) {
  const named = (name: string) => name.startsWith(`Actions for ${title}`);
  fireEvent.click(await screen.findByRole('button', { name: named }));
  fireEvent.click(
    within(await screen.findByRole('dialog', { name: named })).getByRole('button', {
      name: action,
    }),
  );
}

function LocationProbe() {
  const { pathname, search, hash } = useLocation();
  return <output data-testid="location">{`${pathname}${search}${hash}`}</output>;
}

/** The page with the address shown and links standing in for the sidebar and a pinned run. */
function renderRouted(entry: string) {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <Link to="/jobs/apply/ai">Sidebar AI Apply</Link>
      <Link to="/jobs/apply/ai?run=run-q">Pinned run</Link>
      <LocationProbe />
      <AIApplyPage />
    </MemoryRouter>,
  );
}

function renderPage(entry = '/jobs/apply/ai?view=apply') {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <AIApplyPage />
    </MemoryRouter>,
  );
}

/** Switches the Apply center stage to the Saved jobs builder. */
async function openSavedStage() {
  fireEvent.click(await screen.findByRole('radio', { name: 'Saved jobs' }));
}

beforeEach(() => {
  can.mockReturnValue(true);
  virtualWindow.start = 0;
  auth.identityEpoch = 1;
  auth.profileId = 'account-a';
  bridge.state.installed = false;
  bridge.state.connected = false;
  bridge.state.aiApplyEnabled = false;
  bridge.state.aiApplyBusy = false;
  api.getAIApplyOverview.mockResolvedValue(overview());
  api.getAIApplyActivity.mockResolvedValue({ runs: overview().runs, counts: overview().counts });
  api.getAIApplyActive.mockResolvedValue({ runs: [] });
  api.getAIApplyOpenApplications.mockResolvedValue([]);
  listApplicationsStrict.mockResolvedValue({
    applications: [
      { id: 'app-saved', status: 'saved', jobTitle: 'Backend Engineer', jobCompany: 'Globex' },
      { id: 'app-1', status: 'saved', jobTitle: 'Platform Engineer', jobCompany: 'Acme' },
      { id: 'app-applied', status: 'applied', jobTitle: 'Old role', jobCompany: 'Initech' },
    ],
    total: 3,
    limit: 200,
    offset: 0,
  });
  api.getEmailApplyReviews.mockResolvedValue({ reviews: [], hasMore: false });
  api.resolveEmailApplyReview.mockReset();
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

/** The budget for waits on a page of a hundred queue rows. */
const SLOW_RENDER_MS = 5000;

describe('AIApplyPage', () => {
  it('loads saved activity and email reviews when setup cannot load', async () => {
    api.getAIApplyOverview.mockRejectedValue(new Error('apply inbox unavailable'));
    api.getAIApplyActivity.mockResolvedValue({
      runs: [run({ id: 'retained', status: 'queued', jobTitle: 'Retained role' })],
      counts: { queued: 1 },
    });
    api.getEmailApplyReviews.mockResolvedValue({
      reviews: [
        {
          id: 'email-review-local',
          applicationId: 'app-email-local',
          jobTitle: 'Site Reliability Engineer',
          jobCompany: 'Example',
          toAddress: 'jobs@example.test',
          kind: 'content',
          createdAt: new Date().toISOString(),
        },
      ],
      hasMore: false,
    });
    renderPage('/jobs/apply/ai?view=activity');
    expect(await screen.findByText('AI Apply setup is unavailable')).toBeTruthy();
    expect(await screen.findByRole('heading', { name: 'Emails needing review' })).toBeTruthy();
    expect(await screen.findByText('Retained role · Acme')).toBeTruthy();
  });

  it('reveals and cancels an older retained run after a downgrade', async () => {
    can.mockReturnValue(false);
    const runs = Array.from({ length: 16 }, (_, i) =>
      run({ id: `saved-${i}`, status: 'queued', jobTitle: `Saved role ${i + 1}` }),
    );
    api.getAIApplyOverview.mockResolvedValueOnce(
      overview({ runs, counts: { queued: 16 }, accounts: [] }),
    );
    api.cancelAIApplyRun.mockResolvedValue({ ...runs[15]!, status: 'canceled' });
    renderPage();
    const retained = await screen.findByRole('region', {
      name: 'Saved AI Apply history and site accounts',
    });
    fireEvent.click(within(retained).getByRole('button', { name: 'Show more runs' }));
    const row = within(retained).getByText('Saved role 16 · Acme').closest('li')!;
    fireEvent.click(within(row).getByRole('button', { name: 'Cancel' }));
    expect(await within(row).findByText('Canceled')).toBeTruthy();
    expect(api.cancelAIApplyRun).toHaveBeenCalledWith('saved-15');
    expect(within(row).queryByRole('button', { name: 'Cancel' })).toBeNull();
  });

  it('lets a downgraded member mark only an uncertain submit as applied', async () => {
    can.mockReturnValue(false);
    const unsure = run({
      id: 'unsure',
      status: 'needs_user',
      reason: 'uncertain-submit',
      jobTitle: 'Maybe sent',
    });
    const blocked = run({
      id: 'blocked',
      status: 'needs_user',
      reason: 'captcha',
      jobTitle: 'Blocked role',
    });
    api.getAIApplyOverview.mockResolvedValueOnce(
      overview({ runs: [unsure, blocked], counts: { needs_user: 2 }, accounts: [] }),
    );
    api.completeAIApplyRun.mockResolvedValue({ ...unsure, status: 'submitted', reason: '' });
    renderPage();
    const row = (await screen.findByText('Maybe sent · Acme')).closest('li')!;
    const other = screen.getByText('Blocked role · Acme').closest('li')!;
    expect(within(other).queryByRole('button', { name: 'Mark as applied' })).toBeNull();
    fireEvent.click(within(row).getByRole('button', { name: 'Mark as applied' }));
    expect(await within(row).findByRole('button', { name: 'View proof' })).toBeTruthy();
    expect(api.completeAIApplyRun).toHaveBeenCalledWith('unsure');
  });

  it('explains degraded mail delivery and disables copying the apply address', async () => {
    const data = overview();
    api.getAIApplyOverview.mockResolvedValue(
      overview({ identity: { ...data.identity, inboxStatus: 'degraded' } }),
    );
    renderPage('/jobs/apply/ai?view=setup');
    expect(await screen.findByText('Mail delivery is unavailable for this address.')).toBeTruthy();
    expect(
      (screen.getByRole('button', { name: 'Copy apply email' }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it('offers Undo right after a cancel and puts the run back in the queue', async () => {
    api.cancelAIApplyRun.mockResolvedValue(
      run({
        id: 'run-q',
        status: 'canceled',
        reason: 'canceled by you',
        applicationStatus: 'saved',
      }),
    );
    api.retryAIApplyRun.mockResolvedValue(run({ id: 'run-q' }));
    renderPage();
    await chooseRunAction('Platform Engineer', 'Cancel');
    expect(await screen.findByText('Canceled Platform Engineer.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(api.retryAIApplyRun).toHaveBeenCalledWith('run-q', false));
    expect(await screen.findByText('Platform Engineer is back in the queue.')).toBeTruthy();
  });

  it('offers no Undo for a canceled run that may already have been submitted', async () => {
    api.cancelAIApplyRun.mockResolvedValue(
      run({
        id: 'run-need',
        status: 'canceled',
        reason: 'canceled by you',
        applicationStatus: 'saved',
        jobTitle: 'Data Engineer',
        steps: [{ at: new Date().toISOString(), step: 'submit', detail: 'Clicked Submit' }],
      }),
    );
    renderPage();
    await chooseRunAction('Data Engineer', 'Cancel');
    expect(await screen.findByText('Canceled Data Engineer.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
    expect(api.retryAIApplyRun).not.toHaveBeenCalled();
  });

  it('says what a cancel could not undo instead of calling the run canceled', async () => {
    api.cancelAIApplyRun.mockResolvedValue(
      run({
        id: 'run-need',
        status: 'needs_user',
        reason: 'uncertain-submit',
        jobTitle: 'Data Engineer',
      }),
    );
    renderPage();
    await chooseRunAction('Data Engineer', 'Cancel');
    expect(
      await screen.findByText(/^Data Engineer may already have been submitted\./),
    ).toBeTruthy();
    expect(screen.queryByText('Canceled Data Engineer.')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
  });

  it('opens a searched run from outside the live window and re-reads the search after an action', async () => {
    const older = run({
      id: 'run-older',
      status: 'queued',
      jobTitle: 'Archive Engineer',
      queuedAt: '2026-01-05T12:00:00Z',
    });
    api.searchAIApplyRuns.mockResolvedValue({ runs: [older], hasMore: false });
    api.getAIApplyRun.mockResolvedValue(older);
    api.cancelAIApplyRun.mockResolvedValue({ ...older, status: 'canceled' });
    renderRouted('/jobs/apply/ai?view=activity&q=Archive');
    fireEvent.click(await screen.findByRole('button', { name: 'Archive Engineer at Acme' }));
    const inspector = await screen.findByRole('complementary', { name: 'Run inspector' });
    expect(await within(inspector).findByText(/Archive Engineer/)).toBeTruthy();

    const searches = api.searchAIApplyRuns.mock.calls.length;
    api.searchAIApplyRuns.mockResolvedValue({
      runs: [{ ...older, status: 'canceled' }],
      hasMore: false,
    });
    await chooseRunAction('Archive Engineer', 'Cancel');
    await waitFor(() => expect(api.cancelAIApplyRun).toHaveBeenCalledWith('run-older'));
    await waitFor(() => expect(api.searchAIApplyRuns.mock.calls.length).toBeGreaterThan(searches));
  });

  it('scrolls to the picked run when the page has room for one column', async () => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(390);
    const scrolled = vi.fn();
    const original = HTMLElement.prototype.scrollIntoView;
    HTMLElement.prototype.scrollIntoView = scrolled;
    try {
      renderPage();
      fireEvent.click(await screen.findByRole('button', { name: 'Platform Engineer at Acme' }));
      await waitFor(() =>
        expect(scrolled).toHaveBeenCalledWith({ behavior: 'smooth', block: 'start' }),
      );
      expect(document.querySelector('.ai-cockpit')?.getAttribute('data-columns')).toBe('1');
    } finally {
      HTMLElement.prototype.scrollIntoView = original;
      vi.restoreAllMocks();
    }
  });

  it('keeps one labelled primary action and folds the checks into a tools menu', async () => {
    renderPage();
    expect(await screen.findByRole('button', { name: 'Choose saved roles' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Pre-flight/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'AI Apply tools' }));
    fireEvent.click(await screen.findByRole('button', { name: /Pre-flight check/ }));
    expect(await screen.findByRole('dialog', { name: 'Pre-flight check' })).toBeTruthy();
  });

  it('keeps the view switch and the address in step and follows links into the page', async () => {
    renderRouted('/jobs/apply/ai');
    const location = () => screen.getByTestId('location').textContent;
    const selected = (name: RegExp) =>
      screen.getByRole('tab', { name }).getAttribute('aria-selected') === 'true';

    expect(await screen.findByRole('heading', { name: 'Current applications' })).toBeTruthy();
    expect(selected(/Apply/)).toBe(true);
    fireEvent.click(screen.getByRole('radio', { name: 'Companies' }));
    expect(await screen.findByRole('heading', { name: 'Companies' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'All companies' }).getAttribute('href')).toBe(
      '/jobs/search',
    );
    await openSavedStage();
    expect(screen.getByRole('heading', { name: 'Add from saved jobs' })).toBeTruthy();

    fireEvent.click(screen.getByRole('tab', { name: /Setup/ }));
    await waitFor(() => expect(location()).toBe('/jobs/apply/ai?view=setup'));

    // The sidebar's AI Apply link, followed from Setup, returns to Apply.
    fireEvent.click(screen.getByRole('link', { name: 'Sidebar AI Apply' }));
    await waitFor(() => expect(selected(/Apply/)).toBe(true));
    expect(location()).toBe('/jobs/apply/ai');

    // A pinned run selects that run on Apply even when the page is already open.
    fireEvent.click(screen.getByRole('link', { name: 'Pinned run' }));
    await waitFor(() => expect(selected(/Apply/)).toBe(true));
    await waitFor(() => expect(location()).toBe('/jobs/apply/ai?run=run-q'));
  });

  it('opens a failed run from a notification outside the recent activity window', async () => {
    api.getAIApplyRun.mockResolvedValue(
      run({
        id: 'old-failure',
        status: 'failed',
        jobTitle: 'Older role',
        reason: 'The page timed out.',
      }),
    );
    renderRouted('/jobs/apply/ai?run=old-failure');
    await waitFor(() => expect(api.getAIApplyRun).toHaveBeenCalled());
    expect((await screen.findAllByText(/Older role/)).length).toBeGreaterThan(0);
    expect(api.getAIApplyRun).toHaveBeenCalledWith('old-failure', expect.any(AbortSignal));
    await waitFor(() =>
      expect(screen.getByTestId('location').textContent).toBe(
        '/jobs/apply/ai?run=old-failure&view=activity',
      ),
    );
  });

  it('re-selects a pinned run when its link is followed again after another pick', async () => {
    renderRouted('/jobs/apply/ai?run=run-q');
    const inspecting = () =>
      within(screen.getByRole('region', { name: 'Current applications' }))
        .getAllByRole('button', { pressed: true })
        .map((button) => button.closest('[data-selected]')?.textContent ?? '');
    await waitFor(() =>
      expect(inspecting()).toEqual([expect.stringContaining('Platform Engineer')]),
    );

    // Inspect another run, then a tab round trip (the page's own address rewrites).
    fireEvent.click(screen.getByRole('button', { name: 'Data Engineer at Acme' }));
    expect(inspecting()).toEqual([expect.stringContaining('Data Engineer')]);
    fireEvent.click(screen.getByRole('tab', { name: /Activity/ }));
    fireEvent.click(screen.getByRole('tab', { name: /Apply/ }));
    await waitFor(() =>
      expect(screen.getByRole('tab', { name: /Apply/ }).getAttribute('aria-selected')).toBe('true'),
    );
    expect(inspecting()).toEqual([expect.stringContaining('Data Engineer')]);

    // The pinned run's link names the run the address already carries; it still picks it.
    fireEvent.click(screen.getByRole('link', { name: 'Pinned run' }));
    await waitFor(() =>
      expect(inspecting()).toEqual([expect.stringContaining('Platform Engineer')]),
    );
  });

  describe('with an answer typed in the inspector', () => {
    const confirm = vi.fn(() => false);
    const answerField = () =>
      screen.queryByLabelText<HTMLTextAreaElement>('Your reusable answer')?.value;

    /** Types into the run that needs an answer first, or into the one picked by `title`. */
    async function typeAnswer(title?: string) {
      const reason = 'unknown-field:Do you require visa sponsorship?';
      api.getAIApplyOverview.mockResolvedValue(
        overview({
          runs: [
            run({
              id: 'run-first',
              status: 'needs_user',
              reason,
              jobTitle: 'Data Engineer',
              queuedAt: '2026-11-11T12:01:00Z',
            }),
            run({
              id: 'run-second',
              status: 'needs_user',
              reason,
              jobTitle: 'Data Analyst',
              queuedAt: '2026-11-11T12:00:00Z',
            }),
          ],
        }),
      );
      api.getEmailApplyReviews.mockResolvedValue({
        reviews: [
          {
            id: 'email-review-1',
            applicationId: 'app-email-1',
            jobTitle: 'Site Lead',
            jobCompany: 'Globex',
            toAddress: 'jobs@globex.example',
            kind: 'content',
            createdAt: '2026-11-11T12:00:00Z',
          },
        ],
        hasMore: false,
      });
      renderPage();
      if (title) fireEvent.click(await screen.findByRole('button', { name: `${title} at Acme` }));
      fireEvent.change(await screen.findByLabelText('Your reusable answer'), {
        target: { value: 'No sponsorship needed' },
      });
    }

    beforeEach(() => {
      confirm.mockReset().mockReturnValue(false);
      vi.stubGlobal('confirm', confirm);
    });
    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it.each([
      [
        'the canvas toggle',
        () => fireEvent.click(screen.getByRole('radio', { name: 'Companies' })),
      ],
      ['the D key', () => fireEvent.keyDown(document.body, { key: 'd' })],
      ['the J key', () => fireEvent.keyDown(document.body, { key: 'j' })],
      [
        'Needs you',
        () => {
          const pill = screen.getByRole('button', { name: /Needs you/ });
          if (pill.getAttribute('aria-pressed') === 'true') fireEvent.click(pill);
          fireEvent.click(pill);
        },
      ],
      [
        'Choose saved roles',
        () => fireEvent.click(screen.getByRole('button', { name: 'Choose saved roles' })),
      ],
      ['the Activity tab', () => fireEvent.click(screen.getByRole('tab', { name: /Activity/ }))],
      ['a held email', () => fireEvent.click(screen.getByRole('button', { name: /Site Lead/ }))],
    ])('asks once before %s drops it', async (_name, leave) => {
      await typeAnswer('Data Analyst');
      leave();
      await act(async () => {});
      expect(confirm).toHaveBeenCalledTimes(1);
      expect(answerField()).toBe('No sponsorship needed');

      confirm.mockReturnValue(true);
      leave();
      await waitFor(() => expect(answerField() ?? '').toBe(''));
      expect(confirm).toHaveBeenCalledTimes(2);
    });

    it('does not ask when the run already on screen is picked', async () => {
      await typeAnswer();
      fireEvent.click(screen.getByRole('button', { name: 'Data Engineer at Acme' }));
      expect(confirm).not.toHaveBeenCalled();
      expect(answerField()).toBe('No sponsorship needed');
    });

    it('asks before a run replaces a held email with a typed note', async () => {
      await typeAnswer();
      fireEvent.change(screen.getByLabelText('Your reusable answer'), { target: { value: '' } });
      fireEvent.click(screen.getByRole('button', { name: /Site Lead/ }));
      const note = () =>
        screen.queryByRole<HTMLTextAreaElement>('textbox', { name: 'What did you check?' });
      await waitFor(() => expect(note()).toBeTruthy());
      fireEvent.change(note()!, { target: { value: 'Asked the recruiter.' } });
      const pickRun = () =>
        fireEvent.click(screen.getByRole('button', { name: 'Data Engineer at Acme' }));
      pickRun();
      await act(async () => {});
      expect(confirm).toHaveBeenCalledOnce();
      expect(note()?.value).toBe('Asked the recruiter.');
      confirm.mockReturnValue(true);
      pickRun();
      await waitFor(() => expect(note()).toBeNull());
      expect(confirm).toHaveBeenCalledTimes(2);
    });

    it('leaves the single-key shortcuts to an open alert dialog', async () => {
      await typeAnswer();
      const question = document.createElement('div');
      question.setAttribute('role', 'alertdialog');
      document.body.append(question);
      try {
        fireEvent.keyDown(document.body, { key: 'd' });
        expect(confirm).not.toHaveBeenCalled();
        expect(answerField()).toBe('No sponsorship needed');
      } finally {
        question.remove();
      }
    });
  });

  it('maps older deck bookmarks to employer boards without queuing a job', async () => {
    renderRouted('/jobs/apply/ai?view=deck');
    expect(await screen.findByRole('heading', { name: 'Companies' })).toBeTruthy();
    expect(api.autopickAIApply).not.toHaveBeenCalled();
    expect(api.queueAIApply).not.toHaveBeenCalled();
  });

  it('reopens Activity with the filters in the address and drops them with the tab', async () => {
    api.searchAIApplyRuns.mockResolvedValue({ runs: [], hasMore: false });
    renderRouted('/jobs/apply/ai?view=activity&q=Platform&status=failed&source=auto&sort=oldest');
    const status = (await screen.findByRole('combobox', {
      name: 'Activity status',
    })) as HTMLSelectElement;
    expect(status.value).toBe('failed');
    expect(
      (screen.getByRole('searchbox', { name: 'Search activity' }) as HTMLInputElement).value,
    ).toBe('Platform');
    await waitFor(() =>
      expect(api.searchAIApplyRuns).toHaveBeenCalledWith(
        { query: 'Platform', status: 'failed', origin: 'auto', oldestFirst: true },
        expect.any(AbortSignal),
      ),
    );

    fireEvent.click(screen.getByRole('tab', { name: /Apply/ }));
    await waitFor(() => expect(screen.getByTestId('location').textContent).toBe('/jobs/apply/ai'));
    fireEvent.click(screen.getByRole('tab', { name: /Activity/ }));
    await waitFor(() =>
      expect(screen.getByTestId('location').textContent).toBe('/jobs/apply/ai?view=activity'),
    );
    expect(
      (screen.getByRole('combobox', { name: 'Activity status' }) as HTMLSelectElement).value,
    ).toBe('all');
  });

  it('presses a stat pill only while Apply shows its filter', async () => {
    renderRouted('/jobs/apply/ai?view=activity');
    const stats = () => screen.getByRole('group', { name: 'AI Apply status' });
    const queued = () => within(stats()).getByRole('button', { name: /Queued/ });
    await screen.findByRole('group', { name: 'AI Apply status' });

    // Empty counts are hidden. Sent opens Activity without setting a queue filter.
    fireEvent.click(within(stats()).getByRole('button', { name: '1 more: AI Apply status' }));
    const folded = await screen.findByRole('dialog', { name: '+1' });
    expect(within(folded).getByRole('button', { name: /Sent/ }).hasAttribute('aria-pressed')).toBe(
      false,
    );
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '+1' })).toBeNull());
    expect(queued().getAttribute('aria-pressed')).toBe('false');

    fireEvent.click(queued());
    expect(screen.getByRole('tab', { name: /Apply/ }).getAttribute('aria-selected')).toBe('true');
    expect(queued().getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(screen.getByRole('tab', { name: /Activity/ }));
    expect(queued().getAttribute('aria-pressed')).toBe('false');
    // Unpressed means "click to filter": from Activity it turns the filter on, not off.
    fireEvent.click(queued());
    expect(queued().getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(queued());
    expect(queued().getAttribute('aria-pressed')).toBe('false');
  });

  it('renders identity, site accounts, and preferences together in unified Setup', async () => {
    renderPage('/jobs/apply/ai?view=setup');
    expect(await screen.findByText('sam.k2x9@careers.linearbits.com')).toBeTruthy();
    expect(screen.queryByRole('navigation', { name: 'Setup sections' })).toBeNull();
    const input = await screen.findByRole('textbox', { name: 'Draft targeting' });
    fireEvent.change(input, { target: { value: 'Senior Java' } });
    expect(
      (screen.getByRole('textbox', { name: 'Draft targeting' }) as HTMLInputElement).value,
    ).toBe('Senior Java');
  });

  it('keeps automation, the extension and match preferences in one Setup column', async () => {
    renderRouted('/jobs/apply/ai?view=setup');
    expect(
      await screen.findByRole('switch', { name: 'Let AI Apply submit applications' }),
    ).toBeTruthy();
    expect(document.getElementById('automation')).toBeTruthy();
    expect(document.getElementById('extension')?.textContent).toContain('extension panel');
    expect(document.getElementById('apply-preferences')?.textContent).toContain(
      'apply preferences',
    );
    const kit = screen.getByRole('navigation', { name: 'Application kit' });
    expect(within(kit).getByRole('link', { name: 'Answers' }).getAttribute('href')).toBe(
      '/jobs/apply/profile#answers',
    );
  });

  it('opens the saved jobs chooser from direct capture and waits for explicit selection', async () => {
    renderRouted('/jobs/apply/ai?view=saved');
    expect(await screen.findByRole('heading', { name: 'Add from saved jobs' })).toBeTruthy();
    expect(api.queueAIApply).not.toHaveBeenCalled();
  });

  it('shows a reachable recovery path when the installed Companion stops responding', async () => {
    bridge.state.installed = true;
    api.getAIApplyOverview.mockResolvedValue(overview({ runner: { connected: false } }));
    renderPage();
    const strip = await screen.findByRole('region', { name: 'Live runner' });
    expect(within(strip).getByText('Extension not responding')).toBeTruthy();
    expect(within(strip).getByRole('link', { name: 'Check extension' })).toBeTruthy();
    await openEngineMenu();
    expect(await screen.findByText(/Companion is not responding in this Chrome/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Check Companion' })).toBeTruthy();
  });

  it('clears the previous account’s workspace when the session changes', async () => {
    api.getAIApplyOverview.mockImplementation(() =>
      Promise.resolve(
        auth.profileId === 'account-a'
          ? overview()
          : overview({
              identity: {
                email: 'new@careers.linearbits.com',
                inboxStatus: 'active',
                username: 'samrivera4821',
                secretsReady: true,
              },
            }),
      ),
    );
    const view = renderPage();
    fireEvent.click(await screen.findByRole('tab', { name: 'Setup' }));
    expect(await screen.findByText('sam.k2x9@careers.linearbits.com')).toBeTruthy();

    auth.identityEpoch = 2;
    auth.profileId = 'account-b';
    view.rerender(
      <MemoryRouter>
        <AIApplyPage />
      </MemoryRouter>,
    );

    expect(screen.queryByText('sam.k2x9@careers.linearbits.com')).toBeNull();
    fireEvent.click(await screen.findByRole('tab', { name: 'Setup' }));
    expect(await screen.findByText('new@careers.linearbits.com')).toBeTruthy();
  });

  it('refreshes site accounts when Setup opens after the runner changes them', async () => {
    api.getAIApplyOverview
      .mockResolvedValueOnce(overview({ accounts: [] }))
      .mockResolvedValueOnce(overview());
    renderPage();
    await screen.findByRole('heading', { name: 'AI Apply' });
    fireEvent.click(screen.getByRole('tab', { name: 'Setup' }));
    expect(await screen.findByText('Acme (Workday)')).toBeTruthy();
    expect(api.getAIApplyOverview).toHaveBeenCalledTimes(2);
  });

  it('keeps a large site account list compact and searchable', async () => {
    const account = overview().accounts[0]!;
    const accounts = Array.from({ length: 45 }, (_, index) => ({
      ...account,
      id: `acct-${index}`,
      siteKey: `site-${index}`,
      siteLabel: `Company ${index}`,
    }));
    api.getAIApplyOverview.mockResolvedValue(overview({ accounts }));
    renderPage();
    fireEvent.click(await screen.findByRole('tab', { name: 'Setup' }));
    const region = await screen.findByRole('region', { name: 'Site accounts' });
    expect(within(region).getAllByRole('listitem')).toHaveLength(20);
    fireEvent.click(within(region).getByRole('button', { name: 'Show 20 more accounts' }));
    expect(within(region).getAllByRole('listitem')).toHaveLength(40);
    fireEvent.change(within(region).getByRole('searchbox', { name: 'Search site accounts' }), {
      target: { value: 'Company 44' },
    });
    expect(within(region).getByText('Company 44')).toBeTruthy();
    expect(within(region).getAllByRole('listitem')).toHaveLength(1);
    fireEvent.change(within(region).getByRole('searchbox', { name: 'Search site accounts' }), {
      target: { value: 'No such company' },
    });
    expect(within(region).getByText('No matching site accounts.')).toBeTruthy();
  });

  it('keeps active runs in Queue and completed history in Activity', async () => {
    renderPage();
    expect(await screen.findByRole('region', { name: 'Needs you' })).toBeTruthy();
    await openEngineMenu();
    // The balance already holds the active runs' credits: nothing more comes off it.
    expect(screen.getByText('Can queue').nextElementSibling?.textContent).toBe('7');
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByText('Can queue')).toBeNull());
    const needs = screen.getByRole('region', { name: 'Needs you' });
    expect(within(needs).getByText('Data Engineer')).toBeTruthy();
    expect(within(needs).getByText('The site asked for a CAPTCHA.')).toBeTruthy();
    // The blocker's guidance lives once, in the inspector beside the list.
    const inspector = screen.getByRole('complementary', { name: 'Run inspector' });
    expect(within(inspector).getByText('Human verification (CAPTCHA) required')).toBeTruthy();
    expect(within(needs).queryByRole('link', { name: 'Open' })).toBeNull();
    expect(screen.queryByText('SRE')).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: /Activity/ }));
    const history = screen.getByRole('region', { name: 'Activity results' });
    expect(within(history).getByText('SRE')).toBeTruthy();
    fireEvent.click(within(history).getByRole('button', { name: 'SRE at Acme' }));
    expect(
      within(screen.getByRole('complementary', { name: 'Run inspector' })).getByText(
        'Thank you for applying!',
      ),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: 'Setup' }));
    expect(await screen.findByText('sam.k2x9@careers.linearbits.com')).toBeTruthy();
    expect(screen.getByText('Acme (Workday)')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Cover letters' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Answers' }).getAttribute('href')).toBe(
      '/jobs/apply/profile#answers',
    );
  });

  it('asks for outcome review when a runner loses contact near Submit', async () => {
    api.getAIApplyOverview.mockResolvedValueOnce(
      overview({
        runs: [run({ id: 'run-uncertain', status: 'needs_user', reason: 'uncertain-submit' })],
        counts: { needs_user: 1 },
      }),
    );
    renderPage();
    const needs = await screen.findByRole('region', { name: 'Needs you' });
    expect(
      within(needs).getByText(/Check the employer site or confirmation email before retrying/),
    ).toBeTruthy();
    expect(within(needs).queryByRole('button', { name: /^Retry/ })).toBeNull();
    fireEvent.click(
      within(needs).getByRole('button', { name: /Review outcome for Platform Engineer/ }),
    );
    expect(api.retryAIApplyRun).not.toHaveBeenCalled();
    const inspector = screen.getByRole('complementary', { name: 'Run inspector' });
    const retry = within(inspector).getByRole('button', { name: 'Confirm & Retry' });
    expect(retry.hasAttribute('disabled')).toBe(true);
    fireEvent.click(
      within(inspector).getByRole('checkbox', { name: /I checked .* was not submitted/ }),
    );
    fireEvent.click(retry);
    await waitFor(() => expect(api.retryAIApplyRun).toHaveBeenCalledWith('run-uncertain', true));
  });

  it('records a confirmed submission after canceling a run that reached Submit', async () => {
    api.getAIApplyOverview.mockResolvedValueOnce(
      overview({
        runs: [
          run({
            id: 'run-canceled-submit',
            status: 'canceled',
            reason: 'canceled by you',
            steps: [{ at: new Date().toISOString(), step: 'submit' }],
          }),
        ],
        counts: { canceled: 1 },
      }),
    );
    api.completeAIApplyRun.mockResolvedValue(
      run({ id: 'run-canceled-submit', status: 'submitted' }),
    );
    renderPage();
    fireEvent.click(await screen.findByRole('tab', { name: 'Activity' }));
    await screen.findByRole('region', { name: 'Activity results' });
    await chooseRunAction('Platform Engineer', 'Review outcome');
    const inspector = screen.getByRole('complementary', { name: 'Run inspector' });
    fireEvent.click(within(inspector).getByRole('button', { name: 'It was submitted' }));
    await waitFor(() => expect(api.completeAIApplyRun).toHaveBeenCalledWith('run-canceled-submit'));
    expect(api.retryAIApplyRun).not.toHaveBeenCalled();
  });

  it('expands a queue beyond the live window and keeps the later run after refresh', async () => {
    const firstHundred = Array.from({ length: 100 }, (_, index) =>
      run({ id: `run-${index}`, jobTitle: `Role ${index}`, status: 'queued' }),
    );
    const last = run({
      id: 'run-last',
      jobTitle: 'Last queued role',
      status: 'queued',
      queuedAt: new Date(Date.now() + 60_000).toISOString(),
    });
    api.getAIApplyOverview.mockResolvedValue(
      overview({ runs: firstHundred, counts: { queued: 101 } }),
    );
    api.getAIApplyActivity.mockResolvedValue({ runs: firstHundred, counts: { queued: 101 } });
    api.getAIApplyActive.mockResolvedValue({ runs: [...firstHundred, last] });
    renderPage();
    fireEvent.click(
      await screen.findByRole('button', { name: 'Load 50 more active applications' }),
    );
    expect(await screen.findByText('Last queued role')).toBeTruthy();
    expect(api.getAIApplyActive).toHaveBeenCalledWith(150);
    expect(screen.getByText(/Showing 101 of 101 active applications/)).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: /Activity/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Refresh activity' }));
    await waitFor(() => expect(api.getAIApplyActivity).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole('tab', { name: 'Apply' }));
    expect(screen.getByText('Last queued role')).toBeTruthy();
  });

  it('refreshes an expanded queue with only the runs changed since the server cursor', async () => {
    const firstHundred = Array.from({ length: 100 }, (_, index) =>
      run({ id: `run-${index}`, jobTitle: `Role ${index}`, status: 'queued' }),
    );
    const oldest = run({
      id: 'run-oldest',
      jobTitle: 'Older queued role',
      status: 'queued',
      queuedAt: '2026-01-01T00:00:00Z',
    });
    api.getAIApplyOverview.mockResolvedValue(
      overview({ runs: firstHundred, counts: { queued: 101 } }),
    );
    api.getAIApplyActivity.mockResolvedValue({ runs: firstHundred, counts: { queued: 101 } });
    api.getAIApplyActive.mockImplementation(async (_limit: number, since?: string) =>
      since
        ? {
            runs: [
              { ...oldest, status: 'submitted' },
              run({ id: 'run-new', jobTitle: 'Brand new role', status: 'queued' }),
            ],
            cursor: 'cursor-2',
            activeTotal: 101,
            incremental: true,
          }
        : { runs: [...firstHundred, oldest], cursor: 'cursor-1', activeTotal: 101 },
    );
    renderPage();
    // A hundred rows render slowly on a loaded machine: wait on the rows, not the clock.
    fireEvent.click(
      await screen.findByRole(
        'button',
        { name: 'Load 50 more active applications' },
        { timeout: SLOW_RENDER_MS },
      ),
    );
    const current = screen.getByRole('region', { name: 'Current applications' });
    expect(
      await within(current).findByText('Older queued role', undefined, { timeout: SLOW_RENDER_MS }),
    ).toBeTruthy();
    // findBy* resolves on paint, one flush before the passive effect that
    // re-subscribes the visibility listener with the expanded limit.
    await act(async () => {});

    await act(async () => {
      fireEvent(document, new Event('visibilitychange'));
    });
    await waitFor(() => expect(api.getAIApplyActive).toHaveBeenCalledTimes(2), {
      timeout: SLOW_RENDER_MS,
    });
    expect(
      await within(current).findByText('Brand new role', undefined, { timeout: SLOW_RENDER_MS }),
    ).toBeTruthy();
    expect(api.getAIApplyActive).toHaveBeenLastCalledWith(150, 'cursor-1');
    await waitFor(() => expect(screen.queryByText('Older queued role')).toBeNull(), {
      timeout: SLOW_RENDER_MS,
    });
  });

  it('reloads the expanded queue in full when the server refuses its cursor', async () => {
    const firstHundred = Array.from({ length: 100 }, (_, index) =>
      run({ id: `run-${index}`, jobTitle: `Role ${index}`, status: 'queued' }),
    );
    const last = run({
      id: 'run-last',
      jobTitle: 'Last queued role',
      status: 'queued',
      queuedAt: new Date(Date.now() + 60_000).toISOString(),
    });
    api.getAIApplyOverview.mockResolvedValue(
      overview({ runs: firstHundred, counts: { queued: 101 } }),
    );
    api.getAIApplyActivity.mockResolvedValue({ runs: firstHundred, counts: { queued: 101 } });
    api.getAIApplyActive.mockImplementation(async (_limit: number, since?: string) => {
      if (since) throw new Error('expired active cursor');
      return { runs: [...firstHundred, last], cursor: 'cursor-1', activeTotal: 101 };
    });
    renderPage();
    fireEvent.click(
      await screen.findByRole('button', { name: 'Load 50 more active applications' }),
    );
    expect(await screen.findByText('Last queued role')).toBeTruthy();
    // findBy* resolves on paint, one flush before the passive effect that
    // re-subscribes the visibility listener with the expanded limit.
    await act(async () => {});

    await act(async () => {
      fireEvent(document, new Event('visibilitychange'));
    });
    await waitFor(() => expect(api.getAIApplyActive).toHaveBeenCalledTimes(3));
    expect(api.getAIApplyActive.mock.calls.map((call) => call.length)).toEqual([1, 2, 1]);
    expect(screen.getByText('Last queued role')).toBeTruthy();
    expect(screen.queryByText(/could not be loaded/)).toBeNull();
  });

  it('checks all open application IDs before offering saved jobs when the live window is full', async () => {
    const firstHundred = Array.from({ length: 100 }, (_, index) =>
      run({ id: `run-${index}`, applicationId: `app-${index}`, jobTitle: `Role ${index}` }),
    );
    api.getAIApplyOverview.mockResolvedValue(
      overview({ runs: firstHundred, counts: { queued: 101 } }),
    );
    listApplicationsStrict.mockResolvedValue({
      applications: [
        { id: 'app-hidden', status: 'saved', jobTitle: 'Already queued', jobCompany: 'Acme' },
        { id: 'app-ready', status: 'saved', jobTitle: 'Ready role', jobCompany: 'Globex' },
      ],
      total: 2,
    });
    let resolveOpen!: (items: { applicationId: string; runId: string }[]) => void;
    api.getAIApplyOpenApplications.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveOpen = resolve;
        }),
    );
    renderPage();
    await openSavedStage();
    expect(
      await screen.findByText('Checking queued jobs before showing saved roles…'),
    ).toBeTruthy();
    expect(screen.queryByRole('checkbox', { name: 'Select Already queued at Acme' })).toBeNull();
    await act(async () => resolveOpen([{ applicationId: 'app-hidden', runId: 'run-hidden' }]));
    expect(
      await screen.findByRole('checkbox', { name: 'Select Ready role at Globex' }),
    ).toBeTruthy();
    expect(screen.queryByRole('checkbox', { name: 'Select Already queued at Acme' })).toBeNull();
    expect(api.getAIApplyOpenApplications).toHaveBeenCalledTimes(1);
  });

  it('waits until the tab is visible before checking older active jobs', async () => {
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    try {
      api.getAIApplyOverview.mockResolvedValue(
        overview({ runs: [run({ id: 'visible-run' })], counts: { queued: 101 } }),
      );
      renderPage();
      await openSavedStage();
      expect(
        await screen.findByText('Checking queued jobs before showing saved roles…'),
      ).toBeTruthy();
      expect(api.getAIApplyOpenApplications).not.toHaveBeenCalled();

      visibility.mockReturnValue('visible');
      fireEvent(document, new Event('visibilitychange'));
      await waitFor(() => expect(api.getAIApplyOpenApplications).toHaveBeenCalledTimes(1));
      expect(
        await screen.findByRole('checkbox', { name: 'Select Backend Engineer at Globex' }),
      ).toBeTruthy();
    } finally {
      visibility.mockRestore();
    }
  });

  it('pauses the picker and offers a retry when the active-ID check fails', async () => {
    api.getAIApplyOverview.mockResolvedValue(
      overview({ runs: [run({ id: 'visible-run' })], counts: { queued: 101 } }),
    );
    api.getAIApplyOpenApplications
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce([]);
    renderPage();
    await openSavedStage();
    expect(
      await screen.findByText(
        'Could not check older active applications. Retry before sending saved jobs.',
      ),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'AI Apply' }).hasAttribute('disabled')).toBe(true);
    expect(
      screen.queryByRole('checkbox', { name: 'Select Backend Engineer at Globex' }),
    ).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Retry check' }));
    expect(
      await screen.findByRole('checkbox', { name: 'Select Backend Engineer at Globex' }),
    ).toBeTruthy();
    expect(api.getAIApplyOpenApplications).toHaveBeenCalledTimes(2);
  });

  it('keeps selected jobs visible but stops sending when their saved list is stale', async () => {
    listApplicationsStrict.mockResolvedValue({
      applications: Array.from({ length: 100 }, (_, index) => ({
        id: `saved-${index}`,
        status: 'saved',
        jobTitle: `Role ${index}`,
        jobCompany: 'Globex',
      })),
      total: 150,
      limit: 100,
      offset: 0,
    });
    renderPage();
    await openSavedStage();
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Select Role 0 at Globex' }));
    const send = screen.getByRole('button', { name: 'AI Apply (1)' }) as HTMLButtonElement;
    expect(send.disabled).toBe(false);

    listApplicationsStrict.mockRejectedValueOnce(new Error('offline'));
    fireEvent.click(screen.getByRole('button', { name: 'Refresh saved jobs' }));
    expect(await screen.findByText('Saved jobs could not be loaded. Try again.')).toBeTruthy();
    expect(screen.getByRole('checkbox', { name: 'Select Role 0 at Globex' })).toBeTruthy();
    expect(send.disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Load more' }) as HTMLButtonElement).disabled).toBe(
      true,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(send.disabled).toBe(false));
  });

  it('refreshes saved jobs on tab return and drops a selection no longer saved', async () => {
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    try {
      renderPage();
      await openSavedStage();
      fireEvent.click(
        await screen.findByRole('checkbox', { name: 'Select Backend Engineer at Globex' }),
      );
      expect(screen.getByRole('button', { name: 'AI Apply (1)' })).toBeTruthy();
      expect(listApplicationsStrict).toHaveBeenCalledTimes(1);

      fireEvent(document, new Event('visibilitychange'));
      expect(listApplicationsStrict).toHaveBeenCalledTimes(1);
      listApplicationsStrict.mockResolvedValueOnce({
        applications: [
          { id: 'app-new', status: 'saved', jobTitle: 'New role', jobCompany: 'Globex' },
        ],
        total: 1,
      });
      visibility.mockReturnValue('visible');
      fireEvent(document, new Event('visibilitychange'));
      expect(
        await screen.findByRole('checkbox', { name: 'Select New role at Globex' }),
      ).toBeTruthy();
      expect(
        screen.queryByRole('checkbox', { name: 'Select Backend Engineer at Globex' }),
      ).toBeNull();
      expect((screen.getByRole('button', { name: 'AI Apply' }) as HTMLButtonElement).disabled).toBe(
        true,
      );
    } finally {
      visibility.mockRestore();
    }
  });

  it('bounds a large saved-job list while preserving selections across scrolling', async () => {
    listApplicationsStrict.mockImplementation(({ offset }: { offset: number }) =>
      Promise.resolve({
        applications: Array.from({ length: 100 }, (_, index) => ({
          id: `saved-${offset + index}`,
          status: 'saved',
          jobTitle: `Role ${offset + index}`,
          jobCompany: 'Globex',
        })),
        total: 200,
        limit: 100,
        offset,
      }),
    );
    const view = renderPage();
    await openSavedStage();
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Select Role 0 at Globex' }));
    fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
    const saved = screen.getByRole('region', { name: 'Saved jobs' });
    await waitFor(() => expect(within(saved).getAllByRole('listitem').length).toBeLessThan(20));
    expect(saved.getAttribute('tabindex')).toBe('0');
    expect(screen.getByRole('button', { name: 'AI Apply (1)' })).toBeTruthy();

    virtualWindow.start = 100;
    view.rerender(
      <MemoryRouter>
        <AIApplyPage />
      </MemoryRouter>,
    );
    expect(screen.queryByRole('checkbox', { name: 'Select Role 0 at Globex' })).toBeNull();
    expect(screen.getByRole('button', { name: 'AI Apply (1)' })).toBeTruthy();

    virtualWindow.start = 0;
    view.rerender(
      <MemoryRouter>
        <AIApplyPage />
      </MemoryRouter>,
    );
    expect(
      (screen.getByRole('checkbox', { name: 'Select Role 0 at Globex' }) as HTMLInputElement)
        .checked,
    ).toBe(true);
  });

  it('uses a clear queue state when only completed history remains', async () => {
    api.getAIApplyOverview.mockResolvedValueOnce(
      overview({
        runs: [run({ id: 'run-done', status: 'submitted', jobTitle: 'SRE' })],
        counts: { submitted: 1 },
      }),
    );
    renderPage();
    const current = await screen.findByRole('region', { name: 'Current applications' });
    expect(within(current).getByText('No applications need attention right now.')).toBeTruthy();
    expect(within(current).queryByText('SRE')).toBeNull();
    fireEvent.click(within(current).getByRole('button', { name: 'View activity' }));
    expect(await screen.findByText('SRE')).toBeTruthy();
  });

  it('loads older completed runs without enlarging the live activity request', async () => {
    const current = run({ id: 'run-current', status: 'submitted', jobTitle: 'Current role' });
    const older = run({
      id: 'run-older',
      status: 'failed',
      jobTitle: 'Older role',
      queuedAt: '2026-11-01T12:00:00Z',
    });
    api.getAIApplyOverview.mockResolvedValueOnce(
      overview({ runs: [current], counts: { submitted: 1, failed: 1 } }),
    );
    api.getAIApplyActivity.mockResolvedValue({
      runs: [current],
      counts: { submitted: 1, failed: 1 },
    });
    api.getAIApplyHistory.mockResolvedValue({ runs: [older], hasMore: false });
    renderPage();
    fireEvent.click(await screen.findByRole('tab', { name: 'Activity' }));
    fireEvent.click(screen.getByRole('button', { name: 'Load older activity' }));
    expect(await screen.findByText('Older role')).toBeTruthy();
    expect(api.getAIApplyHistory).toHaveBeenCalledWith({ at: current.queuedAt, id: current.id });
    expect(screen.queryByRole('button', { name: 'Load older activity' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Refresh activity' }));
    await waitFor(() => expect(api.getAIApplyActivity).toHaveBeenCalledTimes(1));
    expect(screen.getByText('Older role')).toBeTruthy();
  });

  it('restarts history after a new completed run arrives outside the live window', async () => {
    const current = run({ id: 'run-current', status: 'submitted', jobTitle: 'Current role' });
    const older = run({ id: 'run-older', status: 'failed', jobTitle: 'Older role' });
    const newRun = run({ id: 'run-new', status: 'submitted', jobTitle: 'Newer role' });
    const before = overview({ runs: [current], counts: { submitted: 1, failed: 1 } });
    const after = overview({ runs: [current], counts: { submitted: 2, failed: 1 } });
    api.getAIApplyOverview.mockResolvedValueOnce(before).mockResolvedValue(after);
    api.getAIApplyActivity.mockResolvedValue({ runs: [current], counts: after.counts });
    api.getAIApplyHistory
      .mockResolvedValueOnce({ runs: [older], hasMore: false })
      .mockResolvedValueOnce({ runs: [newRun, current, older], hasMore: false });
    renderPage();
    fireEvent.click(await screen.findByRole('tab', { name: 'Activity' }));
    fireEvent.click(screen.getByRole('button', { name: 'Load older activity' }));
    expect(await screen.findByText('Older role')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Refresh activity' }));
    await waitFor(() => expect(screen.queryByText('Older role')).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'Load older activity' }));
    expect(await screen.findByText('Newer role')).toBeTruthy();
    expect(api.getAIApplyHistory).toHaveBeenNthCalledWith(2, undefined);
    expect(screen.getByText('Older role')).toBeTruthy();
  });

  it('refreshes expanded Queue when an older active run finishes outside the live window', async () => {
    const live = Array.from({ length: 100 }, (_, index) =>
      run({ id: `run-live-${index}`, jobTitle: `Role ${index}` }),
    );
    const older = run({ id: 'run-older-active', jobTitle: 'Older queued role' });
    const before = overview({ runs: live, counts: { queued: 101, submitted: 0 } });
    const after = overview({ runs: live, counts: { queued: 100, submitted: 1 } });
    api.getAIApplyOverview.mockResolvedValueOnce(before).mockResolvedValue(after);
    let releaseStalePage!: (page: { runs: AIApplyRun[] }) => void;
    api.getAIApplyActive
      .mockImplementationOnce(
        () =>
          new Promise<{ runs: AIApplyRun[] }>((resolve) => {
            releaseStalePage = resolve;
          }),
      )
      .mockResolvedValue({ runs: live });
    api.getAIApplyActivity.mockResolvedValue({ runs: live, counts: after.counts });

    renderPage();
    await screen.findByRole('region', { name: 'Current applications' });
    fireEvent.click(screen.getByRole('button', { name: 'Load 50 more active applications' }));
    expect(api.getAIApplyActive).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('tab', { name: 'Activity' }));
    fireEvent.click(screen.getByRole('button', { name: 'Refresh activity' }));
    await waitFor(() => expect(api.getAIApplyActivity).toHaveBeenCalledTimes(1));
    await act(async () => releaseStalePage({ runs: [...live, older] }));
    await waitFor(() => expect(api.getAIApplyActive).toHaveBeenCalledTimes(2));
    fireEvent.click(screen.getByRole('tab', { name: 'Apply' }));
    const updated = await screen.findByRole('region', { name: 'Current applications' });
    expect(within(updated).queryByText('Older queued role')).toBeNull();
    expect(screen.getByText(/Showing 100 of 100 active applications/)).toBeTruthy();
  });

  it('retries the requested active page after an expanded Queue read fails', async () => {
    const live = Array.from({ length: 100 }, (_, index) =>
      run({ id: `run-live-${index}`, jobTitle: `Role ${index}` }),
    );
    // Last in the queue, so the inspector keeps showing the first role.
    const older = run({
      id: 'run-older-active',
      jobTitle: 'Older queued role',
      queuedAt: new Date(Date.now() + 60_000).toISOString(),
    });
    const counts = { queued: 101 };
    api.getAIApplyOverview.mockResolvedValue(overview({ runs: live, counts }));
    api.getAIApplyActivity.mockResolvedValue({ runs: live, counts });
    api.getAIApplyActive
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue({ runs: [...live, older] });

    renderPage();
    await screen.findByRole('region', { name: 'Current applications' });
    fireEvent.click(screen.getByRole('button', { name: 'Load 50 more active applications' }));
    expect(
      await screen.findByText('Older queued applications could not be loaded. Try again.'),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('Older queued role')).toBeTruthy();
    expect(api.getAIApplyActive).toHaveBeenNthCalledWith(1, 150);
    expect(api.getAIApplyActive).toHaveBeenNthCalledWith(2, 150);
  });

  it('shows the sign-up identity: apply email and username, each copyable', async () => {
    renderPage();
    fireEvent.click(await screen.findByRole('tab', { name: 'Setup' }));
    expect(await screen.findByText('samrivera4821')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Copy apply email' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Copy username' })).toBeTruthy();
    expect(screen.getByText(/one application email and username/)).toBeTruthy();
  });

  it('reveals a site account password only on request, and offers no shared password', async () => {
    api.revealSiteAccountPassword.mockResolvedValue('Kp7!vQ2xZr9#mT4wYb8_');
    renderPage();
    fireEvent.click(await screen.findByRole('tab', { name: 'Setup' }));
    await screen.findByText('sam.k2x9@careers.linearbits.com');
    expect(
      screen.getByText(/generates and encrypts a unique password for each new account/),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Show site password' })).toBeNull();
    expect(screen.queryByText('Kp7!vQ2xZr9#mT4wYb8_')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show password for Acme (Workday)' }));
    expect(await screen.findByText('Kp7!vQ2xZr9#mT4wYb8_')).toBeTruthy();
    expect(api.revealSiteAccountPassword).toHaveBeenCalledWith('acct-1');
    fireEvent.click(screen.getByRole('button', { name: 'Hide password for Acme (Workday)' }));
    expect(screen.queryByText('Kp7!vQ2xZr9#mT4wYb8_')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show password for Acme (Workday)' }));
    expect(await screen.findByText('Kp7!vQ2xZr9#mT4wYb8_')).toBeTruthy();
    expect(api.revealSiteAccountPassword).toHaveBeenCalledTimes(2);
  });

  it('does not retain a hidden password after copying it', async () => {
    api.revealSiteAccountPassword.mockResolvedValue('copied-secret');
    renderPage();
    fireEvent.click(await screen.findByRole('tab', { name: 'Setup' }));
    const copyButton = await screen.findByRole('button', {
      name: 'Copy password for Acme (Workday)',
    });
    fireEvent.click(copyButton);
    await waitFor(() => expect(api.revealSiteAccountPassword).toHaveBeenCalledTimes(1));
    const showButton = screen.getByRole('button', {
      name: 'Show password for Acme (Workday)',
    }) as HTMLButtonElement;
    await waitFor(() => expect(showButton.disabled).toBe(false));
    expect(screen.queryByText('copied-secret')).toBeNull();
    fireEvent.click(showButton);
    expect(await screen.findByText('copied-secret')).toBeTruthy();
    expect(api.revealSiteAccountPassword).toHaveBeenCalledTimes(2);
  });

  it('updates a changed employer-site password and clears the old revealed value', async () => {
    api.revealSiteAccountPassword.mockResolvedValue('old-secret');
    api.updateSiteAccountPassword.mockResolvedValue({
      ...overview().accounts[0],
      updatedAt: new Date().toISOString(),
    });
    renderPage();
    fireEvent.click(await screen.findByRole('tab', { name: 'Setup' }));
    const accounts = await screen.findByRole('region', { name: 'Site accounts' });
    fireEvent.click(
      within(accounts).getByRole('button', { name: 'Show password for Acme (Workday)' }),
    );
    expect(await within(accounts).findByText('old-secret')).toBeTruthy();
    fireEvent.click(within(accounts).getByRole('button', { name: 'Update password' }));
    fireEvent.change(within(accounts).getByLabelText('New password from this site'), {
      target: { value: 'new-secret' },
    });
    fireEvent.click(within(accounts).getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(api.updateSiteAccountPassword).toHaveBeenCalledWith('acct-1', 'new-secret'),
    );
    expect(await within(accounts).findByText(/Site password updated/)).toBeTruthy();
    expect(within(accounts).queryByText('old-secret')).toBeNull();
  });

  it('moves from Activity to saved roles without making a queue request', async () => {
    renderRouted('/jobs/apply/ai?view=activity');
    fireEvent.click(await screen.findByRole('button', { name: 'Choose saved roles' }));
    expect(await screen.findByRole('heading', { name: 'Add from saved jobs' })).toBeTruthy();
    expect(api.autopickAIApply).not.toHaveBeenCalled();
    expect(api.queueAIApply).not.toHaveBeenCalled();
  });

  it('keeps settings and queue actions from overlapping', async () => {
    bridge.state.installed = true;
    bridge.state.connected = true;
    bridge.state.aiApplyEnabled = true;
    let finishSave!: (value: AIApplyOverview['settings']) => void;
    api.saveAIApplySettings.mockReturnValue(
      new Promise<AIApplyOverview['settings']>((resolve) => {
        finishSave = resolve;
      }),
    );
    renderPage();
    await openEngineMenu();
    fireEvent.click(screen.getByTitle(/^Pause AI Apply/));
    const queue = screen.getByRole('button', { name: /Choose saved roles/ });
    const pauseChrome = screen.getByRole('button', { name: 'Pause Chrome' });
    const runNow = within(screen.getByRole('region', { name: 'Live runner' })).getByRole('button', {
      name: /Start next/,
    });
    expect(queue.hasAttribute('disabled')).toBe(true);
    expect(pauseChrome.hasAttribute('disabled')).toBe(true);
    expect(runNow.hasAttribute('disabled')).toBe(true);
    fireEvent.click(pauseChrome);
    fireEvent.click(runNow);
    expect(bridge.setAiApplyRunner).not.toHaveBeenCalled();
    expect(bridge.runAiApplyNow).not.toHaveBeenCalled();
    finishSave({ enabled: true, mode: 'manual', acceptRequiredConsents: false });
    await waitFor(() => expect(queue.hasAttribute('disabled')).toBe(false));
    expect(pauseChrome.hasAttribute('disabled')).toBe(false);
    expect(runNow.hasAttribute('disabled')).toBe(false);
  });

  it('says the member picks the jobs, whatever mode an account has stored', async () => {
    const data = overview();
    api.getAIApplyOverview.mockResolvedValue({
      ...data,
      settings: { ...data.settings, mode: 'auto' },
    });
    renderPage();
    const pill = await screen.findByRole('button', { name: /^AI Apply engine:/ });
    expect(pill.getAttribute('aria-label')).toBe('AI Apply engine: Engine on');
    fireEvent.click(pill);
    expect(screen.getAllByText(/^You pick the jobs\./).length).toBeGreaterThan(0);
    expect(screen.queryByRole('radiogroup', { name: /mode|How jobs are picked/i })).toBeNull();
    expect(screen.queryByText(/hands-off|Hybrid|Pick for me|Sends matches/i)).toBeNull();
  });

  it('filters recent activity and refreshes it without repeating the full setup read', async () => {
    api.searchAIApplyRuns.mockImplementation(async ({ query }: { query: string }) => ({
      runs: query === 'Platform' ? [run({ id: 'run-q' })] : [],
      hasMore: false,
    }));
    api.getAIApplyActivity.mockResolvedValue({
      counts: overview().counts,
      runs: [
        run({
          id: 'run-live',
          status: 'running',
          jobTitle: 'Cloud Engineer',
          jobCompany: 'Acme',
          steps: [{ at: new Date().toISOString(), step: 'fill', detail: 'Filled profile' }],
        }),
      ],
    });
    renderPage();
    await screen.findByRole('region', { name: 'Needs you' });
    fireEvent.click(screen.getByRole('tab', { name: /Activity/ }));
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search activity' }), {
      target: { value: 'Platform' },
    });
    expect(await screen.findByText('Platform Engineer')).toBeTruthy();
    expect(screen.queryByText('SRE')).toBeNull();
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search activity' }), {
      target: { value: 'no matching role' },
    });
    expect(await screen.findByText('No matching applications')).toBeTruthy();
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search activity' }), {
      target: { value: '' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Refresh activity' }));
    await waitFor(() => expect(screen.getByText('Cloud Engineer')).toBeTruthy());
    expect(api.getAIApplyActivity).toHaveBeenCalledTimes(1);
    expect(api.getAIApplyOverview).toHaveBeenCalledTimes(1);
  });

  it('filters activity to runs picked in hybrid mode', async () => {
    api.searchAIApplyRuns.mockResolvedValue({ runs: [run({ id: 'run-h' })], hasMore: false });
    renderPage();
    await screen.findByRole('region', { name: 'Needs you' });
    fireEvent.click(screen.getByRole('tab', { name: /Activity/ }));
    fireEvent.change(screen.getByRole('combobox', { name: 'Job selection source' }), {
      target: { value: 'hybrid' },
    });
    await waitFor(() =>
      expect(api.searchAIApplyRuns).toHaveBeenCalledWith(
        expect.objectContaining({ origin: 'hybrid' }),
        expect.anything(),
      ),
    );
  });

  it('does not call a submit click a confirmed application', async () => {
    api.getAIApplyOverview.mockResolvedValueOnce(
      overview({
        runs: [
          run({
            status: 'running',
            steps: [{ at: new Date().toISOString(), step: 'submit' }],
          }),
        ],
      }),
    );
    renderPage();
    const progress = await screen.findByRole('progressbar', {
      name: 'Platform Engineer application progress',
    });
    expect(progress.getAttribute('aria-valuenow')).toBe('4');
    expect(progress.getAttribute('aria-valuetext')).toBe('Finishing');
  });

  it('queues selected saved jobs that are not already in AI Apply', async () => {
    api.queueAIApply.mockResolvedValue({
      queued: [run({ id: 'run-new', applicationId: 'app-saved' })],
      newlyQueued: 1,
      skipped: [],
    });
    renderPage();
    await openSavedStage();
    const ready = await screen.findByRole('region', { name: 'Saved jobs ready to send' });
    await within(ready).findByText('Backend Engineer');
    // app-1 already has a queued run; applied jobs are not offered.
    expect(within(ready).queryByText('Old role')).toBeNull();
    expect(within(ready).getAllByRole('checkbox')).toHaveLength(2);
    fireEvent.click(within(ready).getByRole('checkbox', { name: /Backend Engineer/ }));
    fireEvent.click(within(ready).getByRole('button', { name: 'AI Apply (1)' }));
    await waitFor(() =>
      expect(api.queueAIApply).toHaveBeenCalledWith({
        applicationIds: ['app-saved'],
        origin: 'manual',
      }),
    );
    expect(
      await screen.findByText(
        'Queued 1 application. Add Job Companion to this Chrome to start it.',
      ),
    ).toBeTruthy();
    expect(listApplicationsStrict).toHaveBeenCalledWith({ limit: 100, offset: 0, status: 'saved' });
  });

  it('keeps a large skipped-job result compact with reviewable reasons', async () => {
    const applications = Array.from({ length: 25 }, (_, index) => ({
      id: `app-saved-${index}`,
      status: 'saved',
      jobTitle: `Platform Engineer ${index}`,
      jobCompany: 'Example',
    }));
    listApplicationsStrict.mockResolvedValue({
      applications,
      total: applications.length,
      limit: 200,
      offset: 0,
    });
    api.queueAIApply.mockResolvedValue({
      queued: [],
      newlyQueued: 0,
      skipped: applications.map((app) => ({
        id: app.id,
        title: app.jobTitle,
        reason: 'application kit needs review',
      })),
    });
    renderPage();
    await openSavedStage();
    const ready = await screen.findByRole('region', { name: 'Saved jobs ready to send' });
    await within(ready).findByText('Platform Engineer 24');
    fireEvent.click(within(ready).getByRole('checkbox', { name: 'Select visible' }));
    fireEvent.click(within(ready).getByRole('button', { name: 'AI Apply (25)' }));

    expect(await screen.findByText('No new applications queued. Skipped 25.')).toBeTruthy();
    const details = screen.getByText('Review 25 skipped jobs').closest('details');
    expect(details?.open).toBe(false);
    expect(details?.querySelectorAll('li')).toHaveLength(25);
    fireEvent.click(screen.getByText('Review 25 skipped jobs'));
    expect(details?.open).toBe(true);
  });

  it('reports an already-open run without claiming a new application was queued', async () => {
    api.queueAIApply.mockResolvedValue({
      queued: [run({ id: 'run-existing', applicationId: 'app-saved' })],
      newlyQueued: 0,
      skipped: [],
    });
    renderPage();
    await openSavedStage();
    const ready = await screen.findByRole('region', { name: 'Saved jobs ready to send' });
    fireEvent.click(await within(ready).findByRole('checkbox', { name: /Backend Engineer/ }));
    fireEvent.click(within(ready).getByRole('button', { name: 'AI Apply (1)' }));
    expect(await screen.findByText('1 application already in AI Apply.')).toBeTruthy();
    await waitFor(() => expect(within(ready).queryByText('Backend Engineer')).toBeNull());
  });

  it('reports an email application as sent rather than waiting for the browser runner', async () => {
    api.queueAIApply.mockResolvedValue({
      queued: [
        run({ id: 'run-email', applicationId: 'app-saved', channel: 'email', status: 'submitted' }),
      ],
      newlyQueued: 1,
      skipped: [],
    });
    renderPage();
    await openSavedStage();
    const ready = await screen.findByRole('region', { name: 'Saved jobs ready to send' });
    fireEvent.click(await within(ready).findByRole('checkbox', { name: /Backend Engineer/ }));
    fireEvent.click(within(ready).getByRole('button', { name: 'AI Apply (1)' }));
    expect(await screen.findByText('Sent 1 application by email.')).toBeTruthy();
  });

  it('queues a delayed email without enabling the browser runner', async () => {
    bridge.state.installed = true;
    bridge.state.connected = true;
    api.queueAIApply.mockResolvedValue({
      queued: [run({ id: 'held', applicationId: 'app-saved', channel: 'email' })],
      newlyQueued: 1,
      newlyQueuedIds: ['held'],
      skipped: [],
    });
    renderPage();
    await openSavedStage();
    const ready = await screen.findByRole('region', { name: 'Saved jobs ready to send' });
    fireEvent.click(await within(ready).findByRole('checkbox', { name: /Backend Engineer/ }));
    fireEvent.click(within(ready).getByRole('button', { name: 'AI Apply (1)' }));
    expect(await screen.findByText('Queued 1 application.')).toBeTruthy();
    expect(bridge.setAiApplyRunner).not.toHaveBeenCalled();
    expect(bridge.runAiApplyNow).not.toHaveBeenCalled();
  });

  it('hides an existing open run even when it is outside the live activity window', async () => {
    api.getAIApplyOverview.mockResolvedValue(overview({ runs: [], counts: { queued: 101 } }));
    let releaseLookup: (
      applications: { applicationId: string; runId: string }[],
    ) => void = () => {};
    const staleLookup = new Promise<{ applicationId: string; runId: string }[]>((resolve) => {
      releaseLookup = resolve;
    });
    api.getAIApplyOpenApplications.mockResolvedValueOnce([]).mockReturnValueOnce(staleLookup);
    api.queueAIApply.mockResolvedValue({
      queued: [run({ id: 'older-open', applicationId: 'app-saved' })],
      skipped: [],
    });
    renderPage();
    await openSavedStage();
    const ready = await screen.findByRole('region', { name: 'Saved jobs ready to send' });
    fireEvent.click(await within(ready).findByRole('checkbox', { name: /Backend Engineer/ }));
    fireEvent.click(within(ready).getByRole('button', { name: 'AI Apply (1)' }));
    await waitFor(() => expect(api.queueAIApply).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(api.getAIApplyOpenApplications).toHaveBeenCalledTimes(2));
    await act(async () => releaseLookup([]));
    await waitFor(() => expect(within(ready).queryByText('Backend Engineer')).toBeNull());
    expect(within(ready).getByRole('button', { name: 'AI Apply' }).hasAttribute('disabled')).toBe(
      true,
    );
  });

  it('offers a saved job again when its completed run falls outside the activity window', async () => {
    api.getAIApplyOverview.mockResolvedValue(overview({ runs: [], counts: {} }));
    api.queueAIApply.mockResolvedValue({
      queued: [run({ id: 'completed-offscreen', applicationId: 'app-saved' })],
      skipped: [],
    });
    renderPage();
    await openSavedStage();
    const ready = await screen.findByRole('region', { name: 'Saved jobs ready to send' });
    fireEvent.click(await within(ready).findByRole('checkbox', { name: /Backend Engineer/ }));
    fireEvent.click(within(ready).getByRole('button', { name: 'AI Apply (1)' }));
    await waitFor(() => expect(api.getAIApplyOpenApplications).toHaveBeenCalledTimes(1));
    // Only a finished check counts, so let the first one land before the tab returns.
    await waitFor(() => expect(within(ready).queryByText(/Checking queued jobs/)).toBeNull());
    expect(within(ready).queryByText('Backend Engineer')).toBeNull();

    fireEvent(document, new Event('visibilitychange'));
    await waitFor(() => expect(api.getAIApplyOpenApplications).toHaveBeenCalledTimes(2));
    expect(await within(ready).findByRole('checkbox', { name: /Backend Engineer/ })).toBeTruthy();
  });

  it('does not let an older failed run unhide a newer open attempt', async () => {
    api.getAIApplyOverview.mockResolvedValue(
      overview({
        runs: [run({ id: 'old-failed', applicationId: 'app-saved', status: 'failed' })],
        counts: { failed: 1, queued: 101 },
      }),
    );
    api.queueAIApply.mockResolvedValue({
      queued: [run({ id: 'new-open', applicationId: 'app-saved' })],
      skipped: [],
    });
    renderPage();
    await openSavedStage();
    const ready = await screen.findByRole('region', { name: 'Saved jobs ready to send' });
    fireEvent.click(await within(ready).findByRole('checkbox', { name: /Backend Engineer/ }));
    fireEvent.click(within(ready).getByRole('button', { name: 'AI Apply (1)' }));
    await waitFor(() => expect(within(ready).queryByText('Backend Engineer')).toBeNull());
    expect(within(ready).getByRole('button', { name: 'AI Apply' }).hasAttribute('disabled')).toBe(
      true,
    );
  });

  it('offers a saved job again when its known run fails', async () => {
    api.getAIApplyOverview
      .mockResolvedValueOnce(overview({ runs: [], counts: { queued: 101 } }))
      .mockResolvedValueOnce(
        overview({
          runs: [run({ id: 'older-open', applicationId: 'app-saved', status: 'failed' })],
          counts: { failed: 1 },
        }),
      );
    api.queueAIApply.mockResolvedValue({
      queued: [run({ id: 'older-open', applicationId: 'app-saved' })],
      skipped: [],
    });
    renderPage();
    await openSavedStage();
    const ready = await screen.findByRole('region', { name: 'Saved jobs ready to send' });
    fireEvent.click(await within(ready).findByRole('checkbox', { name: /Backend Engineer/ }));
    fireEvent.click(within(ready).getByRole('button', { name: 'AI Apply (1)' }));
    await waitFor(() => expect(api.getAIApplyOverview).toHaveBeenCalledTimes(2));
    expect(await screen.findByText('No applications need attention right now.')).toBeTruthy();
    await waitFor(() =>
      expect(within(ready).getByRole('checkbox', { name: /Backend Engineer/ })).toBeTruthy(),
    );
  });

  it('clears a stale server-side skip but keeps a retryable selection', async () => {
    listApplicationsStrict
      .mockResolvedValueOnce({
        applications: [
          { id: 'app-saved', status: 'saved', jobTitle: 'Backend Engineer', jobCompany: 'Globex' },
        ],
        total: 1,
        limit: 100,
        offset: 0,
      })
      .mockResolvedValueOnce({ applications: [], total: 0, limit: 100, offset: 0 });
    api.queueAIApply.mockResolvedValue({
      queued: [],
      skipped: [{ id: 'app-saved', reason: 'already applied' }],
    });
    renderPage();
    await openSavedStage();
    const ready = await screen.findByRole('region', { name: 'Saved jobs ready to send' });
    fireEvent.click(await within(ready).findByRole('checkbox', { name: /Backend Engineer/ }));
    fireEvent.click(within(ready).getByRole('button', { name: 'AI Apply (1)' }));
    await waitFor(() => expect(listApplicationsStrict).toHaveBeenCalledTimes(2));
    expect(within(ready).queryByText('Backend Engineer')).toBeNull();
    expect(within(ready).getByRole('button', { name: 'AI Apply' }).hasAttribute('disabled')).toBe(
      true,
    );

    api.queueAIApply.mockResolvedValue({
      queued: [],
      skipped: [{ id: 'app-saved', reason: 'could not queue' }],
    });
    listApplicationsStrict.mockResolvedValue({
      applications: [
        { id: 'app-saved', status: 'saved', jobTitle: 'Backend Engineer', jobCompany: 'Globex' },
      ],
      total: 1,
      limit: 100,
      offset: 0,
    });
    fireEvent.click(within(ready).getByRole('button', { name: 'Refresh saved jobs' }));
    fireEvent.click(await within(ready).findByRole('checkbox', { name: /Backend Engineer/ }));
    fireEvent.click(within(ready).getByRole('button', { name: 'AI Apply (1)' }));
    await waitFor(() => expect(api.queueAIApply).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(
        within(ready).getByRole('button', { name: 'AI Apply (1)' }).hasAttribute('disabled'),
      ).toBe(false),
    );
  });

  it('refreshes saved jobs when a run is submitted while Queue stays open', async () => {
    api.getAIApplyOverview
      .mockResolvedValueOnce(overview({ runs: [], counts: { queued: 1 } }))
      .mockResolvedValueOnce(overview({ runs: [], counts: { submitted: 1 } }));
    listApplicationsStrict
      .mockResolvedValueOnce({
        applications: [{ id: 'app-saved', status: 'saved', jobTitle: 'Backend Engineer' }],
        total: 1,
        limit: 100,
        offset: 0,
      })
      .mockResolvedValueOnce({ applications: [], total: 0, limit: 100, offset: 0 });
    renderPage();
    await openSavedStage();
    const ready = await screen.findByRole('region', { name: 'Saved jobs ready to send' });
    expect(await within(ready).findByText('Backend Engineer')).toBeTruthy();
    fireEvent.click(within(ready).getByRole('checkbox', { name: /Backend Engineer/ }));
    expect(within(ready).getByRole('button', { name: 'AI Apply (1)' })).toBeTruthy();
    await openEngineMenu();
    fireEvent.click(screen.getByRole('button', { name: 'Refresh AI Apply' }));
    await waitFor(() => expect(within(ready).queryByText('Backend Engineer')).toBeNull());
    expect(listApplicationsStrict).toHaveBeenCalledTimes(2);
    expect(within(ready).getByRole('button', { name: 'AI Apply' }).hasAttribute('disabled')).toBe(
      true,
    );
  });

  it('refreshes the navigation credit balance after a background submission', async () => {
    api.getAIApplyOverview
      .mockResolvedValueOnce(overview({ runs: [], counts: { queued: 1 } }))
      .mockResolvedValueOnce(
        overview({ runs: [], counts: { submitted: 1 }, credits: { balance: 6, monthly: 200 } }),
      );
    api.getAIApplyActivity.mockResolvedValueOnce({ runs: [], counts: { submitted: 1 } });

    renderPage();
    await openEngineMenu();
    const capacity = await screen.findByText('Can queue');
    expect(capacity.nextElementSibling?.textContent).toBe('7');
    expect(notifyCreditsChanged).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('tab', { name: 'Activity' }));
    fireEvent.click(screen.getByRole('button', { name: 'Refresh activity' }));
    await waitFor(() => expect(notifyCreditsChanged).toHaveBeenCalledTimes(1));
    expect(capacity.nextElementSibling?.textContent).toBe('6');
  });

  it('sends saved jobs, auto-enables AI Apply, and wakes the connected runner even when paused', async () => {
    bridge.state.installed = true;
    bridge.state.connected = true;
    bridge.state.aiApplyEnabled = false;
    api.getAIApplyOverview.mockResolvedValueOnce(
      overview({
        settings: { enabled: false, mode: 'manual', acceptRequiredConsents: false },
      }),
    );
    api.queueAIApply.mockResolvedValueOnce({
      queued: [run({ id: 'run-awake', applicationId: 'app-saved' })],
      newlyQueued: 1,
      skipped: [],
    });
    renderPage();
    await openSavedStage();
    const ready = await screen.findByRole('region', { name: 'Saved jobs ready to send' });
    fireEvent.click(await within(ready).findByRole('checkbox', { name: /Backend Engineer/ }));
    expect(
      within(ready).getByRole('button', { name: 'AI Apply (1)' }).hasAttribute('disabled'),
    ).toBe(false);
    expect(
      screen.getByRole('button', { name: /Choose saved roles/ }).hasAttribute('disabled'),
    ).toBe(false);
    // Paused, the strip offers Resume; the Chrome runner's switch is in the engine menu.
    expect(
      within(screen.getByRole('region', { name: 'Live runner' })).getByRole('button', {
        name: /Resume/,
      }),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Start next/ })).toBeNull();
    await openEngineMenu();
    expect(await screen.findByRole('button', { name: 'Enable in Chrome' })).toBeTruthy();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });

    fireEvent.click(within(ready).getByRole('button', { name: 'AI Apply (1)' }));
    await waitFor(() =>
      expect(api.queueAIApply).toHaveBeenCalledWith({
        applicationIds: ['app-saved'],
        origin: 'manual',
      }),
    );
    await waitFor(() => expect(bridge.setAiApplyRunner).toHaveBeenCalledWith(true));
    await waitFor(() => expect(bridge.runAiApplyNow).toHaveBeenCalledTimes(1));
  });

  it('shows hidden selections and lets the candidate clear them before queuing', async () => {
    renderPage();
    await openSavedStage();
    const ready = await screen.findByRole('region', { name: 'Saved jobs ready to send' });
    fireEvent.click(await within(ready).findByRole('checkbox', { name: /Backend Engineer/ }));
    fireEvent.change(within(ready).getByRole('searchbox', { name: 'Search saved jobs' }), {
      target: { value: 'No role matches' },
    });
    expect(within(ready).getByText('1 selected · search may hide selected roles')).toBeTruthy();
    fireEvent.click(within(ready).getByRole('button', { name: 'Clear' }));
    expect(within(ready).getByRole('button', { name: 'AI Apply' }).hasAttribute('disabled')).toBe(
      true,
    );
  });

  it('finds older saved jobs on the server and keeps a selection across searches', async () => {
    listApplicationsStrict.mockImplementation(async (options: { search?: string }) =>
      options.search
        ? {
            applications: [
              {
                id: 'older-saved',
                status: 'saved',
                jobTitle: 'Research Engineer',
                jobCompany: 'Labs',
              },
            ],
            total: 1,
            limit: 100,
            offset: 0,
          }
        : {
            applications: [
              {
                id: 'app-saved',
                status: 'saved',
                jobTitle: 'Backend Engineer',
                jobCompany: 'Globex',
              },
            ],
            total: 101,
            limit: 100,
            offset: 0,
          },
    );
    renderPage();
    await openSavedStage();
    const ready = await screen.findByRole('region', { name: 'Saved jobs ready to send' });
    fireEvent.click(await within(ready).findByRole('checkbox', { name: /Backend Engineer/ }));
    fireEvent.change(within(ready).getByRole('searchbox', { name: 'Search saved jobs' }), {
      target: { value: 'Research' },
    });
    expect(await within(ready).findByText('Research Engineer')).toBeTruthy();
    expect(listApplicationsStrict).toHaveBeenCalledWith({
      limit: 100,
      offset: 0,
      status: 'saved',
      search: 'Research',
    });
    expect(within(ready).getByText('1 selected · search may hide selected roles')).toBeTruthy();
    expect(
      within(ready).getByRole('button', { name: 'AI Apply (1)' }).hasAttribute('disabled'),
    ).toBe(false);
    fireEvent.click(within(ready).getByRole('checkbox', { name: 'Select visible' }));
    expect(within(ready).getByText('2 selected · search may hide selected roles')).toBeTruthy();
  });

  it('uses empty queue space to link the kit, companion, and job search', async () => {
    api.getAIApplyOverview.mockResolvedValueOnce(overview({ runs: [], counts: {} }));
    renderPage();
    const guide = await screen.findByRole('navigation', { name: 'Get started with AI Apply' });
    expect(within(guide).getByRole('link', { name: 'Sample letters' })).toBeTruthy();
    expect(within(guide).getByRole('link', { name: 'Sample answers' }).getAttribute('href')).toBe(
      '/jobs/apply/profile#answers',
    );
    expect(within(guide).getByRole('link', { name: 'Set up extension' }).getAttribute('href')).toBe(
      '/jobs/apply/ai?view=setup#extension',
    );
    expect(within(guide).getByRole('link', { name: 'Find jobs' })).toBeTruthy();
  });

  it('can load saved jobs beyond the first saved-only page', async () => {
    listApplicationsStrict
      .mockResolvedValueOnce({
        applications: Array.from({ length: 100 }, (_, index) => ({
          id: `saved-${index}`,
          status: 'saved',
          jobTitle: `Saved role ${index}`,
        })),
        total: 101,
        limit: 100,
        offset: 0,
      })
      .mockResolvedValueOnce({
        applications: [
          { id: 'older-saved', status: 'saved', jobTitle: 'Research Engineer', jobCompany: 'Labs' },
        ],
        total: 101,
        limit: 100,
        offset: 100,
      });
    renderPage();
    await openSavedStage();
    const ready = await screen.findByRole('region', { name: 'Saved jobs ready to send' });
    fireEvent.click(await within(ready).findByRole('button', { name: 'Load more' }));
    expect(await within(ready).findByText('Research Engineer')).toBeTruthy();
    expect(listApplicationsStrict).toHaveBeenNthCalledWith(2, {
      limit: 100,
      offset: 100,
      status: 'saved',
    });
  });

  it('offers a refresh when an overlapping saved-job page exhausts the server offset', async () => {
    const firstPage = Array.from({ length: 100 }, (_, index) => ({
      id: `saved-${index}`,
      status: 'saved',
      jobTitle: `Saved role ${index}`,
    }));
    listApplicationsStrict
      .mockResolvedValueOnce({ applications: firstPage, total: 101, limit: 100, offset: 0 })
      .mockResolvedValueOnce({
        applications: [firstPage[99]],
        total: 101,
        limit: 100,
        offset: 100,
      })
      .mockResolvedValueOnce({
        applications: [
          { id: 'new-saved', status: 'saved', jobTitle: 'New saved role' },
          ...firstPage.slice(0, 99),
        ],
        total: 101,
        limit: 100,
        offset: 0,
      });
    renderPage();
    await openSavedStage();
    const ready = await screen.findByRole('region', { name: 'Saved jobs ready to send' });
    fireEvent.click(await within(ready).findByRole('button', { name: 'Load more' }));
    expect(await within(ready).findByRole('button', { name: 'Refresh list' })).toBeTruthy();
    expect(within(ready).queryByRole('button', { name: 'Load more' })).toBeNull();

    fireEvent.click(within(ready).getByRole('button', { name: 'Refresh list' }));
    expect(await within(ready).findByText('New saved role')).toBeTruthy();
    expect(listApplicationsStrict).toHaveBeenNthCalledWith(2, {
      limit: 100,
      offset: 100,
      status: 'saved',
    });
    expect(listApplicationsStrict).toHaveBeenNthCalledWith(3, {
      limit: 100,
      offset: 0,
      status: 'saved',
    });
  });

  it('shows a retry instead of an empty queue when the saved-job read fails', async () => {
    listApplicationsStrict.mockRejectedValueOnce(new Error('Unavailable'));
    renderPage();
    await openSavedStage();
    const ready = await screen.findByRole('region', { name: 'Saved jobs ready to send' });
    expect(
      await within(ready).findByText('Saved jobs could not be loaded. Try again.'),
    ).toBeTruthy();
    expect(within(ready).getByRole('button', { name: 'Retry' })).toBeTruthy();
    expect(within(ready).queryByText(/No saved jobs waiting/)).toBeNull();
    expect(within(ready).queryByLabelText('Loading saved jobs')).toBeNull();
  });

  it('offers Review, not finishing it, on a run whose answers wait for approval', async () => {
    api.getAIApplyOverview.mockResolvedValue(
      overview({
        runs: [run({ id: 'run-held', status: 'needs_user', reason: 'review-before-submit' })],
        counts: { needs_user: 1 },
      }),
    );
    renderPage();
    const needs = await screen.findByRole('region', { name: 'Needs you' });
    expect(within(needs).getByRole('button', { name: /^Review answers for/ })).toBeTruthy();
    expect(within(needs).queryByRole('button', { name: 'I finished it' })).toBeNull();
  });

  it('lets the candidate finish a hand-off run', async () => {
    api.completeAIApplyRun.mockResolvedValue(run({ id: 'run-need', status: 'submitted' }));
    renderPage();
    const needs = await screen.findByRole('region', { name: 'Needs you' });
    fireEvent.click(within(needs).getByRole('button', { name: 'I finished it' }));
    await waitFor(() => expect(api.completeAIApplyRun).toHaveBeenCalledWith('run-need'));
  });

  it('surfaces an email review from Queue and clears it after the owner resolves it', async () => {
    const review = {
      id: 'email-review-1',
      applicationId: 'app-email-1',
      jobTitle: 'Platform Engineer',
      jobCompany: 'Acme',
      toAddress: 'jobs@acme.example',
      kind: 'content',
      createdAt: '2026-11-11T12:00:00Z',
    };
    let releaseStale: (page: { reviews: (typeof review)[]; hasMore: boolean }) => void = () => {};
    const stale = new Promise<{ reviews: (typeof review)[]; hasMore: boolean }>((resolve) => {
      releaseStale = resolve;
    });
    api.getEmailApplyReviews
      .mockResolvedValueOnce({ reviews: [review], hasMore: false })
      .mockReturnValueOnce(stale);
    api.resolveEmailApplyReview.mockResolvedValue(undefined);
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /1 email to check/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Refresh email reviews' }));
    await waitFor(() => expect(api.getEmailApplyReviews).toHaveBeenCalledTimes(2));
    expect(await screen.findByRole('heading', { name: 'Emails needing review' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Review outcome' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'I checked the application outcome.' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'What did you check?' }), {
      target: { value: 'Employer portal shows no submission.' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'It was not sent' }));
    await waitFor(() =>
      expect(api.resolveEmailApplyReview).toHaveBeenCalledWith(
        'email-review-1',
        'confirmed_not_sent',
        'Employer portal shows no submission.',
      ),
    );
    await waitFor(() =>
      expect(screen.queryByRole('heading', { name: 'Emails needing review' })).toBeNull(),
    );
    await act(async () => releaseStale({ reviews: [review], hasMore: false }));
    expect(screen.queryByRole('heading', { name: 'Emails needing review' })).toBeNull();
  });

  it('refreshes loaded email reviews and drops outcomes resolved elsewhere', async () => {
    const firstReviews = Array.from({ length: 50 }, (_, index) => ({
      id: `email-review-${index}`,
      applicationId: `app-${index}`,
      jobTitle: `Role ${index}`,
      jobCompany: 'Acme',
      toAddress: 'jobs@acme.example',
      kind: 'delivery',
      createdAt: new Date(Date.UTC(2026, 10, 11, 12, 0, -index)).toISOString(),
    }));
    const older = {
      ...firstReviews[0],
      id: 'email-review-older',
      jobTitle: 'Older role',
      createdAt: '2026-11-11T11:00:00Z',
    };
    const newReview = {
      ...firstReviews[0],
      id: 'email-review-new',
      jobTitle: 'New role',
      createdAt: '2026-11-11T12:01:00Z',
    };
    api.getEmailApplyReviews
      .mockResolvedValueOnce({ reviews: firstReviews, hasMore: true })
      .mockResolvedValueOnce({ reviews: [older], hasMore: false })
      .mockResolvedValueOnce({
        reviews: [
          newReview,
          ...firstReviews.filter((review) => review.id !== 'email-review-5'),
          older,
        ],
        hasMore: false,
      })
      .mockResolvedValueOnce({
        reviews: [newReview, ...firstReviews.filter((review) => review.id !== 'email-review-5')],
        hasMore: false,
      });
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /50\+ emails to check/ }));
    for (let index = 0; index < 4; index += 1) {
      fireEvent.click(screen.getByRole('button', { name: 'Show 10 more emails' }));
    }
    fireEvent.click(screen.getByRole('button', { name: 'Load older emails' }));
    expect(await screen.findByText('Older role · Acme')).toBeTruthy();
    const cursor = firstReviews.at(-1)!;
    expect(api.getEmailApplyReviews).toHaveBeenNthCalledWith(2, {
      at: cursor.createdAt,
      id: cursor.id,
    });
    document.dispatchEvent(new Event('visibilitychange'));
    await waitFor(() => expect(api.getEmailApplyReviews).toHaveBeenCalledTimes(3));
    expect(api.getEmailApplyReviews).toHaveBeenNthCalledWith(3, undefined, 51);
    expect(await screen.findByText('New role · Acme')).toBeTruthy();
    expect(screen.queryByText('Role 5 · Acme')).toBeNull();
    expect(screen.getByText('Older role · Acme')).toBeTruthy();
    document.dispatchEvent(new Event('visibilitychange'));
    await waitFor(() => expect(api.getEmailApplyReviews).toHaveBeenCalledTimes(4));
    await waitFor(() => expect(screen.queryByText('Older role · Acme')).toBeNull());
  });

  it('restarts held-email paging when a fresh snapshot no longer overlaps loaded reviews', async () => {
    const makeReview = (index: number, hour: number) => ({
      id: `review-${hour}-${index}`,
      applicationId: `app-${hour}-${index}`,
      jobTitle: `Role ${hour}-${index}`,
      jobCompany: 'Acme',
      toAddress: 'jobs@acme.example',
      kind: 'delivery',
      createdAt: new Date(Date.UTC(2026, 10, 11, hour, 0, -index)).toISOString(),
    });
    const first = Array.from({ length: 50 }, (_, index) => makeReview(index, 12));
    const fresh = Array.from({ length: 50 }, (_, index) => makeReview(index, 13));
    api.getEmailApplyReviews
      .mockResolvedValueOnce({ reviews: first, hasMore: true })
      .mockResolvedValueOnce({ reviews: [makeReview(50, 12)], hasMore: false })
      .mockResolvedValueOnce({ reviews: fresh, hasMore: true })
      .mockResolvedValueOnce({ reviews: [], hasMore: false });

    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /50\+ emails to check/ }));
    for (let index = 0; index < 4; index += 1) {
      fireEvent.click(screen.getByRole('button', { name: 'Show 10 more emails' }));
    }
    fireEvent.click(screen.getByRole('button', { name: 'Load older emails' }));
    await waitFor(() => expect(api.getEmailApplyReviews).toHaveBeenCalledTimes(2));
    document.dispatchEvent(new Event('visibilitychange'));
    expect(await screen.findByText('Role 13-0 · Acme')).toBeTruthy();
    expect(api.getEmailApplyReviews).toHaveBeenNthCalledWith(3, undefined, 51);
    fireEvent.click(screen.getByRole('button', { name: 'Load older emails' }));
    await waitFor(() =>
      expect(api.getEmailApplyReviews).toHaveBeenNthCalledWith(4, {
        at: fresh.at(-1)!.createdAt,
        id: fresh.at(-1)!.id,
      }),
    );
  });

  it('refreshes the newest 200 reviews after deeper pages become a snapshot', async () => {
    const reviews = Array.from({ length: 201 }, (_, index) => ({
      id: `deep-review-${index}`,
      applicationId: `deep-app-${index}`,
      jobTitle: `Deep role ${index}`,
      jobCompany: 'Acme',
      toAddress: 'jobs@acme.example',
      kind: 'delivery',
      createdAt: new Date(Date.UTC(2026, 10, 11, 12, 0, -index)).toISOString(),
    }));
    for (let page = 0; page < 4; page += 1) {
      api.getEmailApplyReviews.mockResolvedValueOnce({
        reviews: reviews.slice(page * 50, (page + 1) * 50),
        hasMore: true,
      });
    }
    api.getEmailApplyReviews
      .mockResolvedValueOnce({ reviews: reviews.slice(200), hasMore: false })
      .mockResolvedValueOnce({
        reviews: [{ ...reviews[0], id: 'deep-review-new' }, ...reviews.slice(0, 199)],
        hasMore: true,
      });
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /50\+ emails to check/ }));
    for (let page = 1; page <= 4; page += 1) {
      for (let visible = 0; visible < 4; visible += 1) {
        fireEvent.click(screen.getByRole('button', { name: 'Show 10 more emails' }));
      }
      fireEvent.click(screen.getByRole('button', { name: 'Load older emails' }));
      await waitFor(() => expect(api.getEmailApplyReviews).toHaveBeenCalledTimes(page + 1));
      if (page < 4) await screen.findByRole('button', { name: 'Show 10 more emails' });
    }
    expect(screen.getByText(/Reviews beyond the newest 200 are a snapshot/)).toBeTruthy();
    document.dispatchEvent(new Event('visibilitychange'));
    await waitFor(() => expect(api.getEmailApplyReviews).toHaveBeenCalledTimes(6));
    expect(api.getEmailApplyReviews).toHaveBeenNthCalledWith(6, undefined, 200);
    await waitFor(() =>
      expect(screen.queryByText(/Reviews beyond the newest 200 are a snapshot/)).toBeNull(),
    );
  });

  it('shows the plan gate without auto-apply and lets downgraded users cancel runs or forget accounts', async () => {
    can.mockReturnValue(false);
    api.cancelAIApplyRun.mockResolvedValueOnce(
      run({ id: 'run-need', jobTitle: 'Data Engineer', status: 'canceled' }),
    );
    renderPage();
    expect(screen.getByText('Unlock AI Apply')).toBeTruthy();
    expect(screen.queryByRole('tab', { name: 'Apply' })).toBeNull();
    const savedSection = await screen.findByRole('region', {
      name: 'Saved AI Apply history and site accounts',
    });
    expect(within(savedSection).getByText('Acme (Workday)')).toBeTruthy();
    expect(within(savedSection).getByRole('button', { name: 'View proof' })).toBeTruthy();
    const dataRole = within(savedSection)
      .getByText(/Data Engineer/)
      .closest('li')!;
    fireEvent.click(within(dataRole).getByRole('button', { name: 'Cancel' }));
    await waitFor(() =>
      expect(within(dataRole).queryByRole('button', { name: 'Cancel' })).toBeNull(),
    );
    expect(api.cancelAIApplyRun).toHaveBeenCalledWith('run-need');
    expect(within(savedSection).getAllByRole('button', { name: 'Cancel' })).toHaveLength(1);
    expect(api.queueAIApply).not.toHaveBeenCalled();
    can.mockReturnValue(true);
  });

  it('lets a signed-in owner resolve a held email after auto-apply access lapses', async () => {
    can.mockReturnValue(false);
    api.getAIApplyOverview.mockResolvedValueOnce(overview({ runs: [], accounts: [] }));
    api.getEmailApplyReviews.mockResolvedValueOnce({
      reviews: [
        {
          id: 'email-review-1',
          applicationId: 'app-email-1',
          jobTitle: 'Platform Engineer',
          jobCompany: 'Acme',
          toAddress: 'jobs@acme.example',
          kind: 'content',
          createdAt: '2026-11-11T12:00:00Z',
        },
      ],
      hasMore: false,
    });
    api.resolveEmailApplyReview.mockResolvedValue(undefined);
    renderPage();
    expect(screen.getByText('Unlock AI Apply')).toBeTruthy();
    expect(await screen.findByRole('heading', { name: 'Emails needing review' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Review outcome' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'I checked the application outcome.' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'What did you check?' }), {
      target: { value: 'Employer portal shows no submission.' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'It was not sent' }));
    await waitFor(() =>
      expect(api.resolveEmailApplyReview).toHaveBeenCalledWith(
        'email-review-1',
        'confirmed_not_sent',
        'Employer portal shows no submission.',
      ),
    );
    await waitFor(() =>
      expect(screen.queryByRole('heading', { name: 'Emails needing review' })).toBeNull(),
    );
    can.mockReturnValue(true);
  });

  it('focuses the handed-off employer tab from Run Inspector and falls back to applyUrl', async () => {
    bridge.state.installed = true;
    bridge.state.connected = true;
    bridge.focusRunTab.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    renderPage();

    const inspector = await screen.findByRole('complementary', { name: 'Run inspector' });
    const openTab = within(inspector).getByRole('button', { name: 'Open employer tab' });

    fireEvent.click(openTab);
    await waitFor(() => expect(bridge.focusRunTab).toHaveBeenNthCalledWith(1, 'run-need'));
    expect(openSpy).not.toHaveBeenCalled();

    fireEvent.click(openTab);
    await waitFor(() => expect(bridge.focusRunTab).toHaveBeenNthCalledWith(2, 'run-need'));
    expect(openSpy).toHaveBeenCalledWith(
      'https://acme.wd5.myworkdayjobs.com/External/job/1/apply',
      '_blank',
      'noopener,noreferrer',
    );
    openSpy.mockRestore();
  });

  it('filters saved jobs ready to queue using Kit ready and Has résumé pills', async () => {
    listApplicationsStrict.mockResolvedValue({
      applications: [
        {
          id: 'app-kit',
          status: 'saved',
          jobTitle: 'Staff Engineer',
          jobCompany: 'Acme',
          kitReady: true,
          resumeId: 'res-1',
        },
        {
          id: 'app-plain',
          status: 'saved',
          jobTitle: 'Product Engineer',
          jobCompany: 'Globex',
          kitReady: false,
        },
      ],
      total: 2,
      limit: 200,
      offset: 0,
    });
    renderPage();
    await openSavedStage();

    const ready = await screen.findByRole('region', { name: 'Saved jobs' });
    expect(within(ready).getByText('Staff Engineer')).toBeTruthy();
    expect(within(ready).getByText('Product Engineer')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Kit ready' }));
    expect(within(ready).getByText('Staff Engineer')).toBeTruthy();
    expect(within(ready).queryByText('Product Engineer')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Has résumé' }));
    expect(within(ready).getByText('Staff Engineer')).toBeTruthy();
    expect(within(ready).queryByText('Product Engineer')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    expect(within(ready).getByText('Product Engineer')).toBeTruthy();
  });
});
