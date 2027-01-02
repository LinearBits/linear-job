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

const companion = vi.hoisted(() => ({
  state: { installed: true, connected: true, aiApplyBusy: false, needsReconnect: false },
}));
vi.mock('@jobs/shell/hub/shared/useCompanionBridge', () => ({
  useCompanionBridge: () => companion,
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

  it('lights the open workspace and lists its pages, with counts', () => {
    renderTopBar('/jobs/work-search');
    const spaces = screen.getByRole('navigation', { name: 'Jobs' });
    expect(
      within(spaces)
        .getAllByRole('link')
        .map((link) => [link.textContent, link.getAttribute('href')]),
    ).toEqual([
      ['Home', '/jobs'],
      ['Hiring', '/jobs/employer'],
    ]);
    const apply = within(spaces).getByRole('button', { name: 'Apply' });
    expect(apply.getAttribute('aria-expanded')).toBe('false');
    expect(apply.querySelector('svg')).not.toBeNull();
    const pipeline = within(spaces).getByRole('button', { name: /^Pipeline · Work search/ });
    // The workspace is the current group; only the page link says "page".
    expect(pipeline.getAttribute('aria-current')).toBe('true');
    // A closed workspace still signals what wants attention inside it.
    expect(within(pipeline).getByRole('img', { name: '2 new in Pipeline' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /^Pipeline/ }));
    const pages = screen.getByRole('dialog', { name: 'Pipeline' });
    const links = within(pages).getAllByRole('link');
    expect(links.map((link) => link.getAttribute('aria-label'))).toEqual([
      'Applications',
      'Follow-ups',
      'Inbox',
      'Interviews',
      'Network',
      'Work search',
      'Scheduler',
      'Mock interviews',
    ]);
    expect(
      links
        .filter((link) => link.getAttribute('aria-current') === 'page')
        .map((link) => link.getAttribute('href')),
    ).toEqual(['/jobs/work-search']);
    const applications = within(pages).getByRole('link', { name: /^Applications/ });
    expect(within(applications).getByRole('img', { name: '4 active applications' })).toBeTruthy();
    // Every entry wears an icon, so the bar still reads when its labels fold away.
    for (const link of [...within(spaces).getAllByRole('link'), ...links]) {
      expect(link.querySelector('svg')).not.toBeNull();
    }
  });

  it('follows the route and marks exactly one Find jobs destination', () => {
    renderTopBar('/jobs/market/salaries');
    const discover = screen.getByRole('button', { name: 'Find jobs · Pay bands' });
    expect(discover.getAttribute('aria-current')).toBe('true');
    fireEvent.click(discover);
    const pages = screen.getByRole('dialog', { name: 'Find jobs' });
    expect(
      within(pages)
        .getAllByRole('link')
        .map((link) => [link.getAttribute('aria-label'), link.getAttribute('aria-current')]),
    ).toEqual([
      ['Companies & Jobs', null],
      ['Salaries & offers', null],
      ['Pay bands', 'page'],
    ]);
  });

  it('opens Apply at the current template and distinguishes guest access to Résumés', () => {
    renderTopBar('/jobs/apply/templates');
    const apply = screen.getByRole('button', { name: 'Apply · Templates' });
    expect(apply.getAttribute('aria-current')).toBe('true');
    fireEvent.click(apply);
    const menu = within(screen.getByRole('dialog', { name: 'Apply Kit' }));
    expect(menu.getByText('Writing Kit')).toBeTruthy();
    expect(
      menu
        .getAllByRole('link')
        .map((link) => [link.getAttribute('href'), link.getAttribute('aria-current')]),
    ).toEqual([
      ['/jobs/resumes', null],
      ['/jobs/apply/ai', null],
      ['/jobs/apply/profile', null],
      ['/jobs/apply/cover-letters', null],
      ['/jobs/apply/templates', 'page'],
      ['/jobs/apply/kits', null],
    ]);
    for (const link of menu.getAllByRole('link')) {
      const requiresSignIn = link.getAttribute('href') !== '/jobs/resumes';
      expect(link.classList.contains('is-locked')).toBe(requiresSignIn);
      expect(Boolean(link.querySelector('.jobs-nav-lock'))).toBe(requiresSignIn);
    }
    fireEvent.click(menu.getByRole('link', { name: 'Résumés' }));
    expect(screen.queryByRole('dialog', { name: 'Apply Kit' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Apply · Résumés' })).toBeTruthy();
  });

  it('names a page without sibling tabs instead of listing tabs', () => {
    renderTopBar('/jobs/settings');
    expect(screen.queryByRole('navigation', { name: 'Home' })).toBeNull();
    expect(document.querySelector('.jobs-topbar-crumb')?.textContent).toBe('Settings');
  });

  it('lights no workspace on a page outside the nav', () => {
    renderTopBar('/jobs/resume-parser');
    const spaces = screen.getByRole('navigation', { name: 'Jobs' });
    expect(spaces.querySelector('[aria-current]')).toBeNull();
    expect(screen.queryByRole('navigation', { name: 'Home' })).toBeNull();
    expect(document.querySelector('.jobs-topbar-crumb')).toBeNull();
  });

  it('keeps settings, the dock and density in one ⚙ menu', () => {
    renderTopBar('/jobs/pipeline/inbox');
    // The header carries no Jump button or role switcher of its own.
    expect(screen.queryByRole('button', { name: 'Jump to a page or action' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Role search/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Open Jobs navigation' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Workspace menu' }));
    const menu = screen.getByRole('dialog', { name: 'Workspace menu' });
    expect(
      within(menu)
        .getByRole('link', { name: /Jobs settings/ })
        .getAttribute('href'),
    ).toBe('/jobs/settings');
    expect(within(menu).queryByRole('button', { name: /Jump to a page or action/ })).toBeNull();
    expect(within(menu).queryByRole('button', { name: /Keyboard shortcuts/ })).toBeNull();
    expect(within(menu).queryByRole('button', { name: /Send feedback/ })).toBeNull();
    expect(screen.queryByRole('complementary')).toBeNull();
  });

  it('marks members-only pages locked for a guest', () => {
    renderTopBar('/jobs/pipeline');
    fireEvent.click(screen.getByRole('button', { name: /^Pipeline/ }));
    const pages = screen.getByRole('dialog', { name: 'Pipeline' });
    const members = within(pages)
      .getAllByRole('link')
      .filter((link) => link.getAttribute('data-requires-auth') === 'true');
    expect(members.map((link) => link.getAttribute('aria-label'))).toEqual([
      'Follow-ups',
      'Inbox',
      'Interviews',
      'Scheduler',
      'Mock interviews',
    ]);
    for (const link of members) {
      expect(link.className).toContain('is-locked');
      expect(link.getAttribute('title')).toContain('Sign-in required');
      expect(link.querySelector('.jobs-nav-lock')).not.toBeNull();
    }
    const applications = within(pages).getByRole('link', { name: /^Applications/ });
    expect(applications.getAttribute('data-requires-auth')).toBeNull();

    const hiring = screen.getByRole('link', { name: /^Hiring/ });
    expect(hiring.getAttribute('data-requires-auth')).toBe('true');
    expect(hiring.getAttribute('title')).toContain('Sign-in required');

    fireEvent.click(screen.getByRole('button', { name: 'Workspace menu' }));
    const menu = screen.getByRole('dialog', { name: 'Workspace menu' });
    expect(
      within(menu).getByText('Board defaults, display preferences & device data'),
    ).toBeTruthy();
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
    expect(screen.getByText('(1)').parentElement?.textContent).toBe('Pinned (1)');
    const pinned = within(screen.getByRole('tabpanel'));
    expect(pinned.getAllByText('Companies & Jobs')).toHaveLength(1);
  });

  it('opens the current drawer group and reveals the others on demand', () => {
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
    const drawer = within(screen.getByRole('dialog', { name: 'Jobs navigation' }));
    expect(drawer.queryByRole('link', { name: /settings/i })).toBeNull();
    for (const name of [/jump to a page/i, /keyboard shortcuts/i, /role search/i]) {
      expect(drawer.queryByRole('button', { name })).toBeNull();
    }
    expect(within(pages).getByRole('button', { name: 'Find jobs', expanded: true })).toBeTruthy();
    for (const name of [/^Pipeline/, 'Apply']) {
      const trigger = within(pages).getByRole('button', { name, expanded: false });
      fireEvent.click(trigger);
      expect(trigger.getAttribute('aria-expanded')).toBe('true');
    }
    expect(
      within(pages)
        .getAllByRole('link')
        .map((link) => link.getAttribute('href')),
    ).toEqual([
      '/jobs',
      '/jobs/pipeline',
      '/jobs/pipeline/follow-ups',
      '/jobs/pipeline/inbox',
      '/jobs/pipeline/interviews',
      '/jobs/pipeline/network',
      '/jobs/work-search',
      '/jobs/pipeline/scheduler',
      '/jobs/pipeline/interviews/mock',
      '/jobs/search',
      '/jobs/market',
      '/jobs/market/salaries',
      '/jobs/resumes',
      '/jobs/apply/ai',
      // The Writing Kit's pages, grouped with Résumés and AI Apply.
      '/jobs/apply/profile',
      '/jobs/apply/cover-letters',
      '/jobs/apply/templates',
      '/jobs/apply/kits',
      '/jobs/employer',
      // Pins
      '/jobs/search',
    ]);
    expect(
      within(pages)
        .getAllByRole('list')
        .map((list) => list.getAttribute('aria-label'))
        .filter(Boolean),
    ).toEqual(['Pipeline', 'Find jobs', 'Apply', 'Pinned']);
    const applications = within(pages).getByRole('link', { name: /^Applications/ });
    expect(within(applications).getByRole('img', { name: '4 active applications' })).toBeTruthy();
    const [findJobs] = within(pages).getAllByRole('link', { name: /^Companies & Jobs/ });
    expect(findJobs!.getAttribute('aria-current')).toBe('page');

    fireEvent.click(within(pages).getByRole('link', { name: 'Work search' }));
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
    const links = [...nav.querySelectorAll<HTMLElement>('a[href], button')];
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
        <button tabIndex={0} type="button" onClick={() => void navigate('/jobs/pipeline/inbox')}>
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

  it('says in the dock that the Companion’s key stopped working', () => {
    companion.state.needsReconnect = true;
    try {
      render(
        <MemoryRouter initialEntries={['/jobs/apply/ai']}>
          <JobsStudioProvider>
            <JobsRightRail />
          </JobsStudioProvider>
        </MemoryRouter>,
      );
      fireEvent.click(screen.getByRole('tab', { name: /Pulse/i }));
      expect(screen.getByText('Needs reconnecting')).toBeTruthy();
      expect(screen.getByRole('link', { name: 'Reconnect' })).toBeTruthy();
      expect(screen.queryByText(/^Connected\. Save jobs/)).toBeNull();
    } finally {
      companion.state.needsReconnect = false;
    }
  });
});
