/**
 * @vitest-environment happy-dom
 */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestRuntime } from '@/lib/runtime/createAppRuntime';
import { RuntimeProvider } from '@/lib/runtime/RuntimeContext';

const { auth, probe } = vi.hoisted(() => {
  const state = { impersonating: false, isAnonymous: false, userId: 'u1', identityEpoch: 1 };
  type Loc = { pathname: string; search: string; hash: string };
  return {
    auth: state,
    /** A stand-in page that prints which page rendered and the exact URL it got. */
    probe: (name: string, useLocation: () => Loc) =>
      function Probe() {
        const { pathname, search, hash } = useLocation();
        return <p data-testid="page">{`${name} ${pathname}${search}${hash}`}</p>;
      },
  };
});

vi.mock('@jobs/shell/onboarding/onboardingApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@jobs/shell/onboarding/onboardingApi')>()),
  getSetupStatus: vi.fn(() => new Promise(() => {})),
}));
vi.mock('@/platform/session/authContext', () => {
  const state = () => ({
    configured: true,
    loading: false,
    userId: auth.userId,
    identityEpoch: auth.identityEpoch,
    isAnonymous: auth.isAnonymous,
    impersonating: auth.impersonating,
    profile: { id: auth.userId },
  });
  return { useAuth: state, useAuthOptional: state };
});
// Board preferences sync to the account settings blob; routing tests stay offline.
vi.mock('@/surfaces/account/settings/useJobSearchPrefsSync', () => ({
  useJobSearchPrefsSync: () => {},
}));
vi.mock('@/hooks/useEntitlements', () => ({ useEntitlements: () => ({ can: () => false }) }));
vi.mock('@jobs/shell/hub/shared/useSavedSearchRoute', () => ({
  useSavedSearchRoute: () => ({ savedFilter: {}, routeNotice: null, clearRouteNotice: () => {} }),
}));
vi.mock('@jobs/shell/hub/shared/CreditsWidget', () => ({ CreditsWidget: () => null }));
vi.mock('@jobs/shell/dashboard/JobsHome', async () => ({
  JobsHome: probe('home', (await import('react-router-dom')).useLocation),
}));
vi.mock('@jobs/shell/find-jobs/FindJobsPage', async () => ({
  FindJobsPage: probe('search', (await import('react-router-dom')).useLocation),
}));
vi.mock('@jobs/shell/resumes/ResumesPage', async () => ({
  ResumesPage: probe('resumes', (await import('react-router-dom')).useLocation),
}));
vi.mock('@jobs/shell/settings/JobsSettingsPage', async () => ({
  JobsSettingsPage: () => <div data-testid="settings-page">Settings</div>,
}));
vi.mock('@jobs/shell/settings/ConnectAppPage', async () => ({
  ConnectAppPage: () => <div data-testid="connect-page">Connect</div>,
}));
vi.mock('@jobs/shell/onboarding/GetStartedPage', async () => ({
  GetStartedPage: () => <div data-testid="get-started-page">Get started</div>,
}));
vi.mock('@jobs/shell/hub/workSearch/WorkSearchPage', async () => ({
  WorkSearchPage: probe('work-search', (await import('react-router-dom')).useLocation),
}));
vi.mock('@jobs/shell/employer/EmployerWorkspace', async () => ({
  EmployerWorkspace: probe('employer', (await import('react-router-dom')).useLocation),
}));
vi.mock('@jobs/shell/pipeline', async () => {
  const { Outlet, useLocation } = await import('react-router-dom');
  const InterviewsProbe = probe('interviews', useLocation);
  const SchedulerProbe = probe('scheduler', useLocation);
  function MockInterviewsHubPage() {
    const { pathname } = useLocation();
    return pathname.includes('/scheduler') ? <SchedulerProbe /> : <InterviewsProbe />;
  }
  return {
    PipelineLayout: Outlet,
    ApplicationsPage: probe('applications', useLocation),
    FollowUpsPage: probe('follow-ups', useLocation),
    InboxPage: probe('inbox', useLocation),
    InterviewsHubPage: MockInterviewsHubPage,
    InterviewRequestsPage: InterviewsProbe,
    SchedulerPage: SchedulerProbe,
    NetworkCrmPage: probe('network', useLocation),
    useActiveApplicationsCount: () => 7,
    useInboxUnread: () => 2,
  };
});
vi.mock('@jobs/shell/apply', async () => {
  const { Outlet, useLocation } = await import('react-router-dom');
  const { useState } = await import('react');
  const ProfileProbe = probe('apply-profile', useLocation);
  const TemplatesProbe = probe('apply-templates', useLocation);
  const CoverLettersRouteProbe = probe('apply-letters', useLocation);
  function CoverLettersAccountProbe() {
    const [loadedFor] = useState(auth.userId);
    return (
      <>
        <CoverLettersRouteProbe />
        <span data-testid="loaded-for">{loadedFor}</span>
      </>
    );
  }
  function MockWritingKitHubPage() {
    const { pathname } = useLocation();
    if (pathname.includes('/cover-letters')) return <CoverLettersAccountProbe />;
    if (pathname.includes('/templates')) return <TemplatesProbe />;
    return <ProfileProbe />;
  }
  return {
    ApplyKitLayout: Outlet,
    WritingKitHubPage: MockWritingKitHubPage,
    ProfileAnswersPage: ProfileProbe,
    CoverLettersPage: CoverLettersAccountProbe,
    TemplatesPage: TemplatesProbe,
    AIApplyPage: probe('apply-ai', useLocation),
  };
});
vi.mock('@jobs/shell/market', async () => {
  const { Outlet, useLocation } = await import('react-router-dom');
  const PulseProbe = probe('pulse', useLocation);
  const SalariesProbe = probe('salaries', useLocation);
  function MockMarketHubPage() {
    const { pathname } = useLocation();
    return pathname.includes('/salaries') ? <SalariesProbe /> : <PulseProbe />;
  }
  return {
    MarketLayout: Outlet,
    MarketHubPage: MockMarketHubPage,
  };
});

