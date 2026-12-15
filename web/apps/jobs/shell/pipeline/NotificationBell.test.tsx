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
  getCandidateInboxUnread: vi.fn(),
}));
const badges = vi.hoisted(() => ({ unread: 3, publishInboxUnread: vi.fn() }));

vi.mock('@jobs/shell/hub/auto-apply/autoApplyApi', () => api);
vi.mock('@jobs/shell/pipeline', () => ({ useInboxUnread: () => badges.unread }));
vi.mock('./pipelineBadges', () => ({ publishInboxUnread: badges.publishInboxUnread }));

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
  it('groups by kind, newest group first, with unread counts', () => {
    const groups = groupNotifications([
      n(1, 'ai_apply', 'AI Apply: 2 new applications', 120),
      n(2, 'autopilot', '3 new matches ready to review', 30),
      n(3, 'ai_apply', 'AI Apply: 1 new application', 10, true),
      n(4, 'billing', 'Your plan renews soon', 600),
    ]);
    expect(groups.map((g) => g.kind)).toEqual(['ai_apply', 'autopilot', 'billing']);
    expect(groups[0]).toMatchObject({ title: '2 AI Apply updates', count: 2, unread: 1 });
    expect(groups[0]!.latest.id).toBe(3);
    expect(groups[2]).toMatchObject({ title: 'Your plan renews soon', to: '/jobs/pipeline/inbox' });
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

  it('offers a retry when the notifications do not load', async () => {
    api.listInbox.mockRejectedValueOnce(new Error('Could not load notifications'));
    renderBell();
    fireEvent.click(screen.getByRole('button', { name: 'Jobs notifications, 3 unread' }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Interview request')).toBeTruthy();
  });
});
