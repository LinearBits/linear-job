/** @vitest-environment happy-dom */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const api = vi.hoisted(() => ({
  listThreads: vi.fn(),
  getThread: vi.fn(),
  replyToThread: vi.fn(),
}));
vi.mock('@/lib/analytics/track', () => ({ track: vi.fn() }));
vi.mock('@jobs/platform/api/employerApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@jobs/platform/api/employerApi')>()),
  listEmployerMessageThreads: api.listThreads,
  getEmployerMessageThread: api.getThread,
  replyToEmployerMessageThread: api.replyToThread,
}));

import { EmployerInbox } from './EmployerInbox';

const organization = {
  id: 'org-1',
  name: 'Acme',
  verificationStatus: 'verified' as const,
  currentUserRole: 'owner' as const,
};

const thread = {
  id: 'thread-a',
  subject: 'Alice subject',
  applicantName: 'Alice',
  preview: '',
  unreadCount: 0,
  lastMessageAt: '2026-07-28T00:00:00.000Z',
};
const page = { items: [thread], total: 1, unreadTotal: 0, limit: 50, offset: 0 };
const REFRESH_FAILED = 'Could not refresh the inbox.';

const inbox = (refreshVersion: number) => (
  <EmployerInbox organization={organization} refreshVersion={refreshVersion} />
);
const draft = () => (screen.getByLabelText('Reply to candidate') as HTMLTextAreaElement).value;

async function openAliceAndType() {
  const view = render(inbox(0));
  fireEvent.click(await screen.findByRole('button', { name: /Alice/ }));
  fireEvent.change(await screen.findByLabelText('Reply to candidate'), {
    target: { value: 'Hello Alice' },
  });
  return view;
}

describe('EmployerInbox background refresh', () => {
  beforeEach(() => {
    cleanup();
    Object.values(api).forEach((mock) => mock.mockReset());
    api.listThreads.mockResolvedValue(page);
    api.getThread.mockResolvedValue({ ...thread, messages: [] });
  });

  it('keeps the open conversation and the draft when a refresh fails, and tries again', async () => {
    const view = await openAliceAndType();
    api.listThreads.mockRejectedValue(new Error('offline'));
    api.getThread.mockRejectedValue(new Error('offline'));
    view.rerender(inbox(1));

    expect(await screen.findByText(REFRESH_FAILED)).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Alice subject' })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Alice/ })).toBeTruthy();
    expect(draft()).toBe('Hello Alice');
    expect(screen.queryByRole('alert')).toBeNull();

    api.listThreads.mockResolvedValue(page);
    api.getThread.mockResolvedValue({ ...thread, messages: [] });
    await waitFor(() =>
      expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Try again' }).disabled).toBe(
        false,
      ),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.queryByText(REFRESH_FAILED)).toBeNull());
    expect(draft()).toBe('Hello Alice');
  });

  it('keeps a failed send on screen through a later refresh', async () => {
    const view = await openAliceAndType();
    api.replyToThread.mockRejectedValue(new Error('Temporary delivery failure'));
    fireEvent.click(screen.getByRole('button', { name: 'Send reply' }));
    expect(await screen.findByText('Temporary delivery failure')).toBeTruthy();

    view.rerender(inbox(1));
    await waitFor(() => expect(api.getThread).toHaveBeenCalledTimes(2));
    expect(screen.getByText('Temporary delivery failure')).toBeTruthy();
    expect(draft()).toBe('Hello Alice');
  });

  it('shows a failed send even when a refresh ran while it was sending', async () => {
    const view = await openAliceAndType();
    let fail!: (error: Error) => void;
    api.replyToThread.mockReturnValue(
      new Promise((_resolve, reject) => {
        fail = reject;
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Send reply' }));
    view.rerender(inbox(1));
    await waitFor(() => expect(api.getThread).toHaveBeenCalledTimes(2));

    fail(new Error('Temporary delivery failure'));
    expect(await screen.findByText('Temporary delivery failure')).toBeTruthy();
    expect(draft()).toBe('Hello Alice');
  });

  it('never shows the old list as the answer to a filter that failed to load', async () => {
    await openAliceAndType();
    api.listThreads.mockRejectedValue(new Error('offline'));
    fireEvent.click(screen.getByRole('radio', { name: /Unread/ }));

    expect(await screen.findByText('Could not load conversations')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Alice/ })).toBeNull();
    expect(screen.queryByText(REFRESH_FAILED)).toBeNull();
    expect(screen.getByRole('heading', { name: 'Alice subject' })).toBeTruthy();
    expect(draft()).toBe('Hello Alice');

    api.listThreads.mockResolvedValue(page);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('button', { name: /Alice/ })).toBeTruthy();
  });

  it('still replaces the page when the first load fails', async () => {
    api.listThreads.mockRejectedValueOnce(new Error('offline'));
    render(inbox(0));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.queryByText(REFRESH_FAILED)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('button', { name: /Alice/ })).toBeTruthy();
  });
});