import { useLayoutEffect } from 'react';
import { Route, Routes, useNavigate } from 'react-router-dom';
import { pushAppUrl, registerRouterNavigate } from '@/lib/navigation/appRoute';
import { clearJobsAccessDenied, noteJobsAccessResponse } from '@jobs/platform/api/jobsAccessSignal';
import { jobsAccountScope } from '@jobs/store/jobsAccountScope';
import { JobsAppBody } from './JobsApp';

function jobsUrl(path: string): string {
  if (path === '/') return '/jobs';
  if (path.startsWith('/?')) return `/jobs${path.slice(1)}`;
  return `/jobs${path}`;
}

function jobsExpected(expected: string): string {
  const space = expected.indexOf(' ');
  const label = expected.slice(0, space);
  const loc = expected.slice(space + 1);
  return `${label} ${jobsUrl(loc)}`;
}

function RouterSyncBridge() {
  const navigate = useNavigate();
  useLayoutEffect(
    () =>
      registerRouterNavigate((url, opts) => {
        void navigate(url, opts);
      }),
    [navigate],
  );
  return null;
}

let runtime = createTestRuntime();

function renderAt(path: string) {
  return render(
    <RuntimeProvider runtime={runtime}>
      <MemoryRouter initialEntries={[jobsUrl(path)]}>
        <RouterSyncBridge />
        <Routes>
          <Route path="*" element={<JobsAppBody />} />
        </Routes>
      </MemoryRouter>
    </RuntimeProvider>,
  );
}

async function pageAt(path: string): Promise<string> {
  renderAt(path);
  return (await screen.findByTestId('page')).textContent ?? '';
}

beforeEach(() => {
  runtime = createTestRuntime();
  auth.impersonating = false;
  auth.isAnonymous = false;
  auth.userId = 'u1';
  auth.identityEpoch = 1;
  Object.defineProperty(window, 'innerWidth', { value: 1440, configurable: true });
});

afterEach(() => {
  clearJobsAccessDenied(runtime);
  vi.restoreAllMocks();
});

