/**
 * @vitest-environment happy-dom
 */
import { cleanup, render, screen } from '@testing-library/react';
import { useState, type ReactNode } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTestRuntime } from '@/lib/runtime/createAppRuntime';
import { RuntimeProvider, useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { setUnifiedRailVisible } from '@/lib/chrome/unifiedRail';
import { writeSignedInHint } from '@/store/auth/signedInHint';
import { jobsAccountScope, resetJobsAccountScopeForTests } from '@jobs/store/jobsAccountScope';

const auth = vi.hoisted(() => ({
  configured: true,
  loading: false,
  authUnavailable: false,
  identityEpoch: 0,
  userId: null as string | null,
  isAnonymous: true,
  impersonating: false,
}));
const header = vi.hoisted(() => ({ available: false, phone: false }));
vi.mock('@/platform/session/authContext', () => ({
  useAuth: () => auth,
  useAuthOptional: () => auth,
}));
vi.mock('@/shell/AppHeaderContext', () => ({
  AppHeaderActions: ({ children }: { children: ReactNode }) => (header.available ? children : null),
  AppHeaderContextPortal: ({ children }: { children: ReactNode }) =>
    header.available ? children : null,
  SidebarPulsePortal: ({ children }: { children: ReactNode }) =>
    header.available ? children : null,
  useAppHeaderActionsAvailable: () => header.available,
}));
vi.mock('@jobs/shell/pipeline', () => ({
  useActiveApplicationsCount: () => 4,
  useInboxUnread: () => 2,
}));
vi.mock('@jobs/shell/roles/activeRole', () => ({
  useActiveRole: () => ({ id: 'role-1', name: 'Staff Engineer' }),
}));
vi.mock('@/lib/utils/useMediaQuery', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/utils/useMediaQuery')>()),
  useIsMobile: () => header.phone,
}));
vi.mock('@/surfaces/account/settings/useJobSearchPrefsSync', () => ({
  useJobSearchPrefsSync: () => {},
}));
vi.mock('@jobs/hooks/useUnsavedEdits', () => ({ useUnsavedNavigationGuard: () => {} }));
vi.mock('@jobs/shell/studio/JobsStudioContext', () => ({
  JobsStudioProvider: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock('@jobs/shell/studio/JobsTopBar', () => ({
  JobsTopBar: ({ placement }: { placement: string }) => (
    <div data-testid="jobs-topbar" data-placement={placement} />
  ),
}));
vi.mock('@jobs/shell/studio/JobsHeaderTools', () => ({
  JobsHeaderTools: ({ hideBell }: { hideBell?: boolean }) => (
    <div data-testid="jobs-header-tools" data-hide-bell={String(Boolean(hideBell))} />
  ),
}));
vi.mock('@jobs/shell/nav/JobsAreaTabs', () => ({
  JobsAreaTabs: () => <div data-testid="jobs-area-tabs" />,
}));
vi.mock('@jobs/shell/studio/JobsRightRail', () => ({ JobsRightRail: () => null }));
vi.mock('@jobs/shell/studio/JobsNavDrawer', () => ({
  JobsNavDrawer: () => <div data-testid="jobs-nav-drawer" />,
}));
vi.mock('@jobs/shell/studio/JobsStudioBar', () => ({ JobsStudioBar: () => null }));
vi.mock('@jobs/shell/pipeline/inbox/MailOutboxBar', () => ({ MailOutboxBar: () => null }));
vi.mock('@jobs/shell/roles/rolesDialogStore', () => ({ RolesDialogHost: () => null }));

import { JobsLayout } from './JobsLayout';

let runtime = createTestRuntime();

/** A page that reads its account once, on mount, like the Offer Comparison. */
function Page() {
  const rt = useAppRuntime();
  const [account] = useState(() => jobsAccountScope(rt));
  return <p data-testid="page-account">{account}</p>;
}

function tree() {
  return (
    <RuntimeProvider runtime={runtime}>
      <MemoryRouter initialEntries={['/jobs']}>
        <Routes>
          <Route element={<JobsLayout />}>
            <Route path="jobs" element={<Page />} />
          </Route>
        </Routes>
      </MemoryRouter>
    </RuntimeProvider>
  );
}

afterEach(() => {
  cleanup();
  writeSignedInHint(false);
  resetJobsAccountScopeForTests(runtime);
  runtime = createTestRuntime();
  setUnifiedRailVisible(false);
  Object.assign(header, { available: false, phone: false });
  Object.assign(auth, {
    authUnavailable: false,
    userId: null,
    isAnonymous: true,
  });
});

function signIn() {
  Object.assign(auth, { authUnavailable: false, userId: 'user-a', isAnonymous: false });
}

describe('JobsLayout', () => {
  it('remounts pages read as the last account when auth answers signed out', () => {
    writeSignedInHint(true, 'user-a');
    // /api/auth/me failed: pages read as the last verified account on this browser.
    Object.assign(auth, { authUnavailable: true, userId: null, isAnonymous: true });
    const view = render(tree());
    expect(screen.getByTestId('page-account').textContent).toBe('user-a');

    // The retry finds the session expired: same epoch, still no userId.
    Object.assign(auth, { authUnavailable: false });
    view.rerender(tree());
    expect(screen.getByTestId('page-account').textContent).toBe('guest');
  });

  it('keeps the nav drawer while the bar stands in the page', () => {
    signIn();
    setUnifiedRailVisible(true);
    render(tree());
    expect(screen.getByTestId('jobs-topbar').getAttribute('data-placement')).toBe('page');
    expect(screen.getByTestId('jobs-nav-drawer')).toBeTruthy();
    // The bar's own menus list every page, so the tab row stays out.
    expect(screen.queryByTestId('jobs-area-tabs')).toBeNull();
  });

  it('drops the nav drawer and keeps tools in AppHeaderActions beside the rail', () => {
    signIn();
    header.available = true;
    render(tree());
    expect(screen.queryByTestId('jobs-topbar')).toBeNull();
    expect(screen.getByTestId('jobs-header-tools')).toBeTruthy();
    expect(screen.getByTestId('jobs-header-tools').getAttribute('data-hide-bell')).toBe('true');
    expect(screen.getByTestId('jobs-area-tabs').closest('[data-tour="jobs.nav"]')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Linear Jobs' }).getAttribute('href')).toBe('/jobs');
    expect(screen.getByRole('button', { name: 'Active role search: Staff Engineer' })).toBeTruthy();
    expect(screen.getByRole('link', { name: '4 active applications' }).getAttribute('href')).toBe(
      '/jobs/pipeline',
    );
    expect(screen.getByRole('link', { name: '2 unread inbox messages' }).getAttribute('href')).toBe(
      '/jobs/pipeline?tab=inbox',
    );
    expect(screen.getByTestId('jobs-area-tabs')).toBeTruthy();
    expect(screen.queryByTestId('jobs-nav-drawer')).toBeNull();
  });

  it('keeps one workspace menu and the host drawer for guests and phones', () => {
    header.available = true;
    setUnifiedRailVisible(true);
    const view = render(tree());
    expect(screen.queryByTestId('jobs-nav-drawer')).toBeNull();
    expect(screen.getByTestId('jobs-header-tools')).toBeTruthy();
    expect(screen.getByTestId('jobs-area-tabs')).toBeTruthy();
    view.unmount();

    signIn();
    header.phone = true;
    render(tree());
    expect(screen.queryByTestId('jobs-nav-drawer')).toBeNull();
    expect(screen.getByTestId('jobs-header-tools')).toBeTruthy();
  });
});
