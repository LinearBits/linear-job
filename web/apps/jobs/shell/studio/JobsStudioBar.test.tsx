/**
 * @vitest-environment happy-dom
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { orderShortcutGroups } from '@jobs/shell/layout/JobsShortcutsSheet';
import { JobsHeaderTools } from './JobsHeaderTools';
import { JobsStudioBar } from './JobsStudioBar';
import { JobsStudioProvider } from './JobsStudioContext';

const bridge = vi.hoisted(() => ({
  state: {
    installed: true,
    version: '0.6.0',
    connected: true,
    apiBase: null,
    appBase: null,
    aiApplyEnabled: true,
    aiApplyBusy: false,
    aiApplyPermission: true,
    aiApplyQueued: 0,
    aiApplyNeedsUser: 0,
    aiApplyActiveStep: null,
    aiApplyPausedUntil: 0,
    aiApplyPauseReason: null,
    aiApplyError: null,
    activeRunTitle: null,
    applyInboxAddress: null,
  },
  refresh: vi.fn(),
  pairBrowser: vi.fn(),
  setAiApplyRunner: vi.fn(),
  runAiApplyNow: vi.fn(),
  openSidePanel: vi.fn(),
}));

vi.mock('@jobs/hooks/useSignedIn', () => ({ useSignedIn: () => false }));
vi.mock('@jobs/shell/pipeline', () => ({
  useActiveApplicationsCount: () => 5,
  useInboxUnread: () => 3,
}));
vi.mock('@jobs/shell/hub/shared/useCompanionBridge', () => ({
  useCompanionBridge: () => bridge,
}));

function renderBar(path = '/jobs/resumes') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <JobsStudioProvider>
        <div className="jobs-topbar-tools">
          <JobsHeaderTools signedIn={false} />
        </div>
        <JobsStudioBar />
        <input aria-label="Notes" />
      </JobsStudioProvider>
    </MemoryRouter>,
  );
}

function openMenu(name: string | RegExp = 'Workspace menu') {
  fireEvent.click(screen.getByRole('button', { name }));
  return screen.getByRole('dialog', { name });
}

describe('JobsStudioBar (palette + shortcuts host)', () => {
  beforeEach(() => {
    window.localStorage.clear();
    bridge.state.aiApplyNeedsUser = 0;
  });

  it('renders no footer: one ⚙ menu rides in the header and holds Jump', () => {
    const { container } = renderBar('/jobs/search');
    expect(container.querySelector('.jobs-footer')).toBeNull();
    expect(screen.queryByRole('navigation', { name: 'Breadcrumb' })).toBeNull();
    const tools = container.querySelector('.jobs-topbar-tools')! as HTMLElement;
    expect(within(tools).queryByRole('button', { name: 'Jump to a page or action' })).toBeNull();
    expect(within(tools).getByRole('button', { name: 'Workspace menu' })).toBeTruthy();
    // Guests get no bell.
    expect(screen.queryByRole('button', { name: /^Notifications/ })).toBeNull();

    // Folded away until the menu opens.
    expect(screen.queryByRole('group', { name: 'Job Companion & AI Apply' })).toBeNull();
    expect(screen.queryByTestId('workspace-menu-dot')).toBeNull();
    const menu = openMenu();
    expect(
      within(menu)
        .getByRole('link', { name: /Jobs settings/ })
        .getAttribute('href'),
    ).toBe('/jobs/settings');
    expect(within(menu).queryByRole('button', { name: /Jump to a page or action/ })).toBeNull();
    expect(within(menu).getByRole('group', { name: 'Job Companion & AI Apply' })).toBeTruthy();
    expect(within(menu).getByRole('button', { name: 'Run now' })).toBeTruthy();
    expect(within(menu).getByRole('button', { name: /right dock/ })).toBeTruthy();
    expect(within(menu).getByRole('button', { name: /Density: Compact/ })).toBeTruthy();
    expect(within(menu).queryByRole('button', { name: /Keyboard shortcuts/ })).toBeNull();
    expect(within(menu).queryByRole('button', { name: /Send feedback/ })).toBeNull();
    expect(within(menu).queryByRole('button', { name: /Pin this page/ })).toBeNull();
  });

  it('marks the menu when AI Apply needs the user', () => {
    bridge.state.aiApplyNeedsUser = 2;
    renderBar();
    expect(screen.getByTestId('workspace-menu-dot')).toBeTruthy();
    const menu = openMenu('Workspace menu · 2 need you');
    expect(within(menu).getByText('2 need you')).toBeTruthy();
  });

  it('opens the shortcuts sheet on ? with this page first; Escape closes it and returns focus', async () => {
    renderBar('/jobs/resumes');
    const jump = screen.getByRole('button', { name: 'Workspace menu' });
    jump.focus();
    fireEvent.keyDown(jump, { key: '?', shiftKey: true });

    const sheet = await screen.findByRole('dialog', { name: 'Keyboard shortcuts' });
    const headings = within(sheet).getAllByRole('heading', { level: 3 });
    expect(headings[0]!.textContent).toContain('Résumé studio');
    expect(headings[0]!.textContent).toContain('This page');
    expect(within(sheet).getByText('Export PDF')).toBeTruthy();
    expect(within(sheet).getByText('Next / previous run in the queue')).toBeTruthy();
    // Screen readers hear the keys, not just the visible caps.
    expect(within(sheet).getAllByText('⇧+→').length).toBeGreaterThan(0);
    await waitFor(() =>
      expect(document.activeElement).toBe(
        within(sheet).getByRole('button', { name: 'Close keyboard shortcuts' }),
      ),
    );

    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Keyboard shortcuts' })).toBeNull(),
    );
    await waitFor(() => expect(document.activeElement).toBe(jump));
  });

  it('leaves ? to a text field and to an open modal', () => {
    renderBar();
    const notes = screen.getByRole('textbox', { name: 'Notes' });
    notes.focus();
    fireEvent.keyDown(notes, { key: '?', shiftKey: true });
    expect(screen.queryByRole('dialog', { name: 'Keyboard shortcuts' })).toBeNull();

    notes.blur();
    const modal = document.createElement('div');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    document.body.appendChild(modal);
    fireEvent.keyDown(window, { key: '?', shiftKey: true });
    expect(screen.queryByRole('dialog', { name: 'Keyboard shortcuts' })).toBeNull();
    modal.remove();

    fireEvent.keyDown(window, { key: '?', shiftKey: true });
    expect(screen.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeTruthy();
  });

  it('opens the shortcuts sheet via lb:jobs:open-shortcuts, and the quick jump on Option+J', async () => {
    renderBar();
    window.dispatchEvent(new CustomEvent('lb:jobs:open-shortcuts', { cancelable: true }));
    expect(await screen.findByRole('dialog', { name: 'Keyboard shortcuts' })).toBeTruthy();
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Keyboard shortcuts' })).toBeNull(),
    );

    // A Mac's Option+J types "∆": the physical key still opens the palette.
    fireEvent.keyDown(window, { key: '∆', code: 'KeyJ', altKey: true });
    expect(await screen.findByRole('dialog', { name: 'Jobs quick switcher' })).toBeTruthy();
  });
});

describe('orderShortcutGroups', () => {
  it('puts the current page’s groups first and keeps the rest in order', () => {
    expect(orderShortcutGroups('/jobs/apply/ai').map(({ group }) => group.id)).toEqual([
      'ai-apply',
      'global',
      'job',
      'pipeline',
      'resume',
      'employer',
    ]);
    const home = orderShortcutGroups('/jobs');
    expect(home[0]!.group.id).toBe('global');
    expect(home.every(({ current }) => !current)).toBe(true);
    expect(orderShortcutGroups('/jobs/search').filter(({ current }) => current)).toHaveLength(1);
  });
});