describe('Jobs routes', () => {
  it('remounts account data when switching between signed-in accounts', async () => {
    const tree = () => (
      <RuntimeProvider runtime={runtime}>
        <MemoryRouter initialEntries={['/jobs/apply/cover-letters']}>
          <JobsAppBody />
        </MemoryRouter>
      </RuntimeProvider>
    );
    const { rerender } = render(tree());
    expect((await screen.findByTestId('loaded-for')).textContent).toBe('u1');

    auth.userId = 'u2';
    auth.identityEpoch = 2;
    rerender(tree());
    expect((await screen.findByTestId('loaded-for')).textContent).toBe('u2');
  });

  it.each([
    ['/', 'home /'],
    ['/search', 'search /search'],
    ['/search?job=j1', 'search /search?job=j1'],
    ['/search?savedSearch=s1&unsubscribe=1', 'search /search?savedSearch=s1&unsubscribe=1'],
    ['/search?role=backend,ai&remote=true', 'search /search?role=backend,ai&remote=true'],
    ['/pipeline', 'applications /pipeline'],
    ['/pipeline/inbox?thread=t9', 'inbox /pipeline/inbox?thread=t9'],
    ['/pipeline/interviews', 'interviews /pipeline/interviews'],
    ['/pipeline/scheduler#availability', 'scheduler /pipeline/scheduler#availability'],
    ['/resumes?view=editor&resume=r1', 'resumes /resumes?view=editor&resume=r1'],
    ['/resumes?panel=matches', 'resumes /resumes?panel=matches'],
    ['/apply', 'apply-ai /apply/ai'],
    ['/apply?run=r1', 'apply-ai /apply/ai?run=r1'],
    ['/apply/ai?view=setup#extension', 'apply-ai /apply/ai?view=setup#extension'],
    ['/apply/profile', 'apply-profile /apply/profile'],
    ['/apply/profile#answers', 'apply-profile /apply/profile#answers'],
    ['/apply/cover-letters', 'apply-letters /apply/cover-letters'],
    ['/apply/templates?family=offer', 'apply-templates /apply/templates?family=offer'],
    ['/apply/ai', 'apply-ai /apply/ai'],
    ['/market', 'pulse /market'],
    ['/market/salaries?role=ai', 'salaries /market/salaries?role=ai'],
    ['/companies', 'search /search?view=companies'],
    ['/companies?q=acme&watchlist=1', 'search /search?view=companies&q=acme&watchlist=1'],
    ['/work-search', 'work-search /work-search'],
  ])('opens %s', async (path, expected) => {
    expect(await pageAt(path)).toBe(jobsExpected(expected));
  });

  it.each(['/board', '/apply/settings', '/market/companies', '/pipeline/archived'])(
    'keeps no alias for the retired address %s',
    async (path) => {
      renderAt(path);
      expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeTruthy();
    },
  );

  it('keeps the private workspace closed on a direct member visit', async () => {
    renderAt('/private-workspace');
    expect(await screen.findByText(/This page is unavailable/)).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Private workspace' })).toBeNull();
    expect(screen.queryByRole('navigation', { name: 'Private workspace' })).toBeNull();
  });

  it('shows a not-found page with the way back for an address with no page', async () => {
    renderAt('/nope/deeper');
    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeTruthy();
    expect(screen.getByText('/jobs/nope/deeper')).toBeTruthy();
    fireEvent.click(screen.getByRole('link', { name: 'Go to Jobs Home' }));
    expect((await screen.findByTestId('page')).textContent).toBe('home /jobs');
  });

  it('keeps the member’s inbox and interview requests private from an impersonating admin', async () => {
    auth.impersonating = true;
    renderAt('/pipeline/inbox?thread=t1');
    expect(await screen.findByText('This member’s inbox is private')).toBeTruthy();
    expect(screen.queryByTestId('page')).toBeNull();
  });

  it('closes AI Apply (site passwords, runs, credit spends) to an impersonating admin', async () => {
    auth.impersonating = true;
    renderAt('/apply/ai?view=setup');
    expect(await screen.findByText('This member’s AI Apply is private')).toBeTruthy();
    expect(screen.queryByTestId('page')).toBeNull();
    cleanup();
    auth.impersonating = false;
    expect(await pageAt('/apply/ai')).toBe('apply-ai /jobs/apply/ai');
  });

  it('points this device’s Jobs preferences at the signed-in account and serves Level 2 Jobs landing to guests', async () => {
    await pageAt('/');
    expect(jobsAccountScope(runtime)).toBe('u1');
    cleanup();
    auth.isAnonymous = true;
    renderAt('/');
    expect(await screen.findByTestId('jobs-overview-page')).toBeTruthy();
    expect(jobsAccountScope(runtime)).toBe('guest');
  });

  it('names the scheduler, not interview requests, when it is private', async () => {
    auth.impersonating = true;
    renderAt('/pipeline/scheduler');
    expect(await screen.findByText('This member’s scheduler is private')).toBeTruthy();
    expect(screen.queryByTestId('page')).toBeNull();
  });

  it('serves the settings hub, the guided setup and the assistant consent page', async () => {
    renderAt('/settings');
    expect(await screen.findByTestId('settings-page')).toBeTruthy();
    cleanup();
    renderAt('/get-started');
    expect(await screen.findByTestId('get-started-page')).toBeTruthy();
    cleanup();
    renderAt('/connect?client_id=lbc_1');
    expect(await screen.findByTestId('connect-page')).toBeTruthy();
  });

  it('titles each tracker tab after itself', async () => {
    renderAt('/pipeline/inbox');
    await screen.findByTestId('page');
    expect(document.title).toMatch(/^Inbox · Pipeline · Jobs/);
  });

  it('replaces every page with one notice when the API reports the admin preview', async () => {
    renderAt('/search');
    await screen.findByTestId('page');
    act(() => noteJobsAccessResponse(403, 'Jobs is in admin preview'));
    expect(screen.queryByTestId('page')).toBeNull();
    expect(
      screen.getByRole('heading', { name: 'Jobs is not open to your account yet' }),
    ).toBeTruthy();
    expect(screen.getByRole('navigation', { name: 'Jobs' })).toBeTruthy();
  });

  it('follows a Learn link that writes another /jobs path', async () => {
    renderAt('/');
    await screen.findByTestId('page');
    act(() => pushAppUrl('/jobs/pipeline'));
    expect((await screen.findByTestId('page')).textContent).toBe('applications /jobs/pipeline');
  });
});

