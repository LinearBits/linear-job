/**
 * @vitest-environment happy-dom
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useNavigate } from 'react-router-dom';
import { JobsNavDrawer } from './JobsNavDrawer';
import { JobsRightRail } from './JobsRightRail';
import { JobsStudioProvider, useRegisterStudioInspector } from './JobsStudioContext';
import { JobsTopBar } from './JobsTopBar';
import { PinButton } from './PinButton';

vi.mock('@jobs/shell/pipeline', () => ({
  useActiveApplicationsCount: () => 4,
  useInboxUnread: () => 2,
}));

vi.mock('@jobs/shell/hub/shared/useCompanionBridge', () => ({
  useCompanionBridge: () => ({
    state: { installed: true, connected: true, aiApplyBusy: false },
  }),
}));

// The ⚙ menu's Companion panel reads the account; JobsStudioBar.test covers it.
vi.mock('@jobs/shell/layout/CompanionHeaderPill', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@jobs/shell/layout/CompanionHeaderPill')>()),
  CompanionPanel: () => null,
}));

function InspectorHarness() {
  useRegisterStudioInspector({
    id: 'run:demo',
    title: 'Staff Frontend Engineer',
    subtitle: 'Acme Cloud',
    badge: 'Applying',
    revision: 1,
    render: () => <div data-testid="docked-inspector-body">Live telemetry inspector</div>,
  });
  return null;
}

describe('Jobs Studio components', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  function renderTopBar(path: string) {
    return render(
      <MemoryRouter initialEntries={[path]}>
        <JobsStudioProvider>
          <JobsTopBar placement="page" />
        </JobsStudioProvider>
      </MemoryRouter>,
    );
  }

  function menuLinks(name: string) {
    fireEvent.click(screen.getByRole('button', { name }));
    const pages = screen.getByRole('dialog', { name });
    return within(pages).getAllByRole('link');
  }

  it('folds Work Search and Network under the header’s Pipeline ▾', () => {
    renderTopBar('/jobs/work-search');
    const tracker = screen.getByRole('link', { name: /^Pipeline/ });
    expect(tracker.getAttribute('href')).toBe('/jobs/pipeline');
    expect(within(tracker).getByRole('img', { name: '4 active applications' })).toBeTruthy();
    // On another Pipeline page the split is lit without claiming that page.
    expect(tracker.getAttribute('aria-current')).toBeNull();
    expect(tracker.closest('.jobs-topbar-split')!.className).toContain('is-current');

    const links = menuLinks('Pipeline pages');
    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      '/jobs/pipeline',
      '/jobs/work-search',
      '/jobs/pipeline/network',
    ]);
    expect(
      links
        .filter((link) => link.getAttribute('aria-current') === 'page')
        .map((link) => link.getAttribute('href')),
    ).toEqual(['/jobs/work-search']);
  });

  it('marks the Pipeline button as the current page on the tracker', () => {
    renderTopBar('/jobs/pipeline');
    expect(screen.getByRole('link', { name: /^Pipeline/ }).getAttribute('aria-current')).toBe(
      'page',
    );
  });

  it('opens the Writing Kit at the profile, with ▾ for its four pages', () => {
    renderTopBar('/jobs/apply/templates');
    const kit = screen.getByRole('link', { name: /^Writing Kit/ });
    expect(kit.getAttribute('href')).toBe('/jobs/apply/profile');
    expect(kit.closest('.jobs-topbar-split')!.className).toContain('is-current');
    expect(
      menuLinks('Writing Kit pages').map((link) => [
        link.getAttribute('href'),
        link.getAttribute('aria-current'),
      ]),
    ).toEqual([
      ['/jobs/apply/profile', null],
      ['/jobs/apply/cover-letters', null],
      ['/jobs/apply/templates', 'page'],
      ['/jobs/apply/kits', null],
    ]);
  });

  it('lists every page in the header in its groups, Pipeline and Writing Kit included', () => {
    render(
      <MemoryRouter initialEntries={['/jobs/pipeline/inbox']}>
        <JobsStudioProvider>
          <JobsTopBar placement="page" />
        </JobsStudioProvider>
      </MemoryRouter>,
    );
    const nav = screen.getByRole('navigation', { name: 'Jobs' });
    expect(
      within(nav)
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual([
      'Home',
      'Market',
      'Pipeline4',
      'Inbox2',
      'Interviews',
      'AI Apply',
      'Résumés',
      'Writing Kit',
    ]);
    const inbox = within(nav).getByRole('link', { name: /^Inbox/ });
    expect(inbox.getAttribute('aria-current')).toBe('page');
    expect(within(inbox).getByRole('img', { name: '2 unread in your inbox' })).toBeTruthy();
    // Phones keep Home, Pipeline, Inbox and AI Apply; the rest wait in the drawer.
    expect(
      within(nav)
        .getAllByRole('link')
        .filter((link) => link.hasAttribute('data-phone'))
        .map((link) => link.textContent),
    ).toEqual(['Home', 'Pipeline4', 'Inbox2', 'AI Apply']);
    // Every page wears an icon, so the bar still reads when the labels fold away.
    for (const link of within(nav).getAllByRole('link')) {
      expect(link.querySelector('svg')).not.toBeNull();
    }

    expect(screen.getByRole('link', { name: /^Hiring/ }).getAttribute('href')).toBe(
      '/jobs/employer',
    );
    // Settings, the dock, density and shortcuts share one ⚙ menu beside Jump.
    expect(screen.getByRole('button', { name: 'Jump to a page or action' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Workspace menu' }));
    const menu = screen.getByRole('dialog', { name: 'Workspace menu' });
    expect(
      within(menu)
        .getByRole('link', { name: /Jobs settings/ })
        .getAttribute('href'),
    ).toBe('/jobs/settings');
    expect(within(menu).getByRole('button', { name: /Keyboard shortcuts/ })).toBeTruthy();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    expect(screen.getByRole('button', { name: 'Open Jobs navigation' })).toBeTruthy();
    // The tracker's button reads "Pipeline", not its page title.
    expect(screen.queryByRole('link', { name: /^Applications/ })).toBeNull();
    expect(screen.queryByRole('complementary')).toBeNull();
  });

  it('groups buttons that need login into the Workspace cluster and marks them locked for guests', () => {
    render(
      <MemoryRouter initialEntries={['/']}>
        <JobsStudioProvider>
          <JobsTopBar placement="page" />
        </JobsStudioProvider>
      </MemoryRouter>,
    );
    const nav = screen.getByRole('navigation', { name: 'Jobs' });
    const workspaceGroup = within(nav).getByRole('group', { name: 'Workspace' });
    expect(workspaceGroup).toBeTruthy();
    // Visible Workspace text is removed from the header
    expect(within(workspaceGroup).queryByText('Workspace')).toBeNull();

    const authLinks = within(nav)
      .getAllByRole('link')
      .filter((link) => link.getAttribute('data-requires-auth') === 'true');
    expect(authLinks.map((link) => link.textContent)).toEqual([
      'Inbox2',
      'Interviews',
      'AI Apply',
      'Writing Kit',
    ]);

    // For a guest, these links have locked styling and mention sign-in in title
    for (const link of authLinks) {
      expect(link.className).toContain('jobs-topbar-btn--locked');
      expect(link.getAttribute('title')).toContain('Sign-in required');
      expect(link.querySelector('.jobs-topbar-lock-icon')).not.toBeNull();
    }

    // Public links (Home, Market, Résumés) do not require auth
    expect(
      within(nav).getByRole('link', { name: /^Home/ }).getAttribute('data-requires-auth'),
    ).toBeNull();
    expect(
      within(nav)
        .getByRole('link', { name: /^Market/ })
        .getAttribute('data-requires-auth'),
    ).toBeNull();
    expect(
      within(nav)
        .getByRole('link', { name: /^Résumés/ })
        .getAttribute('data-requires-auth'),
    ).toBeNull();

    // Hiring and Settings also require auth
    const hiring = screen.getByRole('link', { name: /^Hiring/ });
    expect(hiring.getAttribute('data-requires-auth')).toBe('true');
    expect(hiring.getAttribute('title')).toContain('Sign-in required');

    fireEvent.click(screen.getByRole('button', { name: 'Workspace menu' }));
    const menu = screen.getByRole('dialog', { name: 'Workspace menu' });
    expect(within(menu).getByText('Sign in to change notifications, inbox and more')).toBeTruthy();
  });

  it('has no Pinned menu in the header; saved pins show in the dock', () => {
    render(
      <MemoryRouter initialEntries={['/jobs/market']}>
        <JobsStudioProvider>
          <JobsTopBar placement="page" />
          <JobsRightRail />
        </JobsStudioProvider>
      </MemoryRouter>,
    );
    expect(screen.queryByRole('button', { name: /^Pinned/ })).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: /Pinned & notes/i }));
    expect(screen.getByText('(2)').parentElement?.textContent).toBe('Pinned (2)');
    expect(screen.getByText('Find jobs')).toBeTruthy();
    expect(screen.getByText('Companies')).toBeTruthy();
  });

  it('opens the nav drawer with every page and closes it once a page is picked', () => {
    render(
      <MemoryRouter initialEntries={['/jobs/search']}>
        <JobsStudioProvider>
          <JobsTopBar placement="page" />
          <JobsNavDrawer />
        </JobsStudioProvider>
      </MemoryRouter>,
    );
    expect(screen.queryByRole('navigation', { name: 'All Jobs pages' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Open Jobs navigation' }));
    const pages = screen.getByRole('navigation', { name: 'All Jobs pages' });
    expect(
      within(pages)
        .getAllByRole('link')
        .map((link) => link.getAttribute('href')),
    ).toEqual([
      '/jobs',
      '/jobs/market',
      '/jobs/pipeline',
      '/jobs/pipeline/inbox',
      '/jobs/pipeline/interviews',
      '/jobs/work-search',
      '/jobs/pipeline/network',
      '/jobs/apply/ai',
      '/jobs/resumes',
      '/jobs/apply/profile',
      '/jobs/search',
      '/jobs/companies',
    ]);
    const applications = within(pages).getByRole('link', { name: /^Applications/ });
    expect(within(applications).getByRole('img', { name: '4 active applications' })).toBeTruthy();
    expect(within(pages).getByRole('link', { name: /^Home/ }).getAttribute('aria-current')).toBe(
      'page',
    );

    fireEvent.click(within(pages).getByRole('link', { name: 'Work Search Log' }));
    expect(screen.queryByRole('navigation', { name: 'All Jobs pages' })).toBeNull();
  });

  it('walks the header pages with the arrow keys, wrapping at the ends', () => {
    render(
      <MemoryRouter initialEntries={['/']}>
        <JobsStudioProvider>
          <JobsTopBar placement="page" />
        </JobsStudioProvider>
      </MemoryRouter>,
    );
    const nav = screen.getByRole('navigation', { name: 'Jobs' });
    const links = within(nav).getAllByRole('link');
    links[0]!.focus();
    fireEvent.keyDown(links[0]!, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(links[1]);
    fireEvent.keyDown(links[1]!, { key: 'End' });
    expect(document.activeElement).toBe(links[links.length - 1]);
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(links[0]);
    fireEvent.keyDown(links[0]!, { key: 'ArrowLeft' });
    expect(document.activeElement).toBe(links[links.length - 1]);
  });

  it('closes the nav drawer when the page changes under it', () => {
    function GoBack() {
      const navigate = useNavigate();
      return (
        <button type="button" onClick={() => void navigate('/jobs/pipeline/inbox')}>
          Elsewhere
        </button>
      );
    }
    render(
      <MemoryRouter initialEntries={['/jobs/search']}>
        <JobsStudioProvider>
          <JobsTopBar placement="page" />
          <JobsNavDrawer />
          <GoBack />
        </JobsStudioProvider>
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open Jobs navigation' }));
    expect(screen.getByRole('navigation', { name: 'All Jobs pages' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Elsewhere', hidden: true }));
    expect(screen.queryByRole('navigation', { name: 'All Jobs pages' })).toBeNull();
  });

  it('moves focus into the pin menu and walks it with the arrow keys', async () => {
    render(
      <MemoryRouter initialEntries={['/jobs/search']}>
        <JobsStudioProvider>
          <PinButton
            item={{ id: 'job:k', kind: 'job', label: 'Kernel Engineer', to: '/jobs/search?job=k' }}
          />
        </JobsStudioProvider>
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('button', { name: /Pin Kernel Engineer/ }));
    fireEvent.click(screen.getByRole('menuitemradio', { name: /Right dock/ }));
    const trigger = screen.getByRole('button', { name: /Pinned Kernel Engineer/ });
    fireEvent.click(trigger);
    const dock = screen.getByRole('menuitemradio', { name: /Right dock/ });
    const unpin = screen.getByRole('menuitem', { name: /Unpin/ });
    await waitFor(() => expect(document.activeElement).toBe(dock));
    fireEvent.keyDown(dock, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(unpin);
    fireEvent.keyDown(unpin, { key: 'Tab' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('moves focus with the dock tab selection and resizes the dock from the keyboard', () => {
    render(
      <MemoryRouter initialEntries={['/jobs/search']}>
        <JobsStudioProvider>
          <JobsRightRail />
        </JobsStudioProvider>
      </MemoryRouter>,
    );
    const inspectorTab = screen.getByRole('tab', { name: /Inspector/ });
    inspectorTab.focus();
    fireEvent.keyDown(inspectorTab, { key: 'ArrowRight' });
    const pulseTab = screen.getByRole('tab', { name: /Pulse/ });
    expect(pulseTab.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(pulseTab);
    fireEvent.keyDown(pulseTab, { key: 'End' });
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: /Pinned & notes/ }));

    const handle = screen.getByRole('separator', { name: 'Resize the right dock' });
    expect(handle.getAttribute('aria-valuenow')).toBe('340');
    fireEvent.keyDown(handle, { key: 'ArrowLeft' });
    expect(handle.getAttribute('aria-valuenow')).toBe('356');
    fireEvent.keyDown(handle, { key: 'Home' });
    expect(handle.getAttribute('aria-valuenow')).toBe('288');

    // The edge lights while it is dragged, and stops once the drag ends.
    fireEvent.pointerDown(handle, { clientX: 500 });
    expect(handle.getAttribute('data-resizing')).toBe('true');
    fireEvent.pointerUp(window);
    expect(handle.getAttribute('data-resizing')).toBe('false');
  });

  it('pins items to the right dock and persists scratchpad notes', () => {
    render(
      <MemoryRouter initialEntries={['/jobs/search']}>
        <JobsStudioProvider>
          <PinButton
            showLabel
            item={{
              id: 'job:test-role',
              kind: 'job',
              label: 'Founding Systems Engineer',
              subtitle: 'LinearBits',
              to: '/jobs/search?job=test-role',
              badge: '96%',
            }}
          />
          <JobsRightRail />
        </JobsStudioProvider>
      </MemoryRouter>,
    );

    fireEvent.click(
      screen.getByRole('button', {
        name: /Pin Founding Systems Engineer to Studio/i,
      }),
    );
    fireEvent.click(screen.getByRole('menuitemradio', { name: /Right Dock/i }));

    fireEvent.click(screen.getByRole('tab', { name: /Pinned & notes/i }));
    expect(screen.getByText('Founding Systems Engineer')).toBeTruthy();

    const pad = screen.getByLabelText(/^Notes$/) as HTMLTextAreaElement;
    fireEvent.change(pad, { target: { value: 'Call recruiter Thursday' } });
    expect(pad.value).toBe('Call recruiter Thursday');
  });

  it('docks active inspector into Studio Right Rail and renders Live Pulse', () => {
    render(
      <MemoryRouter initialEntries={['/jobs/apply/ai']}>
        <JobsStudioProvider>
          <InspectorHarness />
          <JobsRightRail />
        </JobsStudioProvider>
      </MemoryRouter>,
    );

    expect(screen.getByTestId('docked-inspector-body')).toBeTruthy();
    expect(screen.getByText('Staff Frontend Engineer')).toBeTruthy();

    fireEvent.click(screen.getByRole('tab', { name: /Pulse/i }));
    expect(screen.getByText('Pipeline & inbox')).toBeTruthy();
    expect(screen.getByText('4')).toBeTruthy();
    expect(screen.getByText('2')).toBeTruthy();
  });
});
