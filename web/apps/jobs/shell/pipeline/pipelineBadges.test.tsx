/**
 * @vitest-environment happy-dom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { RuntimeProvider } from '@/lib/runtime/RuntimeContext';
import { createTestRuntime } from '@/lib/runtime/createAppRuntime';

const state = vi.hoisted(() => ({ signedIn: true, hidden: false, userId: 'account-a' }));
const api = vi.hoisted(() => ({
  getCandidateInboxActivity: vi.fn(),
  fetchApplicationCounts: vi.fn(),
  subscribeApplications: vi.fn(
    (_listener: (message: { kind: string; change: { source: string; status?: string } }) => void) =>
      () => {},
  ),
  subscribe: vi.fn(
    (_options: { onEvent: (event: { id?: number; scope?: string }) => void }) => () => {},
  ),
}));

vi.mock('@/platform/session/authContext', () => ({
  useAuth: () => ({ loading: false, userId: state.userId }),
}));
vi.mock('@jobs/hooks/useSignedIn', () => ({ useSignedIn: () => state.signedIn }));
vi.mock('@jobs/hooks/useJobsPrivateSurface', () => ({
  useJobsPrivateSurface: () => ({ hidden: state.hidden }),
}));
vi.mock('@jobs/shell/hub/auto-apply/autoApplyApi', () => ({
  getCandidateInboxActivity: api.getCandidateInboxActivity,
}));
vi.mock('@jobs/shell/jobs/data/applicationReads', () => ({
  fetchApplicationCounts: api.fetchApplicationCounts,
}));
vi.mock('@jobs/platform/api/notificationApi', () => ({
  subscribeNotificationEvents: api.subscribe,
}));
vi.mock('./applications/applicationEvents', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./applications/applicationEvents')>()),
  subscribeApplicationEvents: api.subscribeApplications,
}));

import { notifyApplicationsChanged } from '@jobs/lib/events/applicationsChanged';
import {
  publishActiveApplications,
  useActiveApplicationsCount,
  useInboxUnread,
} from './pipelineBadges';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function inbox(unread: number, newestNotificationId = 0) {
  return { unread, newestNotificationId };
}

function Badges() {
  const active = useActiveApplicationsCount();
  const unread = useInboxUnread();
  return (
    <p>
      active:{active ?? 'unknown'} unread:{unread}
    </p>
  );
}

describe('pipeline badges', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.signedIn = true;
    state.hidden = false;
    state.userId = 'account-a';
    api.getCandidateInboxActivity.mockResolvedValue(inbox(3));
    api.fetchApplicationCounts.mockResolvedValue({
      total: 9,
      saved: 2,
      applied: 3,
      interviewing: 1,
      offer: 1,
      rejected: 1,
      withdrawn: 1,
      appliedLast7: 0,
      appliedLast30: 0,
    });
  });
  afterEach(() => cleanup());

  it('counts active applications and unread inbox items', async () => {
    render(<Badges />);
    await waitFor(() => expect(screen.getByText('active:7 unread:3')).toBeTruthy());
    expect(api.subscribe).toHaveBeenCalledTimes(1);
  });

  it('reads the active count once however many badges show it', async () => {
    const runtime = createTestRuntime();
    const { rerender } = render(
      <RuntimeProvider runtime={runtime}>
        <Badges />
        <Badges />
        <Badges />
      </RuntimeProvider>,
    );
    await waitFor(() => expect(screen.getAllByText('active:7 unread:3')).toHaveLength(3));
    expect(api.fetchApplicationCounts).toHaveBeenCalledTimes(1);

    notifyApplicationsChanged();
    notifyApplicationsChanged();
    await waitFor(() => expect(api.fetchApplicationCounts).toHaveBeenCalledTimes(2));

    // One badge leaving does not stop the others.
    rerender(
      <RuntimeProvider runtime={runtime}>
        <Badges />
      </RuntimeProvider>,
    );
    api.fetchApplicationCounts.mockResolvedValueOnce({
      saved: 9,
      applied: 0,
      interviewing: 0,
      offer: 0,
    });
    notifyApplicationsChanged();
    await waitFor(() => expect(screen.getByText('active:9 unread:3')).toBeTruthy());
    expect(api.fetchApplicationCounts).toHaveBeenCalledTimes(3);
  });

  it('keeps the count a page published over an older read', async () => {
    const slow = deferred<unknown>();
    api.fetchApplicationCounts.mockImplementationOnce(() => slow.promise);
    render(<Badges />);
    act(() => publishActiveApplications(5));
    await act(async () => slow.resolve({ saved: 1, applied: 0, interviewing: 0, offer: 0 }));
    expect(screen.getByText(/active:5/)).toBeTruthy();
  });

  it('never reads or shows the inbox count while an admin impersonates', async () => {
    state.hidden = true;
    render(<Badges />);
    await waitFor(() => expect(screen.getByText('active:7 unread:0')).toBeTruthy());
    expect(api.getCandidateInboxActivity).not.toHaveBeenCalled();
    expect(api.subscribe).not.toHaveBeenCalled();
  });

  it('ignores an older unread refresh after a newer event response', async () => {
    const old = deferred<ReturnType<typeof inbox>>();
    api.getCandidateInboxActivity
      .mockImplementationOnce(() => old.promise)
      .mockResolvedValueOnce(inbox(5));
    render(<Badges />);
    await waitFor(() => expect(api.getCandidateInboxActivity).toHaveBeenCalledTimes(1));
    api.subscribe.mock.calls[0]?.[0].onEvent({});
    await waitFor(() => expect(screen.getByText('active:7 unread:5')).toBeTruthy());
    await act(async () => old.resolve(inbox(1)));
    expect(screen.getByText('active:7 unread:5')).toBeTruthy();
  });

  it('re-reads the count for a new notification, not for the replayed backlog', async () => {
    api.getCandidateInboxActivity
      .mockResolvedValueOnce(inbox(3, 200))
      .mockResolvedValueOnce(inbox(4, 201));
    render(<Badges />);
    await waitFor(() => expect(screen.getByText('active:7 unread:3')).toBeTruthy());
    const onEvent = api.subscribe.mock.calls[0]![0].onEvent;

    for (let id = 101; id <= 200; id += 1) onEvent({ scope: 'candidate', id });
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(api.getCandidateInboxActivity).toHaveBeenCalledTimes(1);

    onEvent({ scope: 'candidate', id: 201 });
    await waitFor(() => expect(screen.getByText('active:7 unread:4')).toBeTruthy());
    expect(api.getCandidateInboxActivity).toHaveBeenCalledTimes(2);
  });

  it('recounts active roles after a recruiter rejection in another view', async () => {
    render(<Badges />);
    await waitFor(() => expect(screen.getByText('active:7 unread:3')).toBeTruthy());
    api.fetchApplicationCounts.mockResolvedValueOnce({
      saved: 2,
      applied: 3,
      interviewing: 1,
      offer: 0,
    });
    api.subscribeApplications.mock.calls[0]![0]({
      kind: 'change',
      change: { source: 'mail', status: 'rejected' },
    });
    await waitFor(() => expect(screen.getByText('active:6 unread:3')).toBeTruthy());
  });

  it('refreshes the count when a run replaces or clears an alert before notification delivery', async () => {
    api.getCandidateInboxActivity
      .mockResolvedValueOnce(inbox(1, 10))
      .mockResolvedValueOnce(inbox(2, 11))
      .mockResolvedValueOnce(inbox(0, 10));
    render(<Badges />);
    await waitFor(() => expect(screen.getByText('active:7 unread:1')).toBeTruthy());
    const onChange = api.subscribeApplications.mock.calls[0]![0];
    onChange({ kind: 'change', change: { source: 'ai-apply' } });
    onChange({ kind: 'change', change: { source: 'ai-apply' } });
    await waitFor(() => expect(screen.getByText('active:7 unread:2')).toBeTruthy());
    expect(api.getCandidateInboxActivity).toHaveBeenCalledTimes(2);
    onChange({ kind: 'change', change: { source: 'web', status: '' } });
    await waitFor(() => expect(screen.getByText('active:7 unread:0')).toBeTruthy());
  });

  it('discards old-account badge responses when the signed-in account changes', async () => {
    const oldInbox = deferred<ReturnType<typeof inbox>>();
    const oldApplications = deferred<unknown>();
    api.getCandidateInboxActivity
      .mockImplementationOnce(() => oldInbox.promise)
      .mockResolvedValueOnce(inbox(8));
    api.fetchApplicationCounts
      .mockImplementationOnce(() => oldApplications.promise)
      .mockResolvedValueOnce({ saved: 4, applied: 0, interviewing: 0, offer: 0 });
    const { rerender } = render(<Badges />);
    await waitFor(() => expect(api.getCandidateInboxActivity).toHaveBeenCalledTimes(1));
    state.userId = 'account-b';
    rerender(<Badges />);
    await waitFor(() => expect(screen.getByText('active:4 unread:8')).toBeTruthy());
    await act(async () => {
      oldInbox.resolve(inbox(1));
      oldApplications.resolve({ saved: 7, applied: 0, interviewing: 0, offer: 0 });
    });
    expect(screen.getByText('active:4 unread:8')).toBeTruthy();
    expect(api.subscribe).toHaveBeenCalledTimes(2);
  });
});
