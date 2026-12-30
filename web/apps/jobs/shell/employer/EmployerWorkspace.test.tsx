/** @vitest-environment happy-dom */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const apiMocks = vi.hoisted(() => ({
  listOrganizations: vi.fn(),
  createOrganization: vi.fn(),
  getAnalytics: vi.fn(),
  listJobs: vi.fn(),
  createJob: vi.fn(),
  listApplicants: vi.fn(),
  listMembers: vi.fn(),
  getPreferences: vi.fn(),
  putPreferences: vi.fn(),
  listMessageThreads: vi.fn(),
  getMessageThread: vi.fn(),
  claimOrganization: vi.fn(),
  listInvitations: vi.fn(),
  acceptInvitation: vi.fn(),
  declineInvitation: vi.fn(),
  notificationHandler: null as
    | null
    | ((event?: {
        id?: number;
        scope?: string;
        organizationId?: string;
        kind?: string;
        title?: string;
        body?: string;
        createdAt?: string;
        polling?: boolean;
      }) => void),
}));

vi.mock('@jobs/platform/api/employerApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@jobs/platform/api/employerApi')>();
  return {
    ...actual,
    listEmployerOrganizations: apiMocks.listOrganizations,
    createEmployerOrganization: apiMocks.createOrganization,
    getEmployerAnalytics: apiMocks.getAnalytics,
    listEmployerJobs: apiMocks.listJobs,
    createEmployerJob: apiMocks.createJob,
    listEmployerApplicants: apiMocks.listApplicants,
    listEmployerMembers: apiMocks.listMembers,
    getEmployerNotificationPreferences: apiMocks.getPreferences,
    putEmployerNotificationPreferences: apiMocks.putPreferences,
    listEmployerMessageThreads: apiMocks.listMessageThreads,
    getEmployerMessageThread: apiMocks.getMessageThread,
    claimEmployerOrganization: apiMocks.claimOrganization,
    listEmployerInvitations: apiMocks.listInvitations,
    acceptEmployerInvitation: apiMocks.acceptInvitation,
    declineEmployerInvitation: apiMocks.declineInvitation,
  };
});

vi.mock('@jobs/hooks/useJobsPrivateSurface', () => ({
  useJobsPrivateSurface: () => ({ hidden: false }),
}));

vi.mock('@jobs/platform/api/employerErpLinkApi', () => ({
  getEmployerErpLink: vi.fn(async () => ({
    ok: true,
    data: { available: false, link: null, canManage: false, emailVerified: false, companies: [] },
  })),
  putEmployerErpLink: vi.fn(),
  deleteEmployerErpLink: vi.fn(),
  syncEmployerErpLink: vi.fn(),
}));

vi.mock('@jobs/platform/api/notificationApi', () => ({
  subscribeNotificationEvents: vi.fn(
    ({
      onEvent,
    }: {
      onEvent: (event?: {
        id?: number;
        scope?: string;
        organizationId?: string;
        kind?: string;
        title?: string;
        body?: string;
        createdAt?: string;
        polling?: boolean;
      }) => void;
    }) => {
      apiMocks.notificationHandler = onEvent;
      return vi.fn();
    },
  ),
}));

import { AppConfirmDialogHost } from '@/shell/chrome/AppConfirmDialogHost';
import { EmployerApiError } from '@jobs/platform/api/employerApi';
import { subscribeNotificationEvents } from '@jobs/platform/api/notificationApi';
import { EmployerWorkspace } from './EmployerWorkspace';

const organization = {
  id: 'org-1',
  name: 'Acme',
  domain: 'acme.test',
  verificationStatus: 'verified' as const,
  currentUserRole: 'owner' as const,
};