describe('Jobs navigation', () => {
  it('navigates across workspace menus in the shared header', async () => {
    renderAt('/market/salaries');
    await screen.findByTestId('page');
    const nav = screen.getByRole('navigation', { name: 'Jobs' });
    const apply = within(nav).getByRole('button', { name: 'Apply' });
    expect(apply.getAttribute('aria-expanded')).toBe('false');
    const discover = within(nav).getByRole('button', { name: 'Find jobs · Pay bands' });
    expect(discover.getAttribute('aria-current')).toBe('true');
    fireEvent.click(discover);
    const pages = screen.getByRole('dialog', { name: 'Find jobs' });
    expect(
      within(pages).getByRole('link', { name: 'Pay bands' }).getAttribute('aria-current'),
    ).toBe('page');
    expect(screen.queryByRole('complementary', { name: /navigation sidebar/ })).toBeNull();
    expect(screen.queryByRole('navigation', { name: 'Breadcrumb' })).toBeNull();
    fireEvent.click(within(pages).getByRole('link', { name: 'Salaries & offers' }));
    expect((await screen.findByTestId('page')).textContent).toBe('pulse /jobs/market');
    expect(within(nav).getByRole('button', { name: 'Find jobs · Salaries & offers' })).toBe(
      discover,
    );
    expect(screen.queryByRole('dialog', { name: 'Find jobs' })).toBeNull();
    fireEvent.click(apply);
    const menu = screen.getByRole('dialog', { name: 'Apply Kit' });
    fireEvent.click(within(menu).getByRole('link', { name: 'AI Apply' }));
    expect((await screen.findByTestId('page')).textContent).toBe('apply-ai /jobs/apply/ai');
    expect(screen.queryByRole('dialog', { name: 'Apply Kit' })).toBeNull();
    expect(within(nav).getByRole('button', { name: 'AI Apply' })).toBe(apply);
  });

  it('keeps Home one link and marks it current', async () => {
    renderAt('/');
    await screen.findByTestId('page');
    const nav = screen.getByRole('navigation', { name: 'Jobs' });
    expect(
      within(nav)
        .getAllByRole('link')
        .map((link) => link.getAttribute('href')),
    ).toEqual(['/jobs', '/jobs/employer']);
    expect(within(nav).getByRole('link', { name: 'Home' }).getAttribute('aria-current')).toBe(
      'page',
    );
    expect(nav.querySelectorAll('[aria-current]')).toHaveLength(1);
    expect(document.title.startsWith('Jobs')).toBe(true);
  });

  it.each([
    ['/search?q=go', 'Companies & Jobs'],
    ['/companies', 'Companies & Jobs'],
  ])('shows %s under Find jobs in the header', async (path, page) => {
    renderAt(path);
    await screen.findByTestId('page');
    const nav = screen.getByRole('navigation', { name: 'Jobs' });
    const findJobs = within(nav).getByRole('button', { name: `Find jobs · ${page}` });
    expect(findJobs.getAttribute('aria-current')).toBe('true');
    expect(nav.querySelectorAll('[aria-current]')).toHaveLength(1);
    expect(document.title.startsWith(`${page} · Find jobs · Jobs`)).toBe(true);
  });

  it('badges Pipeline with unread mail, and its pages with their counts', async () => {
    renderAt('/pipeline');
    await screen.findByTestId('page');
    const nav = screen.getByRole('navigation', { name: 'Jobs' });
    const pipeline = within(nav).getByRole('button', { name: /^Pipeline/ });
    expect(within(pipeline).getByRole('img', { name: '2 new in Pipeline' })).toBeTruthy();
    fireEvent.click(pipeline);
    const pages = screen.getByRole('dialog', { name: 'Pipeline' });
    const tracker = within(pages).getByRole('link', { name: /^Applications/ });
    const inbox = within(pages).getByRole('link', { name: /^Inbox/ });
    expect(within(tracker).getByRole('img', { name: '7 active applications' })).toBeTruthy();
    expect(within(inbox).getByRole('img', { name: '2 unread in your inbox' })).toBeTruthy();
    fireEvent.click(inbox);
    expect((await screen.findByTestId('page')).textContent).toBe('inbox /jobs/pipeline/inbox');
    expect(within(nav).getByRole('button', { name: /^Pipeline · Inbox/ })).toBe(pipeline);
    expect(screen.queryByRole('dialog', { name: 'Pipeline' })).toBeNull();
  });

  it('opens the nav drawer and the Hiring switch from the employer workspace', async () => {
    renderAt('/employer');
    await screen.findByTestId('page');
    expect(screen.getByRole('link', { name: 'Hiring' }).getAttribute('aria-current')).toBe('page');
    fireEvent.click(screen.getByRole('button', { name: 'Open Jobs navigation' }));
    const pages = screen.getByRole('navigation', { name: 'All Jobs pages' });
    fireEvent.click(within(pages).getByRole('button', { name: /^Pipeline/ }));
    fireEvent.click(within(pages).getByRole('link', { name: 'Work search' }));
    expect((await screen.findByTestId('page')).textContent).toBe('work-search /jobs/work-search');
    expect(screen.queryByRole('navigation', { name: 'All Jobs pages' })).toBeNull();
  });

  it('opens the quick switcher from the ⚙ menu and navigates across workspaces', async () => {
    renderAt('/');
    await screen.findByTestId('page');
    fireEvent.click(screen.getByRole('button', { name: 'Workspace menu' }));
    fireEvent.click(
      within(screen.getByRole('dialog', { name: 'Workspace menu' })).getByRole('button', {
        name: /Jump to a page or action/,
      }),
    );
    const dialog = await screen.findByRole('dialog', { name: /quick switcher/i });
    fireEvent.change(within(dialog).getByLabelText('Jump to a page or action'), {
      target: { value: 'Work search' },
    });
    fireEvent.click(within(dialog).getByRole('option', { name: /Work search/ }));
    expect((await screen.findByTestId('page')).textContent).toBe('work-search /jobs/work-search');
  });
});
