/**
 * @vitest-environment happy-dom
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { onOpenFeedback } from '@linearbits/shared/feedback/feedbackBus';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setUnifiedRailVisible } from '@/lib/chrome/unifiedRail';
import { subscribeGlobalSearch } from '@/lib/search/searchEvents';
import { useReportUnsavedEdits, useUnsavedNavigationGuard } from '@jobs/hooks/useUnsavedEdits';
import { JobsNavDrawer } from './JobsNavDrawer';
import { JobsStudioProvider } from './JobsStudioContext';
import { JobsTopBar } from './JobsTopBar';

const env = vi.hoisted(() => ({
  phone: false,
  narrow: false,
  off: new Set<string>(),
  companion: { installed: true, connected: true, aiApplyBusy: false, aiApplyNeedsUser: 0 },
  auth: {
    configured: true,
    loading: false,
    userId: 'user-a' as string | null,
    isAnonymous: false,
    impersonating: false,
  },
}));

vi.mock('@/platform/session/authContext', () => ({ useAuthOptional: () => env.auth }));
vi.mock('@/platform/config/useSiteConfigFeatures', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/platform/config/useSiteConfigFeatures')>()),
  useFeatureFlagReader: () => (key: string) => !env.off.has(key),
  useFeatureFlag: (key: string) => !env.off.has(key),
}));
vi.mock('@/lib/utils/useMediaQuery', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/utils/useMediaQuery')>()),
  useIsMobile: () => env.phone,
  useMediaQuery: () => env.narrow,
}));
vi.mock('@jobs/shell/pipeline', () => ({
  useActiveApplicationsCount: () => 4,
  useInboxUnread: () => 2,
}));
vi.mock('@jobs/shell/hub/shared/useCompanionBridge', () => ({
  useCompanionBridge: () => ({ state: env.companion }),
}));
vi.mock('@jobs/shell/layout/CompanionHeaderPill', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@jobs/shell/layout/CompanionHeaderPill')>()),
  CompanionPanel: () => null,
}));
vi.mock('@jobs/shell/hub/shared/CreditsWidget', () => ({
  CreditsWidget: () => <span data-testid="credits" />,
  CreditsMenuItem: () => null,
}));
vi.mock('@jobs/shell/pipeline/NotificationBell', () => ({
  NotificationBell: () => <button tabIndex={0} type="button" aria-label="Jobs notifications" />,
}));

function renderBar(path: string, placement: 'header' | 'page' = 'header', withDrawer = false) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <JobsStudioProvider>
        <JobsTopBar placement={placement} />
        {withDrawer ? <JobsNavDrawer /> : null}
      </JobsStudioProvider>
    </MemoryRouter>,
  );
}

function expectTools() {
  // Jump and the role searches sit inside the ⚙ menu, not beside it.
  expect(screen.queryByRole('button', { name: 'Jump to a page or action' })).toBeNull();
  expect(screen.getByTestId('credits')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Jobs notifications' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Workspace menu' })).toBeTruthy();
}

beforeEach(() => {
  window.localStorage.clear();
  setUnifiedRailVisible(true);
});

afterEach(() => {
  cleanup();
  setUnifiedRailVisible(false);
  env.phone = false;
  env.narrow = false;
  env.off.clear();
  Object.assign(env.auth, { userId: 'user-a', isAnonymous: false, impersonating: false });
  Object.assign(env.companion, { aiApplyBusy: false, aiApplyNeedsUser: 0 });
});

describe('JobsTopBar beside the unified rail (tools mode)', () => {
  it('keeps the three menus and tools available beside the rail', () => {
    const { container } = renderBar('/jobs/pipeline/inbox');
    expect(container.querySelector('.jobs-topbar')!.getAttribute('data-mode')).toBe('tools');
    expect(screen.queryByRole('button', { name: 'Open Jobs navigation' })).toBeNull();
    const nav = within(screen.getByRole('navigation', { name: 'Jobs' }));
    expect(nav.getByRole('button', { name: 'Find jobs' })).toBeTruthy();
    expect(nav.getByRole('button', { name: 'Apply' })).toBeTruthy();
    const pipeline = nav.getByRole('button', { name: 'Pipeline · Inbox · 2 new in Pipeline' });
    expect(pipeline.getAttribute('aria-current')).toBe('true');
    expect(screen.queryByRole('link', { name: 'Inbox' })).toBeNull();
    fireEvent.click(pipeline);
    const menu = within(screen.getByRole('dialog', { name: 'Pipeline' }));
    expect(menu.getByRole('link', { name: 'Inbox' }).getAttribute('aria-current')).toBe('page');
    expect(menu.getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual([
      '/jobs/pipeline',
      '/jobs/pipeline/follow-ups',
      '/jobs/pipeline/inbox',
      '/jobs/pipeline/interviews',
      '/jobs/pipeline/network',
      '/jobs/work-search',
      '/jobs/pipeline/scheduler',
      '/jobs/pipeline/interviews/mock',
    ]);
    expectTools();
  });

  it('walks an open menu and switches between the three menus with the keyboard', async () => {
    renderBar('/jobs/market/salaries');
    const discover = screen.getByRole('button', { name: 'Find jobs · Pay bands' });
    discover.focus();
    fireEvent.keyDown(discover, { key: 'ArrowDown' });
    const salary = screen.getByRole('link', { name: 'Pay bands' });
    await waitFor(() => expect(document.activeElement).toBe(salary));
    fireEvent.keyDown(salary, { key: 'ArrowDown' });
    const scout = screen.getByRole('link', { name: 'Companies & Jobs' });
    expect(document.activeElement).toBe(scout);
    fireEvent.keyDown(scout, { key: 'ArrowRight' });
    const ai = screen.getByRole('link', { name: 'Résumés' });
    await waitFor(() => expect(document.activeElement).toBe(ai));
    expect(discover.getAttribute('aria-expanded')).toBe('false');
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    fireEvent.keyDown(ai, { key: 'ArrowLeft' });
    await waitFor(() => expect(discover.getAttribute('aria-expanded')).toBe('true'));
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('link', { name: 'Pay bands' })),
    );
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowLeft' });
    const apps = screen.getByRole('link', { name: 'Applications' });
    await waitFor(() => expect(document.activeElement).toBe(apps));
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
  });

  it('hides disabled market, inbox and interview pages and their badges and subroutes', () => {
    env.off = new Set(['jobs_market', 'jobs_inbox', 'jobs_interviews']);
    renderBar('/jobs/pipeline');
    expect(screen.queryByRole('button', { name: 'Find jobs' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Companies & Jobs' }).getAttribute('href')).toBe(
      '/jobs/search',
    );
    const pipeline = screen.getByRole('button', { name: 'Pipeline · Applications' });
    fireEvent.click(pipeline);
    const menu = within(screen.getByRole('dialog', { name: 'Pipeline' }));
    expect(menu.getAllByRole('link').map((link) => link.getAttribute('aria-label'))).toEqual([
      'Applications',
      'Follow-ups',
      'Network',
      'Work search',
    ]);
    expect(menu.queryByText('Interview tools')).toBeNull();
    expect(menu.queryByRole('img', { name: /unread/ })).toBeNull();
  });

  it('keeps all application pages one menu away beside the rail', async () => {
    renderBar('/jobs/apply/templates');
    const trigger = screen.getByRole('button', { name: 'Apply · Templates' });
    trigger.focus();
    fireEvent.keyDown(trigger, { key: 'ArrowDown' });
    const pages = screen.getByRole('dialog', { name: 'Apply Kit' });
    expect(
      within(pages)
        .getAllByRole('link')
        .map((link) => link.getAttribute('href')),
    ).toEqual([
      '/jobs/resumes',
      '/jobs/apply/ai',
      '/jobs/apply/profile',
      '/jobs/apply/cover-letters',
      '/jobs/apply/templates',
      '/jobs/apply/kits',
    ]);
    const templates = within(pages).getByRole('link', { name: 'Templates' });
    await waitFor(() => expect(document.activeElement).toBe(templates));
    fireEvent.keyDown(templates, { key: 'Home' });
    const ai = within(pages).getByRole('link', { name: 'Résumés' });
    expect(document.activeElement).toBe(ai);
    fireEvent.keyDown(ai, { key: 'Escape' });
    await waitFor(() => expect(document.activeElement).toBe(trigger));
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
  });

  it('surfaces pending applications from the connected Companion ahead of busy status', () => {
    Object.assign(env.companion, { aiApplyBusy: true, aiApplyNeedsUser: 2 });
    renderBar('/jobs/search');
    const apply = screen.getByRole('button', { name: 'Apply · 2 applications need you' });
    fireEvent.click(apply);
    const menu = within(screen.getByRole('dialog', { name: 'Apply Kit' }));
    expect(menu.getByRole('link', { name: 'AI Apply' }).textContent).toContain(
      '2 applications need you',
    );
  });

  it('only shows live activity in the member’s own session', () => {
    env.companion.aiApplyBusy = true;
    const bar = renderBar('/jobs');
    expect(screen.getByRole('button', { name: 'Apply · Applying now' })).toBeTruthy();
    bar.unmount();
    env.auth.impersonating = true;
    renderBar('/jobs');
    expect(screen.getByRole('button', { name: 'Apply' })).toBeTruthy();
  });

  it('omits disabled modules and links directly to the last available destination', () => {
    env.off.add('jobs_ai_apply');
    const bar = renderBar('/jobs');
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    const menu = within(screen.getByRole('dialog', { name: 'Apply Kit' }));
    expect(menu.queryByRole('link', { name: 'AI Apply' })).toBeNull();
    expect(menu.getByRole('link', { name: 'Cover letters' })).toBeTruthy();
    bar.unmount();
    env.off.add('jobs_writing_kit');
    renderBar('/jobs');
    expect(screen.getByRole('link', { name: 'Résumés' }).getAttribute('href')).toBe(
      '/jobs/resumes',
    );
    expect(screen.queryByRole('button', { name: /Apply/ })).toBeNull();
  });

  it('opens Interview destinations from the keyboard and focuses the active destination', async () => {
    renderBar('/jobs/pipeline/scheduler');
    const trigger = screen.getByRole('button', { name: /^Pipeline · Scheduler/ });
    trigger.focus();
    fireEvent.keyDown(trigger, { key: 'ArrowDown' });
    const menu = screen.getByRole('dialog', { name: 'Pipeline' });
    expect(
      within(menu).getByRole('link', { name: 'Interviews' }).hasAttribute('aria-current'),
    ).toBe(false);
    expect(within(menu).getByText('Interview tools')).toBeTruthy();
    const scheduler = within(menu).getByRole('link', { name: 'Scheduler' });
    expect(scheduler.getAttribute('aria-current')).toBe('page');
    expect(within(menu).getByRole('link', { name: 'Mock interviews' })).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(scheduler));

    fireEvent.keyDown(scheduler, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Pipeline' })).toBeNull();
    expect(menu.hasAttribute('inert')).toBe(true);
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it('keeps Home a single link, and the tour anchor on the bar', () => {
    const { container } = renderBar('/jobs');
    const nav = within(screen.getByRole('navigation', { name: 'Jobs' }));
    expect(nav.getByRole('link', { name: 'Home' }).getAttribute('aria-current')).toBe('page');
    expect(nav.getAllByRole('link').map((link) => link.textContent)).toEqual(['Home', 'Hiring']);
    const anchor = container.querySelector('[data-tour="jobs.nav"]');
    expect(anchor?.className).toContain('jobs-topbar-row');
    expectTools();
  });

  it('highlights the direct Hiring link without repeating the title', () => {
    renderBar('/jobs/employer');
    expect(screen.getByRole('link', { name: 'Hiring' }).getAttribute('aria-current')).toBe('page');
    expect(document.querySelector('.jobs-topbar-crumb')).toBeNull();
  });

  it('keeps Jobs settings in the ⚙ menu', () => {
    renderBar('/jobs/settings');
    fireEvent.click(screen.getByRole('button', { name: 'Workspace menu' }));
    const menu = screen.getByRole('dialog', { name: 'Workspace menu' });
    expect(
      within(menu)
        .getByRole('link', { name: /Jobs settings/ })
        .getAttribute('href'),
    ).toBe('/jobs/settings');
  });

  it('opens the feedback form from the ⚙ menu, and only while feedback is on', async () => {
    const opened = vi.fn();
    const stop = onOpenFeedback(opened);
    const { unmount } = renderBar('/jobs/apply/ai');
    fireEvent.click(screen.getByRole('button', { name: 'Workspace menu' }));
    fireEvent.click(screen.getByRole('button', { name: /^Send feedback/ }));
    await waitFor(() => expect(opened).toHaveBeenCalledTimes(1));
    unmount();
    env.off.add('feedback');
    renderBar('/jobs/apply/ai');
    fireEvent.click(screen.getByRole('button', { name: 'Workspace menu' }));
    expect(screen.queryByRole('button', { name: /^Send feedback/ })).toBeNull();
    stop();
  });

  it('shuts a drawer left open once the rail appears', () => {
    setUnifiedRailVisible(false);
    renderBar('/jobs/search', 'header', true);
    fireEvent.click(screen.getByRole('button', { name: 'Open Jobs navigation' }));
    expect(screen.getByRole('navigation', { name: 'All Jobs pages' })).toBeTruthy();

    act(() => setUnifiedRailVisible(true));
    expect(screen.queryByRole('navigation', { name: 'All Jobs pages' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Open Jobs navigation' })).toBeNull();
  });

  it.each([
    ['/jobs/resumes', 'Apply · Résumés', 'Résumés'],
    ['/jobs/market', 'Find jobs · Salaries & offers', 'Salaries & offers'],
    ['/jobs/pipeline', 'Pipeline · Applications · 2 new in Pipeline', 'Applications'],
  ])('preserves focus in the %s menu while the rail changes width', async (path, name, link) => {
    renderBar(path);
    const trigger = screen.getByRole('button', { name });
    fireEvent.click(trigger);
    const item = screen.getByRole('link', { name: link });
    await waitFor(() => expect(document.activeElement).toBe(item));
    act(() => setUnifiedRailVisible(false));
    expect(screen.getByRole('button', { name })).toBe(trigger);
    expect(document.activeElement).toBe(item);
    act(() => setUnifiedRailVisible(true));
    expect(document.activeElement).toBe(item);
    fireEvent.keyDown(item, { key: 'Escape' });
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it('returns focus to the drawer opener after a pointer opens it from another control', async () => {
    setUnifiedRailVisible(false);
    renderBar('/jobs/search', 'header', true);
    screen.getByRole('button', { name: 'Workspace menu' }).focus();
    const trigger = screen.getByRole('button', { name: 'Open Jobs navigation' });
    fireEvent.click(trigger);
    const close = screen.getByRole('button', { name: 'Close Jobs navigation' });
    close.focus();
    fireEvent.click(close);

    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it('hands the Jobs drawer opener to global search when its shortcut is pressed', () => {
    setUnifiedRailVisible(false);
    renderBar('/jobs/pipeline', 'header', true);
    const trigger = screen.getByRole('button', { name: 'Open Jobs navigation' });
    trigger.focus();
    fireEvent.click(trigger);
    const open = vi.fn();
    const unsubscribe = subscribeGlobalSearch(open);
    try {
      fireEvent.keyDown(screen.getByRole('button', { name: 'Close Jobs navigation' }), {
        key: 'k',
        ctrlKey: true,
      });
      expect(open).toHaveBeenCalledWith(trigger);
      expect(screen.queryByRole('navigation', { name: 'All Jobs pages' })).toBeNull();
    } finally {
      unsubscribe();
    }
  });
});

describe('JobsTopBar full mode (switcher, pages and tools)', () => {
  function expectFull(container: HTMLElement) {
    expect(container.querySelector('.jobs-topbar')!.getAttribute('data-mode')).toBe('full');
    const nav = screen.getByRole('navigation', { name: 'Jobs' });
    // The tour points at the row, which stays visible on phones where the switcher folds away.
    expect(container.querySelector('[data-tour="jobs.nav"]')?.className).toContain(
      'jobs-topbar-row',
    );
    expect(
      within(nav)
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual(['Home', 'Hiring']);
    expect(within(nav).getByRole('button', { name: 'Apply' })).toBeTruthy();
    expect(within(nav).getByRole('button', { name: 'Find jobs' })).toBeTruthy();
    expect(within(nav).getByRole('button', { name: /^Pipeline · Inbox/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Open Jobs navigation' })).toBeTruthy();
    expect(screen.getByRole('link', { name: /^Hiring/ }).getAttribute('href')).toBe(
      '/jobs/employer',
    );
  }

  it('shows the workspace switcher while the rail is hidden', () => {
    setUnifiedRailVisible(false);
    expectFull(renderBar('/jobs/pipeline/inbox').container);
  });

  it('has one Apply control and keeps the trigger in the arrow key order across routes', async () => {
    setUnifiedRailVisible(false);
    renderBar('/jobs');
    const nav = within(screen.getByRole('navigation', { name: 'Jobs' }));
    const findJobs = nav.getByRole('button', { name: 'Find jobs' });
    findJobs.focus();
    fireEvent.keyDown(findJobs, { key: 'ArrowRight' });
    const apply = nav.getByRole('button', { name: 'Apply' });
    expect(document.activeElement).toBe(apply);
    fireEvent.click(apply);
    fireEvent.click(screen.getByRole('link', { name: 'AI Apply' }));
    expect(screen.queryByRole('link', { name: /Apply/ })).toBeNull();
    expect(nav.getByRole('button', { name: 'AI Apply' })).toBe(apply);
    expect(apply.getAttribute('aria-current')).toBe('true');
    await waitFor(() => expect(document.activeElement).toBe(apply));
    fireEvent.keyDown(apply, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(nav.getByRole('link', { name: 'Hiring' }));
  });

  it('keeps the menu and current page when the user stays with unsaved edits', async () => {
    function Editor() {
      useUnsavedNavigationGuard();
      useReportUnsavedEdits(true);
      return null;
    }
    render(
      <MemoryRouter>
        <Editor />
      </MemoryRouter>,
    );
    const confirm = vi.fn(() => false);
    vi.stubGlobal('confirm', confirm);
    try {
      renderBar('/jobs/resumes', 'page');
      const apply = screen.getByRole('button', { name: 'Apply · Résumés' });
      fireEvent.click(apply);
      fireEvent.click(screen.getByRole('link', { name: 'AI Apply' }));
      await act(async () => {});
      expect(confirm).toHaveBeenCalledOnce();
      expect(apply.getAttribute('aria-expanded')).toBe('true');
      expect(screen.getByRole('link', { name: 'Résumés' }).getAttribute('aria-current')).toBe(
        'page',
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('shows the workspace switcher for a guest, whose rail has no Jobs entry', () => {
    Object.assign(env.auth, { userId: null, isAnonymous: true });
    expectFull(renderBar('/jobs/pipeline/inbox').container);
  });

  it('shows the workspace switcher on a phone, where the rail is an overlay', () => {
    env.phone = true;
    expectFull(renderBar('/jobs/pipeline/inbox').container);
  });

  it.each([true, false])(
    'groups tools and restores focus on a narrow display (phone %s)',
    (phone) => {
      env.phone = phone;
      env.narrow = true;
      renderBar('/jobs');
      expect(screen.getByRole('button', { name: 'Find jobs' })).toBeTruthy();
      expect(screen.getByRole('button', { name: /^Pipeline/ })).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Apply' })).toBeTruthy();
      const trigger = screen.getByLabelText('Jobs tools');
      const menu = trigger.closest('details')!;
      expect(menu.open).toBe(false);
      fireEvent.click(trigger);
      expect(menu.open).toBe(true);
      const bell = within(menu).getByRole('button', { name: 'Jobs notifications' });
      fireEvent.keyDown(bell, { key: 'Escape' });
      expect(menu.open).toBe(false);
      expect(document.activeElement).toBe(trigger);
    },
  );

  it('expands only the current workspace in the phone drawer and exposes the Interview subroutes', () => {
    env.phone = true;
    renderBar('/jobs/pipeline/scheduler', 'header', true);
    fireEvent.click(screen.getByRole('button', { name: 'Open Jobs navigation' }));
    const nav = within(screen.getByRole('navigation', { name: 'All Jobs pages' }));
    const pipeline = nav.getByRole('button', { name: /^Pipeline/ });
    expect(pipeline.getAttribute('aria-expanded')).toBe('true');
    expect(nav.getByRole('link', { name: 'Scheduler' }).getAttribute('aria-current')).toBe('page');
    expect(nav.getByRole('link', { name: 'Interviews' }).hasAttribute('aria-current')).toBe(false);
    expect(nav.queryByRole('link', { name: 'Templates' })).toBeNull();
    fireEvent.click(nav.getByRole('button', { name: 'Apply' }));
    expect(nav.getByRole('link', { name: 'AI Apply' })).toBeTruthy();
    expect(nav.getByRole('link', { name: 'Templates' })).toBeTruthy();
    fireEvent.click(pipeline);
    expect(nav.queryByRole('link', { name: 'Scheduler' })).toBeNull();
  });

  it('shows the workspace switcher when the bar stands in the page (tests, embeds)', () => {
    expectFull(renderBar('/jobs/pipeline/inbox', 'page').container);
  });
});