describe('EmployerWorkspace', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sessionStorage.clear();
    Object.defineProperty(window, 'confirm', {
      configurable: true,
      value: vi.fn(() => true),
    });
    apiMocks.listOrganizations.mockResolvedValue([organization]);
    apiMocks.listInvitations.mockResolvedValue([]);
    apiMocks.getAnalytics.mockResolvedValue({
      activeJobs: 2,
      totalApplicants: 14,
      interviews: 3,
      offers: 1,
      hires: 0,
      stageCounts: { new: 5, screening: 4, interview: 3, offer: 1 },
    });
    apiMocks.listJobs.mockResolvedValue([]);
    apiMocks.listApplicants.mockResolvedValue({ items: [], total: 0, limit: 5, offset: 0 });
    apiMocks.listMembers.mockResolvedValue([]);
    apiMocks.getPreferences.mockResolvedValue([]);
    apiMocks.putPreferences.mockImplementation(
      async (_organizationId: string, preferences: unknown[]) => preferences,
    );
    apiMocks.listMessageThreads.mockResolvedValue({
      items: [],
      total: 0,
      limit: 50,
      offset: 0,
    });
    apiMocks.getMessageThread.mockResolvedValue({
      id: 'thread-1',
      subject: 'Application: Staff Engineer',
      applicantName: 'Ada Candidate',
      participantEmail: 'ada@example.test',
      unreadCount: 0,
      lastMessageAt: '2026-07-28T00:00:00Z',
      messages: [],
    });
    apiMocks.notificationHandler = null;
  });

  it('loads the selected organization and reports route changes to the host router', async () => {
    const onRouteChange = vi.fn();
    render(<EmployerWorkspace route="dashboard" onRouteChange={onRouteChange} />);

    expect(await screen.findByText('Hiring overview')).toBeTruthy();
    expect(await screen.findByText('14')).toBeTruthy();
    fireEvent.click(screen.getAllByRole('button', { name: 'Roles' })[0]!);
    expect(onRouteChange).toHaveBeenCalledWith('jobs');
  });

  it('offers a working candidate-workspace escape when employer memberships cannot load', async () => {
    apiMocks.listOrganizations.mockRejectedValue(new Error('Employer service unavailable'));
    const onWorkspaceChange = vi.fn();

    render(<EmployerWorkspace onWorkspaceChange={onWorkspaceChange} />);

    expect(await screen.findByText('Hiring is unavailable')).toBeTruthy();
    fireEvent.click(screen.getAllByRole('button', { name: 'Back to job search' })[0]!);
    expect(onWorkspaceChange).toHaveBeenCalledWith('candidate');
  });

  it('neither saves nor keeps a draft role while and after its edits are discarded', async () => {
    render(
      <>
        <EmployerWorkspace />
        <AppConfirmDialogHost />
      </>,
    );
    const leave = () => fireEvent.click(screen.getByRole('button', { name: 'Overview' }));
    const seconds = (count: number) =>
      act(async () => void (await vi.advanceTimersByTimeAsync(count * 1_000)));
    fireEvent.click(await screen.findByRole('button', { name: 'Roles' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Post your first role' }));
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      fireEvent.change(screen.getByLabelText(/Job title/), { target: { value: 'Staff Engineer' } });
      leave();
      const answer = (name: string) =>
        fireEvent.click(
          within(screen.getByRole('alertdialog', { name: 'Discard changes?' })).getByRole(
            'button',
            { name },
          ),
        );
      await screen.findByRole('alertdialog', { name: 'Discard changes?' });
      await seconds(3);
      expect(apiMocks.createJob).not.toHaveBeenCalled();

      answer('Discard changes');
      await screen.findByText('Hiring overview');
      await seconds(3);
      expect(apiMocks.createJob).not.toHaveBeenCalled();
      expect(sessionStorage.length).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('moves the company picker to its own row by the bar’s width, so every tab stays in reach', async () => {
    render(<EmployerWorkspace />);
    const nav = await screen.findByRole('navigation', { name: 'Hiring' });
    const [inline, row] = screen
      .getAllByLabelText('Organization')
      .map((select) => select.closest('div')!);
    expect(nav.closest('.lg\\:\\@container\\/hiring')?.contains(row!)).toBe(true);
    expect(inline!.className).toMatch(/hidden .*@min-\[66rem\]\/hiring:flex/);
    expect(row!.className).toContain('@min-[66rem]/hiring:hidden');
    expect(row!.className).not.toContain('lg:hidden');
  });

  it('fades the cut edge of the tabs at any width where they do not fit', async () => {
    const scrollWidth = vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(454);
    const clientWidth = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(361);
    try {
      render(<EmployerWorkspace />);
      const nav = await screen.findByRole('navigation', { name: 'Hiring' });
      await waitFor(() => expect(nav.dataset.scrollEdges).toBe('end'));
      expect([...nav.querySelectorAll('.border-accent')].map((tab) => tab.textContent)).toEqual([
        'Overview',
      ]);
    } finally {
      scrollWidth.mockRestore();
      clientWidth.mockRestore();
    }
  });

  it('focuses a changed section without scrolling it beneath the mobile header', async () => {
    const focus = vi.spyOn(HTMLElement.prototype, 'focus');
    // The scroll container is the <main> element (overflow-y-auto), not the
    // window — assert its scrollTo is reset on section change.
    const originalScrollTo = HTMLElement.prototype.scrollTo;
    const scrollTo = vi.fn();
    HTMLElement.prototype.scrollTo = scrollTo as unknown as typeof HTMLElement.prototype.scrollTo;
    const { rerender } = render(<EmployerWorkspace route="dashboard" />);

    expect(await screen.findByText('Hiring overview')).toBeTruthy();
    focus.mockClear();
    scrollTo.mockClear();
    rerender(<EmployerWorkspace route="settings" />);

    await waitFor(() => expect(focus).toHaveBeenCalledWith({ preventScroll: true }));
    expect(scrollTo).toHaveBeenCalledWith({ top: 0, left: 0, behavior: 'auto' });
    focus.mockRestore();
    HTMLElement.prototype.scrollTo = originalScrollTo;
  });

  it('opens the employer quick switcher from the keyboard and routes an action', async () => {
    const onRouteChange = vi.fn();
    render(<EmployerWorkspace route="dashboard" onRouteChange={onRouteChange} />);

    expect(await screen.findByText('Hiring overview')).toBeTruthy();
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });

    expect(screen.getByRole('dialog', { name: 'Employer quick switcher' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Manage roles/ }));
    expect(onRouteChange).toHaveBeenCalledWith('jobs');
  });

  it('posts a role straight from the quick switcher', async () => {
    const onRouteChange = vi.fn();
    render(<EmployerWorkspace route="dashboard" onRouteChange={onRouteChange} />);

    expect(await screen.findByText('Hiring overview')).toBeTruthy();
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    const switcher = screen.getByRole('dialog', { name: 'Employer quick switcher' });
    fireEvent.click(within(switcher).getByRole('button', { name: /Post a role/ }));
    expect(onRouteChange).toHaveBeenCalledWith('jobs');
  });

  it('runs a single quick-switcher result only when Enter comes from its search field', async () => {
    const onRouteChange = vi.fn();
    render(<EmployerWorkspace route="dashboard" onRouteChange={onRouteChange} />);

    expect(await screen.findByText('Hiring overview')).toBeTruthy();
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    const search = screen.getByRole('textbox', { name: 'Employer quick switcher' });
    fireEvent.change(search, { target: { value: 'manage roles' } });

    fireEvent.keyDown(screen.getByRole('button', { name: 'Close quick switcher' }), {
      key: 'Enter',
    });
    expect(onRouteChange).not.toHaveBeenCalled();

    fireEvent.keyDown(search, { key: 'Enter' });
    expect(onRouteChange).toHaveBeenCalledTimes(1);
    expect(onRouteChange).toHaveBeenCalledWith('jobs');
  });

  it('moves through quick-switcher results with the arrow keys and runs the active one', async () => {
    const onRouteChange = vi.fn();
    render(<EmployerWorkspace route="dashboard" onRouteChange={onRouteChange} />);

    expect(await screen.findByText('Hiring overview')).toBeTruthy();
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    const search = screen.getByRole('textbox', { name: 'Employer quick switcher' });
    fireEvent.keyDown(search, { key: 'ArrowDown' });
    fireEvent.keyDown(search, { key: 'ArrowDown' });
    fireEvent.keyDown(search, { key: 'ArrowUp' });
    const active = search.getAttribute('aria-activedescendant');
    expect(document.getElementById(active ?? '')?.textContent).toMatch(/Manage roles/);
    fireEvent.keyDown(search, { key: 'Enter' });
    expect(onRouteChange).toHaveBeenCalledWith('jobs');
  });

  it('turns live events into actionable employer activity', async () => {
    const onRouteChange = vi.fn();
    render(<EmployerWorkspace route="dashboard" onRouteChange={onRouteChange} />);

    expect(await screen.findByText('Hiring overview')).toBeTruthy();
    await waitFor(() => expect(apiMocks.notificationHandler).toBeTypeOf('function'));
    act(() =>
      apiMocks.notificationHandler?.({
        id: 42,
        kind: 'new_application',
        title: 'New application',
        body: 'Ada applied to Staff Engineer.',
        createdAt: new Date().toISOString(),
      }),
    );

    const activity = (
      await screen.findAllByRole('button', {
        name: 'Activity, 1 unread',
      })
    )[0]!;
    fireEvent.click(activity);
    fireEvent.click(screen.getByRole('button', { name: /New application/ }));
    expect(onRouteChange).toHaveBeenCalledWith('candidates');
  });

  it('keeps activity unread until it is opened or marked read', async () => {
    render(<EmployerWorkspace route="dashboard" />);
    expect(await screen.findByText('Hiring overview')).toBeTruthy();
    await waitFor(() => expect(apiMocks.notificationHandler).toBeTypeOf('function'));
    act(() => {
      for (const [id, title] of [
        [51, 'First update'],
        [52, 'Second update'],
      ] as const) {
        apiMocks.notificationHandler?.({
          id,
          scope: 'employer',
          kind: 'new_application',
          title,
          createdAt: new Date().toISOString(),
        });
      }
    });

    fireEvent.click((await screen.findAllByRole('button', { name: 'Activity, 2 unread' }))[0]!);
    const panel = screen.getByRole('dialog', { name: 'Activity' });
    expect(document.activeElement).toBe(panel);
    expect(within(panel).getByRole('button', { name: /Unread: Second update/ })).toBeTruthy();
    fireEvent.click(within(panel).getByRole('button', { name: 'Mark all activity read' }));
    expect(within(panel).queryByRole('button', { name: /Unread:/ })).toBeNull();
    expect(screen.getAllByRole('button', { name: 'Activity' }).length).toBeGreaterThan(0);
  });

  it('filters recent hiring updates by text and read state without marking them read', async () => {
    render(<EmployerWorkspace route="dashboard" />);
    await waitFor(() => expect(apiMocks.notificationHandler).toBeTypeOf('function'));
    act(() => {
      apiMocks.notificationHandler?.({
        id: 61,
        title: 'Designer applied',
        kind: 'new_application',
        createdAt: '2000-01-01T00:00:00Z',
      });
      apiMocks.notificationHandler?.({
        id: 62,
        title: 'Interview reply',
        body: 'Friday works',
        kind: 'message',
      });
    });
    const trigger = (await screen.findAllByRole('button', { name: 'Activity, 1 unread' }))[0]!;
    fireEvent.click(trigger);
    const panel = within(screen.getByRole('dialog', { name: 'Activity' }));
    const search = panel.getByRole('searchbox', { name: 'Search hiring activity' });
    fireEvent.change(search, { target: { value: 'CANDIDATES' } });
    expect(panel.getByRole('button', { name: /Designer applied/ })).toBeTruthy();
    expect(panel.queryByRole('button', { name: /Interview reply/ })).toBeNull();
    fireEvent.click(panel.getByRole('radio', { name: /Unread/ }));
    expect(panel.getByRole('status').textContent).toBe('No matching updates.');
    fireEvent.click(panel.getByRole('button', { name: 'Show all activity' }));
    expect(document.activeElement).toBe(search);
    fireEvent.change(search, { target: { value: 'Friday' } });
    expect(panel.getByRole('button', { name: /Unread: Interview reply/ })).toBeTruthy();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(document.activeElement).toBe(trigger);
    fireEvent.click(trigger);
    expect(screen.getByRole('button', { name: /Designer applied/ })).toBeTruthy();
  });

  it('finds a titleless hiring update by its displayed title', async () => {
    render(<EmployerWorkspace route="dashboard" />);
    await waitFor(() => expect(apiMocks.notificationHandler).toBeTypeOf('function'));
    act(() => apiMocks.notificationHandler?.({ id: 63, kind: 'application' }));
    fireEvent.click((await screen.findAllByRole('button', { name: 'Activity, 1 unread' }))[0]!);
    const panel = within(screen.getByRole('dialog', { name: 'Activity' }));
    fireEvent.change(panel.getByRole('searchbox', { name: 'Search hiring activity' }), {
      target: { value: 'Hiring updated' },
    });
    expect(panel.getByRole('button', { name: /Unread: Hiring updated/ })).toBeTruthy();
  });

  it('offers a visible way back to job search before an organization exists', async () => {
    apiMocks.listOrganizations.mockResolvedValue([]);
    const onWorkspaceChange = vi.fn();
    render(<EmployerWorkspace onWorkspaceChange={onWorkspaceChange} />);

    fireEvent.change(await screen.findByLabelText(/Company name/), { target: { value: 'Ac' } });
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onWorkspaceChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Back to job search' }));
    expect(onWorkspaceChange).toHaveBeenCalledWith('candidate');
  });

  it('deduplicates replayed activity before incrementing unread state', async () => {
    render(<EmployerWorkspace route="dashboard" />);
    expect(await screen.findByText('Hiring overview')).toBeTruthy();
    const event = {
      id: 77,
      scope: 'employer',
      kind: 'new_application',
      title: 'One application',
      body: 'Ada applied once.',
      createdAt: new Date().toISOString(),
    };

    act(() => {
      apiMocks.notificationHandler?.(event);
      apiMocks.notificationHandler?.(event);
    });

    const activity = (
      await screen.findAllByRole('button', {
        name: 'Activity, 1 unread',
      })
    )[0]!;
    fireEvent.click(activity);
    expect(screen.getAllByRole('button', { name: /One application/ })).toHaveLength(1);
  });

  it.each(['verified', 'manual_verified'] as const)(
    'shows read history and new unread activity for %s employers',
    async (verificationStatus) => {
      apiMocks.listOrganizations.mockResolvedValue([{ ...organization, verificationStatus }]);
      render(<EmployerWorkspace route="dashboard" />);

      expect(await screen.findByText('Hiring overview')).toBeTruthy();
      await waitFor(() => expect(apiMocks.notificationHandler).toBeTypeOf('function'));
      act(() =>
        apiMocks.notificationHandler?.({
          id: 41,
          scope: 'employer',
          kind: 'new_application',
          title: 'Earlier application',
          body: 'This arrived before the workspace subscription.',
          createdAt: '2026-07-27T00:00:00.000Z',
        }),
      );

      expect(screen.queryByRole('button', { name: /Activity, \d+ unread/ })).toBeNull();
      const activity = screen.getAllByRole('button', { name: 'Activity' })[0]!;
      fireEvent.click(activity);
      expect(screen.getByRole('button', { name: /Earlier application/ })).toBeTruthy();
      act(() =>
        apiMocks.notificationHandler?.({
          id: 42,
          scope: 'employer',
          organizationId: organization.id,
          title: 'New application',
          createdAt: new Date().toISOString(),
        }),
      );
      expect(screen.getByRole('button', { name: /Unread: New application/ })).toBeTruthy();
      expect(screen.getAllByRole('button', { name: 'Activity, 1 unread' }).length).toBeGreaterThan(
        0,
      );
    },
  );

  it.each(['unverified', 'pending', 'manual_pending', 'rejected'] as const)(
    'closes the stream and clears activity when switching to a %s employer',
    async (verificationStatus) => {
      const restricted = { ...organization, id: 'org-2', name: 'Beta', verificationStatus };
      apiMocks.listOrganizations.mockResolvedValue([organization, restricted]);
      render(<EmployerWorkspace route="dashboard" />);
      await waitFor(() => expect(subscribeNotificationEvents).toHaveBeenCalledTimes(1));
      const unsubscribe = vi.mocked(subscribeNotificationEvents).mock.results[0]!.value;
      act(() => apiMocks.notificationHandler?.({ id: 43, title: 'Acme application' }));
      fireEvent.click(screen.getAllByRole('button', { name: 'Activity, 1 unread' })[0]!);
      expect(screen.getByRole('button', { name: /Acme application/ })).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'Close activity' }));
      fireEvent.change(screen.getAllByLabelText('Organization')[0]!, {
        target: { value: restricted.id },
      });
      await waitFor(() => expect(unsubscribe).toHaveBeenCalledOnce());
      expect(subscribeNotificationEvents).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole('button', { name: /Activity, \d+ unread/ })).toBeNull();
      fireEvent.click(screen.getAllByRole('button', { name: 'Activity' })[0]!);
      expect(screen.getByText('No new activity')).toBeTruthy();
      expect(screen.queryByRole('button', { name: /Acme application/ })).toBeNull();
    },
  );

  it('joins a hiring team only once the invitee accepts its invitation', async () => {
    apiMocks.listOrganizations.mockResolvedValue([]);
    apiMocks.listInvitations.mockResolvedValue([
      {
        id: 'invite-1',
        organizationId: 'org-1',
        organizationName: 'Acme',
        role: 'recruiter',
        invitedBy: 'Grace',
        invitedAt: '2026-12-01T00:00:00Z',
      },
      {
        id: 'invite-2',
        organizationId: 'org-2',
        organizationName: 'Globex',
        role: 'admin',
        invitedAt: '2026-12-02T00:00:00Z',
      },
    ]);
    apiMocks.declineInvitation.mockResolvedValue(undefined);
    apiMocks.acceptInvitation.mockResolvedValue(organization);
    const onOrganizationChange = vi.fn();

    render(<EmployerWorkspace route="dashboard" onOrganizationChange={onOrganizationChange} />);

    const globex = (await screen.findByText('Globex')).closest('li')!;
    fireEvent.click(within(globex).getByRole('button', { name: 'Decline' }));
    await waitFor(() => expect(screen.queryByText('Globex')).toBeNull());
    expect(apiMocks.declineInvitation).toHaveBeenCalledWith('invite-2');
    expect(onOrganizationChange).not.toHaveBeenCalled();

    const acme = screen.getByText('Recruiter · invited by Grace', { exact: false }).closest('li')!;
    fireEvent.click(within(acme).getByRole('button', { name: 'Accept' }));
    expect(await screen.findByText('Hiring overview')).toBeTruthy();
    expect(apiMocks.acceptInvitation).toHaveBeenCalledWith('invite-1');
    expect(onOrganizationChange).toHaveBeenCalledWith('org-1');
  });

  it('creates the first organization and hands its identity back to the host', async () => {
    apiMocks.listOrganizations.mockResolvedValue([]);
    apiMocks.createOrganization.mockResolvedValue({
      ...organization,
      verificationStatus: 'unverified',
    });
    const onOrganizationChange = vi.fn();
    const onRouteChange = vi.fn();

    render(
      <EmployerWorkspace
        onOrganizationChange={onOrganizationChange}
        onRouteChange={onRouteChange}
      />,
    );

    fireEvent.change(await screen.findByLabelText(/Company name/), {
      target: { value: 'Acme' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create employer workspace' }));

    await waitFor(() =>
      expect(apiMocks.createOrganization).toHaveBeenCalledWith({
        name: 'Acme',
      }),
    );
    expect(onOrganizationChange).toHaveBeenCalledWith('org-1');
    expect(onRouteChange).toHaveBeenCalledWith('settings');
  });

  it('shows a capability-specific inbox state when employer messaging is not enabled', async () => {
    apiMocks.listMessageThreads.mockRejectedValue(
      new EmployerApiError('Employer mail is not enabled', 501),
    );

    render(<EmployerWorkspace route="inbox" />);

    expect(await screen.findByText('Messaging is not switched on yet')).toBeTruthy();
    expect(screen.queryByText('No conversations yet')).toBeNull();
  });

  it('keeps an open conversation selected while live events refresh the inbox', async () => {
    apiMocks.listMessageThreads.mockResolvedValue({
      items: [
        {
          id: 'thread-1',
          subject: 'Application: Staff Engineer',
          applicantName: 'Ada Candidate',
          participantEmail: 'ada@example.test',
          unreadCount: 1,
          lastMessageAt: '2026-07-28T00:00:00Z',
        },
      ],
      total: 1,
      limit: 50,
      offset: 0,
    });

    render(<EmployerWorkspace route="inbox" />);
    fireEvent.click(await screen.findByRole('button', { name: /Application: Staff Engineer/ }));
    expect(await screen.findByRole('textbox', { name: 'Reply to candidate' })).toBeTruthy();

    act(() => apiMocks.notificationHandler?.({ polling: true }));

    await waitFor(() => expect(apiMocks.listMessageThreads).toHaveBeenCalledTimes(2));
    expect(screen.getByRole('textbox', { name: 'Reply to candidate' })).toBeTruthy();
  });

  it('opens a deep-linked Inbox thread and reports success', async () => {
    const onInboxThreadOpened = vi.fn();

    render(
      <EmployerWorkspace
        route="inbox"
        initialInboxThreadId="thread-1"
        onInboxThreadOpened={onInboxThreadOpened}
      />,
    );

    await waitFor(() =>
      expect(apiMocks.getMessageThread).toHaveBeenCalledWith('org-1', 'thread-1'),
    );
    await waitFor(() => expect(onInboxThreadOpened).toHaveBeenCalledWith('thread-1'));
    expect(await screen.findByRole('textbox', { name: 'Reply to candidate' })).toBeTruthy();
  });

  it('retains a failed Inbox deep link without silently re-fetching it', async () => {
    apiMocks.getMessageThread.mockRejectedValue(new Error('Conversation unavailable'));
    const onInboxThreadOpened = vi.fn();

    render(
      <EmployerWorkspace
        route="inbox"
        initialInboxThreadId="thread-missing"
        onInboxThreadOpened={onInboxThreadOpened}
      />,
    );

    // A failed thread-open no longer silently re-fetches (the old double-request
    // swallowed the error); it fetches once and surfaces the failure.
    await waitFor(() => expect(apiMocks.getMessageThread).toHaveBeenCalledTimes(1));
    expect(apiMocks.getMessageThread.mock.calls).toEqual([['org-1', 'thread-missing']]);
    expect(onInboxThreadOpened).not.toHaveBeenCalled();
  });

  it('keeps organization and notifications available when the team fails to load', async () => {
    apiMocks.listMembers.mockRejectedValueOnce(new Error('Team directory unavailable'));

    render(<EmployerWorkspace route="settings" />);

    expect(await screen.findByRole('heading', { name: 'Organization' })).toBeTruthy();
    expect(await screen.findByText('Team directory unavailable')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Retry team' }));
    await waitFor(() => expect(apiMocks.listMembers).toHaveBeenCalledTimes(2));
    expect(screen.queryByText('Team directory unavailable')).toBeNull();
    expect(screen.getByRole('heading', { name: 'Notifications' })).toBeTruthy();
    expect(await screen.findByRole('button', { name: 'Save notifications' })).toBeTruthy();
  });

  it('keeps organization and team available when notifications fail to load', async () => {
    apiMocks.getPreferences.mockRejectedValueOnce(
      new Error('Notification preferences unavailable'),
    );

    render(<EmployerWorkspace route="settings" />);

    expect(await screen.findByRole('heading', { name: 'Organization' })).toBeTruthy();
    expect(await screen.findByText('Notification preferences unavailable')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Team' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Save notifications' })).toBeNull();
    expect(screen.queryByLabelText('New applications email cadence')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Retry notifications' }));
    await waitFor(() => expect(apiMocks.getPreferences).toHaveBeenCalledTimes(2));
    expect(screen.queryByText('Notification preferences unavailable')).toBeNull();
    const saveNotifications = await screen.findByRole('button', { name: 'Save notifications' });
    // Nothing to save until a preference changes.
    expect((saveNotifications as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(await screen.findByLabelText('New applications email cadence'), {
      target: { value: 'daily' },
    });
    expect((saveNotifications as HTMLButtonElement).disabled).toBe(false);
  });

  it('retains known preferences during a failed refresh and retries without exposing transport details', async () => {
    apiMocks.getPreferences
      .mockResolvedValueOnce([
        {
          workspace: 'employer',
          event: '*',
          channel: 'email',
          cadence: 'weekly',
          timezone: 'America/Chicago',
          enabled: true,
        },
      ])
      .mockRejectedValueOnce(new Error('Request failed (404)'));
    render(<EmployerWorkspace route="settings" />);
    const cadence = await screen.findByLabelText<HTMLSelectElement>(
      'New applications email cadence',
    );
    expect(cadence.value).toBe('weekly');
    act(() => apiMocks.notificationHandler?.({ polling: true }));
    expect(await screen.findByText('Couldn’t load your notification settings.')).toBeTruthy();
    expect(screen.getByText(/Showing the last loaded settings/)).toBeTruthy();
    expect(cadence.value).toBe('weekly');
    expect(cadence.disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Retry notifications' }));
    await waitFor(() => expect(apiMocks.getPreferences).toHaveBeenCalledTimes(3));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('materializes an event preference when editing a wildcard email cadence', async () => {
    apiMocks.getPreferences.mockResolvedValue([
      {
        workspace: 'employer',
        event: '*',
        channel: 'email',
        cadence: 'daily',
        timezone: 'America/Chicago',
        enabled: true,
      },
    ]);

    render(<EmployerWorkspace route="settings" />);

    const cadence = await screen.findByLabelText('New applications email cadence');
    await waitFor(() => expect((cadence as HTMLSelectElement).value).toBe('daily'));
    fireEvent.change(cadence, { target: { value: 'weekly' } });
    expect((cadence as HTMLSelectElement).value).toBe('weekly');

    act(() => apiMocks.notificationHandler?.({ polling: true }));
    await waitFor(() => expect(apiMocks.listMembers).toHaveBeenCalledTimes(2));
    expect(apiMocks.getPreferences).toHaveBeenCalledTimes(1);
    expect((cadence as HTMLSelectElement).value).toBe('weekly');

    fireEvent.click(screen.getByRole('button', { name: 'Save notifications' }));

    await waitFor(() => expect(apiMocks.putPreferences).toHaveBeenCalledTimes(1));
    expect(apiMocks.putPreferences.mock.calls[0]?.[1]).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          event: 'new_application',
          channel: 'email',
          cadence: 'weekly',
          enabled: true,
        }),
      ]),
    );
  });

  it('keeps a notification edit when a background request fails late', async () => {
    render(<EmployerWorkspace route="settings" />);
    const cadence = await screen.findByLabelText<HTMLSelectElement>(
      'New applications email cadence',
    );
    let fail!: (reason: Error) => void;
    const refresh = new Promise<never>((_, reject) => {
      fail = reject;
    });
    apiMocks.getPreferences.mockReturnValueOnce(refresh);
    act(() => apiMocks.notificationHandler?.({ polling: true }));
    await waitFor(() => expect(apiMocks.getPreferences).toHaveBeenCalledTimes(2));
    fireEvent.change(cadence, { target: { value: 'weekly' } });
    await act(async () => fail(new Error('Request failed (404)')));
    expect(cadence.value).toBe('weekly');
    expect(screen.queryByRole('button', { name: 'Retry notifications' })).toBeNull();
    expect(
      screen.getByRole('button', { name: 'Save notifications' }).hasAttribute('disabled'),
    ).toBe(false);
  });

  it('preserves unsaved organization edits across a live refresh', async () => {
    render(<EmployerWorkspace route="settings" />);

    const companyName = await screen.findByLabelText(/Company name/);
    fireEvent.change(companyName, { target: { value: 'Acme draft name' } });
    act(() => apiMocks.notificationHandler?.({ polling: true }));
    await waitFor(() => expect(apiMocks.listOrganizations).toHaveBeenCalledTimes(2));

    expect((companyName as HTMLInputElement).value).toBe('Acme draft name');
  });

  it('requires a changed domain to be claimed before checking verification', async () => {
    apiMocks.listOrganizations.mockResolvedValue([
      { ...organization, verificationStatus: 'pending' as const },
    ]);
    render(<EmployerWorkspace route="settings" />);

    const companyDomain = await screen.findByLabelText(/Company domain/);
    fireEvent.change(companyDomain, { target: { value: 'beta.test' } });

    expect(
      (screen.getByRole('button', { name: 'Check verification' }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(
      (screen.getByRole('button', { name: 'Claim domain' }) as HTMLButtonElement).disabled,
    ).toBe(false);
  });

  it('locks a verified domain and warns before a change takes live roles down', async () => {
    render(<EmployerWorkspace route="settings" />);

    expect(await screen.findByText('acme.test')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Claim domain' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Check verification' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Change domain' }));
    fireEvent.change(screen.getByLabelText(/Company domain/), { target: { value: 'beta.test' } });
    (window.confirm as ReturnType<typeof vi.fn>).mockReturnValueOnce(false);
    fireEvent.click(screen.getByRole('button', { name: 'Claim domain' }));
    expect(window.confirm).toHaveBeenCalledWith(
      expect.stringMatching(/published roles come off LinearBits/),
    );
    expect(apiMocks.claimOrganization).not.toHaveBeenCalled();
  });

  it('opens an organization joined since the list was read instead of falling back', async () => {
    const joined = { ...organization, id: 'org-2', name: 'Beta', domain: 'beta.test' };
    const onOrganizationChange = vi.fn();
    const view = render(
      <EmployerWorkspace
        route="dashboard"
        organizationId="org-1"
        onOrganizationChange={onOrganizationChange}
      />,
    );
    expect(await screen.findByText('Hiring overview')).toBeTruthy();

    apiMocks.listOrganizations.mockResolvedValue([organization, joined]);
    view.rerender(
      <EmployerWorkspace
        route="dashboard"
        organizationId="org-2"
        onOrganizationChange={onOrganizationChange}
      />,
    );
    const picker = screen.getAllByLabelText('Organization')[0] as HTMLSelectElement;
    await waitFor(() => expect(picker.value).toBe('org-2'));
    expect(apiMocks.listOrganizations).toHaveBeenCalledTimes(2);
    expect(onOrganizationChange).not.toHaveBeenCalled();
  });

  it('falls back to the first organization once a re-read does not have it either', async () => {
    const onOrganizationChange = vi.fn();
    const view = render(
      <EmployerWorkspace
        route="dashboard"
        organizationId="org-gone"
        onOrganizationChange={onOrganizationChange}
      />,
    );
    // The first read is fresh: no second read for the id it was asked for.
    await waitFor(() => expect(onOrganizationChange).toHaveBeenCalledWith('org-1'));
    expect(apiMocks.listOrganizations).toHaveBeenCalledTimes(1);

    onOrganizationChange.mockClear();
    view.rerender(
      <EmployerWorkspace
        route="dashboard"
        organizationId="org-left"
        onOrganizationChange={onOrganizationChange}
      />,
    );
    await waitFor(() => expect(onOrganizationChange).toHaveBeenCalledWith('org-1'));
    expect(apiMocks.listOrganizations).toHaveBeenCalledTimes(2);
  });

  it('isolates dirty notification drafts when switching organizations', async () => {
    const secondOrganization = {
      ...organization,
      id: 'org-2',
      name: 'Beta',
      domain: 'beta.test',
    };
    apiMocks.listOrganizations.mockResolvedValue([organization, secondOrganization]);
    apiMocks.getPreferences.mockImplementation(async (organizationId: string) => [
      {
        workspace: 'employer',
        event: 'new_application',
        channel: 'email',
        cadence: organizationId === 'org-1' ? 'daily' : 'immediate',
        timezone: 'America/Chicago',
        enabled: true,
      },
    ]);

    render(<EmployerWorkspace route="settings" />);
    const cadence = await screen.findByLabelText('New applications email cadence');
    await waitFor(() => expect((cadence as HTMLSelectElement).value).toBe('daily'));
    fireEvent.change(cadence, { target: { value: 'weekly' } });
    fireEvent.change(screen.getAllByLabelText('Organization')[0]!, {
      target: { value: 'org-2' },
    });

    await waitFor(() =>
      expect(screen.getByLabelText<HTMLSelectElement>('New applications email cadence').value).toBe(
        'immediate',
      ),
    );
    const secondCadence = screen.getByLabelText('New applications email cadence');
    // org-1's unsaved "weekly" must not have followed the switch.
    fireEvent.change(secondCadence, { target: { value: 'daily' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save notifications' }));
    await waitFor(() => expect(apiMocks.putPreferences).toHaveBeenCalledTimes(1));
    expect(apiMocks.putPreferences.mock.calls[0]?.[0]).toBe('org-2');
    expect(apiMocks.putPreferences.mock.calls[0]?.[1]).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          event: 'new_application',
          cadence: 'daily',
        }),
      ]),
    );
  });
});
