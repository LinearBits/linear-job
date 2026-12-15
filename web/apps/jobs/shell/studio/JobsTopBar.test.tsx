/**
 * @vitest-environment happy-dom
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setUnifiedRailVisible } from '@/lib/chrome/unifiedRail';
import { subscribeGlobalSearch } from '@/lib/search/searchEvents';
import { JobsNavDrawer } from './JobsNavDrawer';
import { JobsStudioProvider } from './JobsStudioContext';
import { JobsTopBar } from './JobsTopBar';

const env = vi.hoisted(() => ({
  phone: false,
  narrow: false,
  auth: {
    configured: true,
    loading: false,
    userId: 'user-a' as string | null,
    isAnonymous: false,
  },
}));

vi.mock('@/platform/session/authContext', () => ({ useAuthOptional: () => env.auth }));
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
  useCompanionBridge: () => ({ state: { installed: true, connected: true, aiApplyBusy: false } }),
}));
vi.mock('@jobs/shell/layout/CompanionHeaderPill', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@jobs/shell/layout/CompanionHeaderPill')>()),
  CompanionPanel: () => null,
}));
vi.mock('@jobs/shell/hub/shared/CreditsWidget', () => ({
  CreditsWidget: () => <span data-testid="credits" />,
}));
vi.mock('@jobs/shell/pipeline/NotificationBell', () => ({
  NotificationBell: () => <button type="button" aria-label="Jobs notifications" />,
}));
vi.mock('@jobs/shell/roles/RoleSwitcher', () => ({
  RoleSwitcher: () => <button type="button" aria-label="Search roles" />,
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

function tabLinks(name: string) {
  return within(screen.getByRole('navigation', { name }))
    .getAllByRole('link')
    .map((link) => [link.textContent, link.getAttribute('href')]);
}

function expectTools() {
  expect(screen.getByRole('button', { name: 'Search roles' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Jump to a page or action' })).toBeTruthy();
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
  Object.assign(env.auth, { userId: 'user-a', isAnonymous: false });
});

describe('JobsTopBar beside the unified rail (tools mode)', () => {
  it('keeps the tools and the open workspace’s pages, leaving the workspaces to the rail', () => {
    const { container } = renderBar('/jobs/pipeline/inbox');
    expect(container.querySelector('.jobs-topbar')!.getAttribute('data-mode')).toBe('tools');
    expect(screen.queryByRole('navigation', { name: 'Jobs' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Open Jobs navigation' })).toBeNull();
    expect(screen.queryByRole('link', { name: /^Hiring/ })).toBeNull();
    expect(screen.queryByRole('link', { name: /^Home/ })).toBeNull();

    expect(tabLinks('Pipeline')).toEqual([
      ['Applications4', '/jobs/pipeline'],
      ['Inbox2', '/jobs/pipeline/inbox'],
      ['Interviews', '/jobs/pipeline/interviews'],
      ['Work Search', '/jobs/work-search'],
      ['Network', '/jobs/pipeline/network'],
    ]);
    const nav = screen.getByRole('navigation', { name: 'Pipeline' });
    expect(
      within(nav)
        .getByRole('link', { name: /^Inbox/ })
        .getAttribute('aria-current'),
    ).toBe('page');
    expectTools();
  });

  it('lists the Apply Kit pages with the Writing Kit ▾ for its four pages', () => {
    renderBar('/jobs/apply/templates');
    expect(tabLinks('Apply Kit').map(([, href]) => href)).toEqual([
      '/jobs/apply/ai',
      '/jobs/resumes',
      '/jobs/apply/profile',
    ]);
    fireEvent.click(screen.getByRole('button', { name: 'Writing Kit pages' }));
    const pages = screen.getByRole('dialog', { name: 'Writing Kit pages' });
    expect(
      within(pages)
        .getAllByRole('link')
        .map((link) => link.getAttribute('href')),
    ).toEqual([
      '/jobs/apply/profile',
      '/jobs/apply/cover-letters',
      '/jobs/apply/templates',
      '/jobs/apply/kits',
    ]);
  });

  it('opens Interview destinations from the keyboard and focuses the active destination', async () => {
    renderBar('/jobs/pipeline/scheduler');
    const trigger = screen.getByRole('button', { name: 'Interviews pages' });
    trigger.focus();
    fireEvent.keyDown(trigger, { key: 'ArrowDown' });
    const menu = screen.getByRole('dialog', { name: 'Interviews pages' });
    expect(
      within(screen.getByRole('navigation', { name: 'Pipeline' }))
        .getByRole('link', { name: 'Interviews' })
        .getAttribute('aria-current'),
    ).toBe('location');
    const scheduler = within(menu).getByRole('link', { name: 'Scheduler' });
    expect(scheduler.getAttribute('aria-current')).toBe('page');
    expect(within(menu).getByRole('link', { name: 'Mock interviews' })).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(scheduler));

    fireEvent.keyDown(scheduler, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Interviews pages' })).toBeNull();
    expect(menu.hasAttribute('inert')).toBe(true);
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it('lists Home’s views on Home, and keeps the tour anchor on the bar', () => {
    const { container } = renderBar('/jobs');
    expect(tabLinks('Home')).toEqual([
      ['For you', '/jobs'],
      ['Find jobs', '/jobs/search'],
      ['Companies', '/jobs/companies'],
    ]);
    const anchor = container.querySelector('[data-tour="jobs.nav"]');
    expect(anchor?.className).toContain('jobs-topbar-row');
    expectTools();
  });

  it('names a single-page workspace instead of listing tabs', () => {
    renderBar('/jobs/employer');
    expect(screen.queryByRole('navigation')).toBeNull();
    expect(document.querySelector('.jobs-topbar-crumb')?.textContent).toBe('Hiring Studio');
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

  it('shuts a drawer left open once the rail appears', () => {
    setUnifiedRailVisible(false);
    renderBar('/jobs/search', 'header', true);
    fireEvent.click(screen.getByRole('button', { name: 'Open Jobs navigation' }));
    expect(screen.getByRole('navigation', { name: 'All Jobs pages' })).toBeTruthy();

    act(() => setUnifiedRailVisible(true));
    expect(screen.queryByRole('navigation', { name: 'All Jobs pages' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Open Jobs navigation' })).toBeNull();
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
    ).toEqual(['Home', 'Discover', 'Pipeline2', 'Apply Kit', 'Hiring']);
    expect(tabLinks('Pipeline').map(([, href]) => href)).toContain('/jobs/pipeline/inbox');
    expect(screen.getByRole('button', { name: 'Open Jobs navigation' })).toBeTruthy();
    expect(screen.getByRole('link', { name: /^Hiring/ }).getAttribute('href')).toBe(
      '/jobs/employer',
    );
  }

  it('shows the workspace switcher while the rail is hidden', () => {
    setUnifiedRailVisible(false);
    expectFull(renderBar('/jobs/pipeline/inbox').container);
  });

  it('shows the workspace switcher for a guest, whose rail has no Jobs entry', () => {
    Object.assign(env.auth, { userId: null, isAnonymous: true });
    expectFull(renderBar('/jobs/pipeline/inbox').container);
  });

  it('shows the workspace switcher on a phone, where the rail is an overlay', () => {
    env.phone = true;
    expectFull(renderBar('/jobs/pipeline/inbox').container);
  });

  it('groups member tools on small phones and restores focus on Escape', () => {
    env.phone = true;
    env.narrow = true;
    renderBar('/jobs');
    const trigger = screen.getByLabelText('Jobs tools');
    const menu = trigger.closest('details')!;
    expect(menu.open).toBe(false);
    fireEvent.click(trigger);
    expect(menu.open).toBe(true);
    const bell = within(menu).getByRole('button', { name: 'Jobs notifications' });
    fireEvent.keyDown(bell, { key: 'Escape' });
    expect(menu.open).toBe(false);
    expect(document.activeElement).toBe(trigger);
  });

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
    fireEvent.click(nav.getByRole('button', { name: 'Apply Kit' }));
    expect(nav.getByRole('link', { name: 'Templates' })).toBeTruthy();
    fireEvent.click(pipeline);
    expect(nav.queryByRole('link', { name: 'Scheduler' })).toBeNull();
  });

  it('shows the workspace switcher when the bar stands in the page (tests, embeds)', () => {
    expectFull(renderBar('/jobs/pipeline/inbox', 'page').container);
  });
});
