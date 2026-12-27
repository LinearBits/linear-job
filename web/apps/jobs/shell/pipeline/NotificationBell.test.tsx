/**
 * @vitest-environment happy-dom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { JobsNotification } from '@jobs/lib/types/jobTypes';

const api = vi.hoisted(() => ({
  listInbox: vi.fn(),
  markAllInboxRead: vi.fn(),
  markInboxRead: vi.fn(),
  getCandidateInboxUnread: vi.fn(),
}));
const badges = vi.hoisted(() => ({ unread: 3, publishInboxUnread: vi.fn() }));

vi.mock('@jobs/shell/hub/auto-apply/autoApplyApi', () => api);
vi.mock('@jobs/shell/pipeline', () => ({ useInboxUnread: () => badges.unread }));
vi.mock('./pipelineBadges', () => ({ publishInboxUnread: badges.publishInboxUnread }));

const stream = vi.hoisted(() => ({ subscribe: vi.fn(), applications: vi.fn() }));
vi.mock('./applications/applicationEvents', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./applications/applicationEvents')>()),
  subscribeApplicationEvents: stream.applications,
}));
vi.mock('@jobs/platform/api/notificationApi', () => ({
  subscribeNotificationEvents: stream.subscribe,
}));

import { groupNotifications, NotificationBell } from './NotificationBell';

function n(
  id: number,
  kind: string,
  title: string,
  minutesAgo: number,
  read = false,
): JobsNotification {
  return {
    id,
    kind,
    title,
    body: `mail-thread:abc\nFrom hr@acme.test — open Mail to read the full thread.`,
    readAt: read ? '2026-11-15T00:00:00Z' : null,
    createdAt: new Date(Date.now() - minutesAgo * 60000).toISOString(),
  };
}

describe('groupNotifications', () => {
  it('keeps each AI Apply alert visible alongside grouped updates', () => {
    const groups = groupNotifications([
      n(1, 'ai_apply', 'AI Apply: 2 new applications', 120),
      n(2, 'autopilot', '3 new matches ready to review', 30),
      n(3, 'ai_apply', 'AI Apply: 1 new application', 10, true),
      n(4, 'billing', 'Your plan renews soon', 600),
    ]);
    expect(groups.map((g) => g.kind)).toEqual(['ai_apply', 'ai_apply', 'autopilot', 'billing']);
    expect(groups[0]).toMatchObject({ count: 1, unread: 1, latest: { id: 1 } });
    expect(groups[1]!.latest.id).toBe(3);
    expect(groups[3]).toMatchObject({ title: 'Your plan renews soon', to: '/jobs/pipeline/inbox' });
  });
});

describe('NotificationBell', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.listInbox.mockResolvedValue({
      notifications: [
        n(1, 'interview_request', 'Interview invite: Acme', 5),
        n(2, 'email_reply', 'Reply: Hello', 60, true),
      ],
      unread: 1,
      unreadUpdates: 1,
      hasMore: false,
    });
    api.markAllInboxRead.mockResolvedValue(undefined);
    api.markInboxRead.mockResolvedValue(undefined);
    stream.subscribe.mockReturnValue(() => {});
    stream.applications.mockReturnValue(() => {});
    api.getCandidateInboxUnread.mockResolvedValue(0);
  });
  afterEach(() => cleanup());

  function renderBell() {
    return render(
      <MemoryRouter>
        <NotificationBell />
      </MemoryRouter>,
    );
  }

  it('shows the unread count and loads nothing until opened', () => {
    renderBell();
    expect(screen.getByRole('button', { name: 'Jobs notifications, 3 unread' })).toBeTruthy();
    expect(api.listInbox).not.toHaveBeenCalled();
  });

  it('opens grouped notifications and marks them all read', async () => {
    renderBell();
    fireEvent.click(screen.getByRole('button', { name: 'Jobs notifications, 3 unread' }));
    expect(await screen.findByText('Interview request')).toBeTruthy();
    expect(screen.getByText('Interview invite: Acme')).toBeTruthy();
    expect(
      screen.getAllByText('From hr@acme.test — open Mail to read the full thread.').length,
    ).toBe(2);
    expect(api.listInbox).toHaveBeenCalledWith({ source: 'updates', limit: 40 });
    expect(screen.getByRole('link', { name: 'View all in Inbox · 2 more unread' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Mark all read' }));
    await waitFor(() => expect(api.markAllInboxRead).toHaveBeenCalled());
    await waitFor(() => expect(badges.publishInboxUnread).toHaveBeenCalledWith(0));
    expect(
      (screen.getByRole('button', { name: 'Mark all read' }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it('closes on Escape and returns focus to the Jobs bell', async () => {
    renderBell();
    fireEvent.click(screen.getByRole('button', { name: 'Jobs notifications, 3 unread' }));
    await screen.findByRole('dialog', { name: 'Jobs notifications' });
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Jobs notifications' })).toBeNull();
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Jobs notifications, 3 unread' }),
    );
  });

  it('keeps focus in the panel after marking all read, even when the recount fails', async () => {
    api.getCandidateInboxUnread.mockRejectedValue(new Error('offline'));
    renderBell();
    fireEvent.click(screen.getByRole('button', { name: 'Jobs notifications, 3 unread' }));
    expect(await screen.findByText('Unread:')).toBeTruthy();
    const mark = screen.getByRole('button', { name: 'Mark all read' });
    mark.focus();
    fireEvent.click(mark);
    // 3 unread on the badge, 1 of them a notification: the 2 left are mail.
    await waitFor(() => expect(badges.publishInboxUnread).toHaveBeenCalledWith(2));
    expect(document.activeElement?.textContent).toBe('Jobs notifications');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText('All notifications marked read.')).toBeTruthy();
  });

  it('shows a live failure above a newer success and marks only the opened run read', async () => {
    renderBell();
    fireEvent.click(screen.getByRole('button', { name: 'Jobs notifications, 3 unread' }));
    await screen.findByText('Interview request');
    api.listInbox.mockResolvedValueOnce({
      notifications: [
        { ...n(4, 'ai_apply', 'Applied: Designer', 1), body: 'Sent.' },
        {
          ...n(3, 'ai_apply', 'AI Apply could not apply: Engineer', 2),
          body: 'ai-apply-run:run-3\nThe page timed out.',
        },
      ],
    });
    stream.subscribe.mock.calls[0]![0].onEvent({ kind: 'ai_apply', id: 3 });
    const failure = await screen.findByRole('link', { name: /could not apply: Engineer/ });
    expect(failure.getAttribute('href')).toBe('/jobs/apply/ai?run=run-3&view=activity');
    expect(failure.textContent).toContain('The page timed out.');
    expect(failure.textContent).not.toContain('ai-apply-run:');
    expect(screen.getAllByRole('listitem')[0]!.contains(failure)).toBe(true);
    fireEvent.click(failure);
    await waitFor(() => expect(api.markInboxRead).toHaveBeenCalledWith(3));
    expect(api.markAllInboxRead).not.toHaveBeenCalled();
  });

  it('replaces a handoff with the applied link for the same run while open', async () => {
    const handoff = {
      ...n(5, 'ai_apply', 'AI Apply needs you: Engineer', 2),
      body: 'ai-apply-run:run-5\nFinish this application.',
    };
    api.listInbox.mockResolvedValueOnce({ notifications: [handoff] });
    renderBell();
    fireEvent.click(screen.getByRole('button', { name: 'Jobs notifications, 3 unread' }));
    const needsYou = await screen.findByRole('link', { name: /needs you: Engineer/ });
    expect(needsYou.getAttribute('href')).toBe('/jobs/apply/ai?run=run-5');
    api.listInbox.mockResolvedValueOnce({
      notifications: [
        {
          ...n(6, 'ai_apply', 'Applied: Engineer', 1),
          body: 'ai-apply-run:run-5\nYou marked this application as applied.',
        },
      ],
    });
    stream.subscribe.mock.calls[0]![0].onEvent({ kind: 'ai_apply', id: 6 });
    const applied = await screen.findByRole('link', { name: /Applied: Engineer/ });
    expect(screen.queryByRole('link', { name: /needs you: Engineer/ })).toBeNull();
    expect(applied.getAttribute('href')).toBe('/jobs/apply/ai?run=run-5&view=activity');
    expect(applied.textContent).not.toContain('ai-apply-run:');
    fireEvent.click(applied);
    await waitFor(() => expect(api.markInboxRead).toHaveBeenCalledWith(6));
  });

  it('removes deleted run alerts from an open bell and preserves a read Applied link', async () => {
    const keep = {
      ...n(8, 'ai_apply', 'Applied: Engineer', 2, true),
      body: 'ai-apply-run:kept\nApplied.',
    };
    const failed = {
      ...n(9, 'ai_apply', 'AI Apply could not apply: Analyst', 1),
      body: 'ai-apply-run:gone\nRetry.',
    };
    api.listInbox.mockResolvedValueOnce({ notifications: [failed, keep] });
    renderBell();
    fireEvent.click(screen.getByRole('button', { name: 'Jobs notifications, 3 unread' }));
    await screen.findByRole('link', { name: /could not apply: Analyst/ });
    api.listInbox.mockResolvedValueOnce({ notifications: [keep] });
    stream.applications.mock.calls[0]![0]({
      kind: 'change',
      change: { source: 'web', status: '' },
    });
    await waitFor(() =>
      expect(screen.queryByRole('link', { name: /could not apply: Analyst/ })).toBeNull(),
    );
    const link = screen.getByRole('link', { name: /Applied: Engineer/ });
    expect(link.getAttribute('href')).toBe('/jobs/apply/ai?run=kept&view=activity');
    expect(link.textContent).not.toContain('Unread');
    fireEvent.click(link);
    expect(api.markInboxRead).not.toHaveBeenCalled();
  });

  it('offers a retry when the notifications do not load', async () => {
    api.listInbox.mockRejectedValueOnce(new Error('Could not load notifications'));
    renderBell();
    fireEvent.click(screen.getByRole('button', { name: 'Jobs notifications, 3 unread' }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Interview request')).toBeTruthy();
  });
});
