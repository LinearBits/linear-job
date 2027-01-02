/**
 * @vitest-environment happy-dom
 */
import { afterEach, describe, expect, it, vi, beforeEach } from 'vitest';
import {
  act,
  cleanup,
  fireEvent,
  render as testingRender,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import type { ReactElement, ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { createTestRuntime } from '@/lib/runtime/createAppRuntime';
import { RuntimeProvider } from '@/lib/runtime/RuntimeContext';

vi.mock('@jobs/hooks/useSignedIn', () => ({
  useSignedIn: () => true,
}));

vi.mock('@linearbits/shared/api/config', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@linearbits/shared/api/config')>()),
  apiServerHttpBase: () => '',
}));

const liveEvents = vi.hoisted(() => ({ listeners: new Set<(event: unknown) => void>() }));
vi.mock('@jobs/platform/api/notificationApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@jobs/platform/api/notificationApi')>()),
  subscribeNotificationEvents: ({ onEvent }: { onEvent: (event: unknown) => void }) => {
    liveEvents.listeners.add(onEvent);
    return () => {
      liveEvents.listeners.delete(onEvent);
    };
  },
}));

/** A realtime notification (new mail, a backlog replay) reaching every subscriber. */
function emitLiveEvent() {
  for (const listener of [...liveEvents.listeners]) listener({ type: 'notification' });
}

import { ToastProvider } from '@/shell/ToastProvider';
import { MailThreadsPanel } from './MailThreadsPanel';
import { outboxSnapshot, resetOutboxForTests, setUndoSeconds, undoMailSend } from './mailOutbox';

// fetch is stubbed rather than the api module so these assert the real URL and
// method each control reaches — a panel wired to a nonexistent route fails here.
const calls: { url: string; method: string; body?: string }[] = [];

function thread(over: Record<string, unknown> = {}) {
  return {
    id: 't1',
    subject: 'Backend Engineer',
    counterpart: 'recruiter@acme.com',
    lastMessageAt: '2026-01-01T00:00:00Z',
    createdAt: '2026-01-01T00:00:00Z',
    unreadCount: 2,
    ...over,
  };
}

function message(over: Record<string, unknown> = {}) {
  return {
    id: 1,
    threadId: 't1',
    direction: 'inbound',
    fromAddress: 'recruiter@acme.com',
    toAddresses: ['me@careers.test'],
    subject: 'Backend Engineer',
    bodyText: 'We would like to interview you.',
    receivedAt: '2026-01-01T00:00:00Z',
    ...over,
  };
}

function firstPartyThread(over: Record<string, unknown> = {}) {
  return {
    id: 'fp-1',
    applicationId: 'app-1',
    organizationId: 'org-1',
    organizationName: 'Linear Labs',
    catalogJobId: 'job-1',
    jobTitle: 'Product Engineer',
    subject: 'Your Product Engineer application',
    lastMessage: 'We would like to schedule a call.',
    lastMessageAt: '2026-01-02T00:00:00Z',
    unreadCount: 1,
    ...over,
  };
}

function firstPartyMessage(over: Record<string, unknown> = {}) {
  return {
    id: 'fp-message-1',
    threadId: 'fp-1',
    direction: 'employer',
    body: 'We would like to schedule a call.',
    deliveryStatus: 'received',
    createdAt: '2026-01-02T00:00:00Z',
    ...over,
  };
}

let threadsBody: unknown;
let threadBody: unknown;
let replyBody: unknown;
let messagesBody: unknown;
let firstPartyListBody: unknown;
let firstPartyNextBody: unknown;
let inboxNextBody: unknown;
let firstPartyDetailBody: unknown;
let firstPartyReplyBody: unknown;
let inboxBody: unknown;
let applyInboxHealthBody: unknown;
let mailThreadBodies: Record<string, unknown>;
let pendingMailReply: Promise<unknown> | null;
let pendingMailThread: Promise<unknown> | null;
let pendingFirstPartyPage: Promise<unknown> | null;
let labelFilterFail: boolean;
const failedMailThreadIds = new Set<string>();
const failedFirstPartyThreadIds = new Set<string>();
const failedInboxReadIds = new Set<number>();

let countsBody: unknown;
let applicationsBody: unknown;

let runtime = createTestRuntime();

afterEach(cleanup);

beforeEach(() => {
  runtime = createTestRuntime();
  // Undo send would hold every reply for seconds; these tests send at once.
  setUndoSeconds(0);
  resetOutboxForTests(runtime);
  window.localStorage.clear();
  setUndoSeconds(0);
  applicationsBody = { applications: [], total: 0 };
  countsBody = {
    inbox: 1,
    unread: 1,
    starred: 0,
    snoozed: 0,
    awaiting: 0,
    sent: 0,
    archived: 0,
    trash: 0,
    labels: {},
  };
  calls.length = 0;
  failedMailThreadIds.clear();
  failedFirstPartyThreadIds.clear();
  failedInboxReadIds.clear();
  threadsBody = { threads: [thread()], total: 45, limit: 30, offset: 0, unread: 2 };
  threadBody = { thread: thread({ unreadCount: 0 }), messages: [message({ label: 'interview' })] };
  replyBody = { message: message({ id: 2, direction: 'outbound', bodyText: 'Sounds good.' }) };
  messagesBody = {
    messages: [message({ id: 7, subject: 'We are moving forward', label: 'interview' })],
  };
  firstPartyListBody = { threads: [], total: 0, unread: 0, limit: 30, offset: 0 };
  firstPartyNextBody = null;
  inboxNextBody = null;
  firstPartyDetailBody = { thread: null };
  firstPartyReplyBody = { message: null, created: true };
  inboxBody = { notifications: [], unread: 0 };
  mailThreadBodies = {};
  pendingMailReply = null;
  pendingMailThread = null;
  pendingFirstPartyPage = null;
  labelFilterFail = false;
  applyInboxHealthBody = {
    health: {
      status: 'active',
      active: true,
      checks: {
        outboundSender: true,
        inboundDomain: true,
        mx: true,
        webhookSignature: true,
        forwarding: true,
      },
    },
  };

  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const method = init.method ?? 'GET';
      calls.push({ url, method, ...(typeof init.body === 'string' ? { body: init.body } : {}) });
      const json = (b: unknown) => ({ ok: true, status: 200, json: async () => b });
      if (url.includes('/api/jobs/first-party/messages/')) {
        if (url.endsWith('/read')) return json({ updated: 1 });
        if (
          [...failedFirstPartyThreadIds].some((threadId) =>
            url.endsWith(`/api/jobs/first-party/messages/${threadId}`),
          )
        ) {
          return {
            ok: false,
            status: 404,
            json: async () => ({ error: 'Conversation unavailable' }),
          };
        }
        return json(firstPartyDetailBody);
      }
      if (url.includes('/api/jobs/first-party/messages')) {
        if (new URL(url, 'http://localhost').searchParams.has('offset')) {
          return json(pendingFirstPartyPage ? await pendingFirstPartyPage : firstPartyNextBody);
        }
        return json(firstPartyListBody);
      }
      if (url.includes('/api/jobs/applications/') && url.endsWith('/messages/reply')) {
        return json(firstPartyReplyBody);
      }
      if (url.includes('/api/jobs/inbox')) {
        if ([...failedInboxReadIds].some((id) => url.endsWith(`/api/jobs/inbox/${id}/read`))) {
          return { ok: false, status: 503, json: async () => ({ error: 'Read unavailable' }) };
        }
        if (url.endsWith('/read') || url.endsWith('/read-all')) return json({ updated: 1 });
        if (new URL(url, 'http://localhost').searchParams.has('offset')) return json(inboxNextBody);
        return json(inboxBody);
      }
      if (url.includes('/api/jobs/apply-inbox/health')) {
        return json(applyInboxHealthBody);
      }
      if (url.includes('/api/jobs/mail/counts')) return json(countsBody);
      if (url.includes('/api/jobs/mail/signature')) return json({ signature: '' });
      if (url.includes('/api/jobs/applications?')) return json(applicationsBody);
      if (method === 'PATCH' && url.includes('/api/jobs/applications/')) {
        return json({ application: { id: 'app-1', status: 'interviewing' } });
      }
      if (labelFilterFail && url.includes('/mail/threads?') && url.includes('label=')) {
        return { ok: false, status: 500, json: async () => ({ error: 'Filter failed' }) };
      }
      if (url.includes('/mail/messages')) return json(messagesBody);
      if (url.includes('/reply'))
        return json(pendingMailReply ? await pendingMailReply : replyBody);
      if (url.includes('/read-all')) return json({ ok: true, updated: 2 });
      if (url.endsWith('/read')) return json({ ok: true, updated: 2 });
      if (
        [...failedMailThreadIds].some((threadId) =>
          url.endsWith(`/api/jobs/mail/threads/${threadId}`),
        )
      ) {
        return { ok: false, status: 404, json: async () => ({ error: 'Thread not found' }) };
      }
      if (url.includes('/mail/threads/')) {
        const override = Object.entries(mailThreadBodies).find(([id]) =>
          url.endsWith(`/mail/threads/${id}`),
        )?.[1];
        if (pendingMailThread) return json(await pendingMailThread);
        return json(override ?? threadBody);
      }
      return json(threadsBody);
    }),
  );
});

const listCalls = () => calls.filter((c) => c.method === 'GET' && c.url.includes('/mail/threads?'));
const firstPartyListCalls = () =>
  calls.filter((c) => c.method === 'GET' && c.url.includes('/api/jobs/first-party/messages?'));

// The label filter row carries the same words as the chips, so a bare text query
// would match a filter button and pass without the chip ever rendering. Chips are
// spans; filter controls are buttons.
const chip = (text: string) => screen.queryByText(text, { selector: 'span' });

function Wrapper({ children }: { children: ReactNode }) {
  return (
    <RuntimeProvider runtime={runtime}>
      <MemoryRouter>{children}</MemoryRouter>
    </RuntimeProvider>
  );
}

/** Panels link into the Jobs router, so every render needs one. */
function render(ui: ReactElement) {
  return testingRender(ui, { wrapper: Wrapper });
}

/** The folder and tag navigation (rail on wide screens, chip strip below). */
const folders = () => screen.getByRole('navigation', { name: 'Mail folders' });

/** Opens a folder from the folder navigation. */
function openFolder(name: string) {
  fireEvent.click(within(folders()).getByRole('button', { name: new RegExp(`^${name}`) }));
}

/** The tag filter's trigger (list head on wide screens, end of the folder strip below). */
const tagTrigger = () => screen.findByRole('button', { name: /^(Filter by tag|Tag: )/ });

/** Picks a mail category from the tag filter popover. */
async function pickCategory(name: string) {
  fireEvent.click(await tagTrigger());
  const pop = await screen.findByRole('dialog', { name: 'Filter by tag' });
  fireEvent.click(within(pop).getByRole('button', { name: new RegExp(`^${name}`) }));
}

/** The unread marker a list row carries for screen readers. */
const rowUnread = (n: number) =>
  within(screen.getByRole('region', { name: 'Inbox items' })).queryByText(`${n} unread`);

/** Runs "Mark all read" from the command row's More menu. */
async function markAllRead() {
  fireEvent.click(await screen.findByRole('button', { name: 'More' }));
  const menu = await screen.findByRole('dialog', { name: 'More' });
  fireEvent.click(within(menu).getByRole('button', { name: /^Mark all read/ }));
}

describe('MailThreadsPanel', () => {
  it('opens and closes the compose message dialog', async () => {
    render(<MailThreadsPanel />);
    const composeBtn = await screen.findByRole('button', { name: /compose/i });
    fireEvent.click(composeBtn);
    expect(await screen.findByRole('dialog')).toBeTruthy();
    expect(screen.getByText('New message')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /cancel/i }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('renders the classifier label on a message', async () => {
    render(<MailThreadsPanel />);
    fireEvent.click(await screen.findByText('Backend Engineer'));
    await screen.findByText(/interview you/);
    expect(chip('Interview invite')).toBeTruthy();
  });

  it('filters by category through the thread list, tags included', async () => {
    countsBody = { ...(countsBody as object), labels: { interview: 1 } };
    render(<MailThreadsPanel />);
    await screen.findByText('Backend Engineer');
    threadsBody = {
      threads: [
        thread({
          id: 't9',
          subject: 'We are moving forward',
          label: 'interview',
          labelSource: 'user',
        }),
      ],
      total: 1,
      limit: 30,
      offset: 0,
      unread: 2,
    };
    await pickCategory('Interview invite');
    await waitFor(() => expect(screen.getByText('We are moving forward')).toBeTruthy());
    expect(listCalls().at(-1)?.url).toContain('label=interview');
    expect(calls.some((c) => c.url.includes('/api/jobs/mail/messages'))).toBe(false);
    // The candidate's own tag is marked on the row.
    expect(screen.getByTitle('Tagged by you')).toBeTruthy();
    fireEvent.click(screen.getByText('We are moving forward'));
    await waitFor(() => expect(screen.getByText(/interview you/)).toBeTruthy());
  });

  it('renders an unknown label verbatim instead of dropping it', async () => {
    threadBody = { thread: thread(), messages: [message({ label: 'ghosted' })] };
    render(<MailThreadsPanel />);
    fireEvent.click(await screen.findByText('Backend Engineer'));
    await screen.findByText(/interview you/);
    expect(chip('ghosted')).toBeTruthy();
  });

  it('renders no chip when unlabeled', async () => {
    threadBody = { thread: thread(), messages: [message()] };
    render(<MailThreadsPanel />);
    fireEvent.click(await screen.findByText('Backend Engineer'));
    await screen.findByText(/interview you/);
    expect(chip('Interview invite')).toBeNull();
    expect(chip('Other')).toBeNull();
  });

  it('marks a thread read on open and clears its badge', async () => {
    render(<MailThreadsPanel />);
    await screen.findByText('Backend Engineer');
    expect(rowUnread(2)).toBeTruthy();
    fireEvent.click(screen.getByText('Backend Engineer'));
    await waitFor(() =>
      expect(
        calls.some((c) => c.method === 'POST' && c.url.endsWith('/mail/threads/t1/read')),
      ).toBe(true),
    );
    await waitFor(() => expect(rowUnread(2)).toBeNull());
  });

  // The notification deep link mounts the panel with initialThreadId already
  // set, so the thread opens before the list has resolved.
  it('marks a deep-linked thread read even though the list has not loaded', async () => {
    render(<MailThreadsPanel initialThreadId="t1" />);
    await waitFor(() =>
      expect(
        calls.some((c) => c.method === 'POST' && c.url.endsWith('/mail/threads/t1/read')),
      ).toBe(true),
    );
    await waitFor(() => expect(rowUnread(2)).toBeNull());
  });

  it('reconciles another tab’s reads, replies and moves without re-opening the thread', async () => {
    const other = new BroadcastChannel('linear-jobs:mail-changed');
    render(<MailThreadsPanel />);
    await screen.findByText('Backend Engineer');
    threadsBody = { threads: [thread({ unreadCount: 0 })], total: 1, unread: 0 };
    other.postMessage({ kind: 'counts', tabId: 'other' });
    await waitFor(() => expect(rowUnread(2)).toBeNull());
    fireEvent.click(screen.getByText('Backend Engineer'));
    await screen.findByText(/interview you/);
    fireEvent.change(screen.getByLabelText('Reply body'), { target: { value: 'Unsent draft' } });
    threadBody = {
      thread: thread({ unreadCount: 0 }),
      messages: [message(), message({ id: 2, direction: 'outbound', bodyText: 'Sent elsewhere.' })],
    };
    other.postMessage({ kind: 'reply', threadId: 't1', tabId: 'other' });
    await screen.findByText('Sent elsewhere.');
    expect((screen.getByLabelText('Reply body') as HTMLTextAreaElement).value).toBe('Unsent draft');
    threadsBody = { threads: [], total: 0, unread: 0 };
    other.postMessage({ kind: 'move', threadId: 't1', tabId: 'other' });
    other.close();
    await waitFor(() => expect(screen.queryByText('Backend Engineer')).toBeNull());
    expect(screen.queryByLabelText('Reply body')).toBeNull();
  });

  it('sends a reply and appends the stored outbound message', async () => {
    render(<MailThreadsPanel />);
    fireEvent.click(await screen.findByText('Backend Engineer'));
    fireEvent.change(await screen.findByLabelText('Reply body'), {
      target: { value: 'Sounds good.' },
    });
    fireEvent.click(screen.getByText('Send reply'));
    await waitFor(() => {
      const c = calls.find((x) => x.url.endsWith('/mail/threads/t1/reply'));
      expect(c?.method).toBe('POST');
      expect(JSON.parse(c?.body ?? '{}')).toEqual({ body: 'Sounds good.' });
    });
    expect(await screen.findByText('Sounds good.')).toBeTruthy();
  });

  it('re-fetches rather than offering a resend when the send stored no row', async () => {
    replyBody = { message: { ...message({ id: 0 }), id: 0 } };
    render(<MailThreadsPanel />);
    fireEvent.click(await screen.findByText('Backend Engineer'));
    fireEvent.change(await screen.findByLabelText('Reply body'), { target: { value: 'Hi' } });
    fireEvent.click(screen.getByText('Send reply'));
    // A zero id must not surface as an error, and must trigger a thread re-read.
    await waitFor(() =>
      expect(calls.filter((c) => c.method === 'GET' && c.url.includes('/mail/threads/t1')).length),
    );
    expect(screen.queryByText(/Could not send/)).toBeNull();
  });

  it('does not append a late reply into a different open thread', async () => {
    let resolveReply!: (value: unknown) => void;
    pendingMailReply = new Promise((resolve) => {
      resolveReply = resolve;
    });
    threadsBody = {
      threads: [
        thread(),
        thread({
          id: 't2',
          subject: 'Frontend Engineer',
          counterpart: 'frontend@acme.com',
          unreadCount: 0,
        }),
      ],
      total: 2,
      limit: 30,
      offset: 0,
      unread: 2,
    };
    mailThreadBodies.t2 = {
      thread: thread({ id: 't2', subject: 'Frontend Engineer', unreadCount: 0 }),
      messages: [
        message({
          id: 8,
          threadId: 't2',
          subject: 'Frontend Engineer',
          bodyText: 'This is thread B.',
        }),
      ],
    };

    render(<MailThreadsPanel />);
    fireEvent.click(await screen.findByText('Backend Engineer'));
    fireEvent.change(await screen.findByLabelText('Reply body'), {
      target: { value: 'Reply for thread A' },
    });
    fireEvent.click(screen.getByText('Send reply'));
    await waitFor(() =>
      expect(calls.some((call) => call.url.endsWith('/mail/threads/t1/reply'))).toBe(true),
    );

    fireEvent.click(screen.getByText('Frontend Engineer'));
    expect(await screen.findByText('This is thread B.')).toBeTruthy();
    resolveReply({
      message: message({
        id: 9,
        direction: 'outbound',
        bodyText: 'Reply for thread A',
      }),
    });

    await screen.findByText('Send reply');
    expect(screen.queryByText('Reply for thread A')).toBeNull();
    expect(screen.getByText('This is thread B.')).toBeTruthy();
  });

  it('marks all read from the More menu', async () => {
    render(<MailThreadsPanel />);
    await screen.findByText('Backend Engineer');
    await markAllRead();
    await waitFor(() =>
      expect(calls.some((c) => c.method === 'POST' && c.url.endsWith('/mail/read-all'))).toBe(true),
    );
    await waitFor(() => expect(screen.getByText('All caught up')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'More' }));
    const menu = await screen.findByRole('dialog', { name: 'More' });
    expect(within(menu).queryByRole('button', { name: /^Mark all read/ })).toBeNull();
    expect(within(menu).getByRole('link', { name: /Message templates/ })).toBeTruthy();
  });

  it('keeps the Unread filter switchable once everything in it is read', async () => {
    render(<MailThreadsPanel />);
    await screen.findByText('Backend Engineer');
    openFolder('Unread');
    await waitFor(() => expect(listCalls().at(-1)?.url).toContain('unread=1'));
    await markAllRead();

    expect(await screen.findByText('No unread messages. You’re all caught up.')).toBeTruthy();
    expect(screen.queryByText('No messages yet')).toBeNull();
    const unread = within(folders()).getByRole('button', { name: /^Unread/ });
    expect(unread.getAttribute('aria-current')).toBe('true');
    openFolder('Inbox');
    expect(await screen.findByText('Backend Engineer')).toBeTruthy();
  });

  it('keeps the Unread filter switchable once everything in it is read', async () => {
    render(<MailThreadsPanel />);
    await screen.findByText('Backend Engineer');
    openFolder('Unread');
    await waitFor(() => expect(listCalls().at(-1)?.url).toContain('unread=1'));
    await markAllRead();

    expect(await screen.findByText('No unread messages. You’re all caught up.')).toBeTruthy();
    expect(screen.queryByText('No messages yet')).toBeNull();
    const unread = within(folders()).getByRole('button', { name: /^Unread/ });
    expect(unread.getAttribute('aria-current')).toBe('true');
    openFolder('Inbox');
    expect(await screen.findByText('Backend Engineer')).toBeTruthy();
  });

  it('searches with a debounced q and resets to the first page', async () => {
    render(<MailThreadsPanel />);
    fireEvent.click(await screen.findByText('Next'));
    await waitFor(() => expect(listCalls().some((c) => c.url.includes('offset=30'))).toBe(true));
    fireEvent.change(screen.getByLabelText('Search inbox'), { target: { value: 'acme' } });
    await waitFor(() => expect(listCalls().some((c) => c.url.includes('q=acme'))).toBe(true));
    // A zero offset is omitted, not sent — the backend already defaults to 0.
    expect(listCalls().find((c) => c.url.includes('q=acme'))?.url).not.toContain('offset=30');
  });

  it('pages through results using total', async () => {
    render(<MailThreadsPanel />);
    fireEvent.click(await screen.findByText('Next'));
    await waitFor(() => expect(listCalls().some((c) => c.url.includes('offset=30'))).toBe(true));
    expect(screen.getByText('2 / 2')).toBeTruthy();
  });

  it('returns to the last available page when the mailbox shrinks', async () => {
    render(<MailThreadsPanel />);
    const next = await screen.findByText('Next');
    threadsBody = { threads: [], total: 30, limit: 30, offset: 30, unread: 0 };
    fireEvent.click(next);
    await waitFor(() => expect(listCalls().some((c) => c.url.includes('offset=30'))).toBe(true));
    await waitFor(() => expect(listCalls().at(-1)?.url).not.toContain('offset=30'));
    expect(screen.queryByText('2 / 1')).toBeNull();
  });

  // First-party (employer) threads and updates are non-paginated sources loaded
  // only from page 1. Merging them onto every mail page duplicated the same
  // employer threads on page 2, so they belong on the first page alone.
  it('shows first-party conversations on the first page only, not duplicated on page 2', async () => {
    threadsBody = { threads: [thread()], total: 45, limit: 30, offset: 0, unread: 2 };
    firstPartyListBody = {
      threads: [firstPartyThread()],
      total: 1,
      unread: 1,
      limit: 30,
      offset: 0,
    };

    render(<MailThreadsPanel />);
    // Page 1 merges the employer conversation in.
    expect(await screen.findByText('Your Product Engineer application')).toBeTruthy();
    fireEvent.click(await screen.findByText('Next'));
    await waitFor(() => expect(listCalls().some((c) => c.url.includes('offset=30'))).toBe(true));

    // Page 2 shows only the paginated mail slice — the employer thread does not
    // reappear (it was already shown on page 1).
    await waitFor(() => expect(screen.queryByText('Your Product Engineer application')).toBeNull());
    // And the first-party list is never re-fetched with a mail offset.
    expect(firstPartyListCalls().every((call) => !call.url.includes('offset=30'))).toBe(true);
  });

  it('loads older employer conversations without loading every page up front', async () => {
    firstPartyListBody = {
      threads: Array.from({ length: 30 }, (_, index) =>
        firstPartyThread({ id: `fp-${index}`, subject: `Employer conversation ${index}` }),
      ),
      total: 31,
      unread: 0,
      limit: 30,
      offset: 0,
    };
    firstPartyNextBody = {
      threads: [firstPartyThread({ id: 'fp-older', subject: 'Older employer conversation' })],
      total: 31,
      unread: 0,
      limit: 30,
      offset: 30,
    };

    render(<MailThreadsPanel />);
    expect(await screen.findByText('Employer conversation 0')).toBeTruthy();
    expect(firstPartyListCalls()).toHaveLength(1);
    fireEvent.click(screen.getByText('Load older inbox items'));
    expect(await screen.findByText('Older employer conversation')).toBeTruthy();
    expect(firstPartyListCalls().some((call) => call.url.includes('offset=30'))).toBe(true);
    expect(screen.queryByText('Load older inbox items')).toBeNull();
  });

  it('shows a reply that arrives in the open conversation and marks it read', async () => {
    render(<MailThreadsPanel />);
    fireEvent.click(await screen.findByText('Backend Engineer'));
    await screen.findByText(/interview you/);
    const readPosts = () =>
      calls.filter((c) => c.method === 'POST' && c.url.endsWith('/mail/threads/t1/read')).length;
    await waitFor(() => expect(readPosts()).toBe(1));

    threadsBody = {
      threads: [thread({ unreadCount: 1 })],
      total: 45,
      limit: 30,
      offset: 0,
      unread: 1,
    };
    threadBody = {
      thread: thread({ unreadCount: 1 }),
      messages: [message(), message({ id: 3, bodyText: 'Can you talk on Tuesday?' })],
    };
    act(() => emitLiveEvent());

    expect(await screen.findByText(/talk on Tuesday/, undefined, { timeout: 3_000 })).toBeTruthy();
    await waitFor(() => expect(readPosts()).toBe(2));
  });

  it('keeps older employer conversations loaded when a live event refreshes the inbox', async () => {
    firstPartyListBody = {
      threads: Array.from({ length: 30 }, (_, index) =>
        firstPartyThread({ id: `fp-${index}`, subject: `Employer conversation ${index}` }),
      ),
      total: 31,
      unread: 0,
      limit: 30,
      offset: 0,
    };
    firstPartyNextBody = {
      threads: [firstPartyThread({ id: 'fp-older', subject: 'Older employer conversation' })],
      total: 31,
      unread: 0,
      limit: 30,
      offset: 30,
    };

    render(<MailThreadsPanel />);
    fireEvent.click(await screen.findByText('Load older inbox items'));
    expect(await screen.findByText('Older employer conversation')).toBeTruthy();

    act(() => emitLiveEvent());
    await waitFor(() => expect(firstPartyListCalls()).toHaveLength(3), { timeout: 3_000 });
    expect(screen.getByText('Older employer conversation')).toBeTruthy();
    expect(screen.queryByText('Load older inbox items')).toBeNull();
  });

  it('drops an older employer page when the inbox search changes', async () => {
    firstPartyListBody = {
      threads: Array.from({ length: 30 }, (_, index) =>
        firstPartyThread({ id: `fp-${index}`, subject: `Employer conversation ${index}` }),
      ),
      total: 31,
      unread: 0,
      limit: 30,
      offset: 0,
    };
    let resolvePage!: (value: unknown) => void;
    pendingFirstPartyPage = new Promise((resolve) => {
      resolvePage = resolve;
    });

    render(<MailThreadsPanel />);
    fireEvent.click(await screen.findByText('Load older inbox items'));
    await waitFor(() =>
      expect(firstPartyListCalls().some((call) => call.url.includes('offset=30'))).toBe(true),
    );
    fireEvent.change(screen.getByLabelText('Search inbox'), { target: { value: 'new role' } });
    await waitFor(() =>
      expect(firstPartyListCalls().some((call) => call.url.includes('q=new+role'))).toBe(true),
    );
    await act(async () =>
      resolvePage({
        threads: [firstPartyThread({ id: 'fp-older', subject: 'Older employer conversation' })],
        total: 31,
        unread: 0,
        limit: 30,
        offset: 30,
      }),
    );
    expect(screen.queryByText('Older employer conversation')).toBeNull();
  });

  it('pages application updates and uses the global non-mail unread count', async () => {
    threadsBody = { threads: [thread()], total: 1, limit: 30, offset: 0, unread: 2 };
    inboxBody = {
      notifications: Array.from({ length: 30 }, (_, index) => ({
        id: index + 1,
        kind: 'stage_change',
        title: `Application update ${index + 1}`,
        body: 'Stage changed',
        createdAt: '2026-01-03T00:00:00Z',
      })),
      unread: 82,
      unreadUpdates: 81,
      hasMore: true,
      offset: 0,
    };
    inboxNextBody = {
      notifications: [
        {
          id: 31,
          kind: 'stage_change',
          title: 'Older application update',
          body: 'Stage changed',
          createdAt: '2026-01-01T00:00:00Z',
        },
      ],
      unread: 82,
      unreadUpdates: 81,
      hasMore: false,
      offset: 30,
    };

    render(<MailThreadsPanel />);
    expect(await within(folders()).findByRole('button', { name: 'Inbox 83 unread' })).toBeTruthy();
    expect(screen.queryByText('Older application update')).toBeNull();
    fireEvent.click(screen.getByText('Load older inbox items'));
    expect(await screen.findByText('Older application update')).toBeTruthy();
    expect(
      calls.some((call) => call.url.includes('/api/jobs/inbox?') && call.url.includes('offset=30')),
    ).toBe(true);
    expect(screen.queryByText('Load older inbox items')).toBeNull();
  });

  it('keeps an update unread when the read write fails and retries it from the card', async () => {
    threadsBody = { threads: [], total: 0, limit: 30, offset: 0, unread: 0 };
    inboxBody = {
      notifications: [
        {
          id: 42,
          kind: 'stage_change',
          title: 'Application moved to interview',
          body: 'Interview stage',
          createdAt: '2026-01-03T00:00:00Z',
        },
      ],
      unread: 1,
      unreadUpdates: 1,
      hasMore: false,
      offset: 0,
    };
    failedInboxReadIds.add(42);

    render(<MailThreadsPanel />);
    fireEvent.click(await screen.findByText('Application moved to interview'));
    expect(await screen.findByText('Could not mark this update read.')).toBeTruthy();
    expect(within(folders()).getByRole('button', { name: 'Inbox 1 unread' })).toBeTruthy();
    expect(rowUnread(1)).toBeTruthy();

    failedInboxReadIds.delete(42);
    fireEvent.click(screen.getByRole('button', { name: 'Retry marking as read' }));
    await waitFor(() =>
      expect(within(folders()).queryByRole('button', { name: 'Inbox 1 unread' })).toBeNull(),
    );
    expect(rowUnread(1)).toBeNull();
    expect(screen.queryByText('Could not mark this update read.')).toBeNull();
  });

  it('keeps the search box reachable when a query matches nothing', async () => {
    render(<MailThreadsPanel />);
    await screen.findByText('Backend Engineer');
    threadsBody = { threads: [], total: 0, limit: 30, offset: 0, unread: 0 };
    fireEvent.change(screen.getByLabelText('Search inbox'), { target: { value: 'zzz' } });
    expect(await screen.findByText(/No inbox results match/)).toBeTruthy();
    // The onboarding empty state would strand the user with no way to clear q.
    expect(screen.getByLabelText('Search inbox')).toBeTruthy();
    expect(screen.queryByText('Your inbox is ready')).toBeNull();
  });

  it('keeps the way back from an empty Archived view', async () => {
    render(<MailThreadsPanel />);
    await screen.findByText('Backend Engineer');
    threadsBody = { threads: [], total: 0, limit: 30, offset: 0, unread: 0 };
    openFolder('Archived');
    expect(await screen.findByText(/No archived mail/)).toBeTruthy();
    expect(listCalls().at(-1)?.url).toContain('folder=archived');
    const toggle = within(folders()).getByRole('button', { name: /^Archived/ });
    expect(toggle.getAttribute('aria-current')).toBe('true');
    expect(screen.queryByText('Your inbox is ready')).toBeNull();
  });

  it('shows the onboarding empty state when the inbox is genuinely empty', async () => {
    threadsBody = { threads: [], total: 0, limit: 30, offset: 0, unread: 0 };
    render(<MailThreadsPanel />);
    expect(await screen.findByText('Your inbox is ready')).toBeTruthy();
  });

  it('shows setup guidance instead of claiming an unconfigured inbox is ready', async () => {
    threadsBody = { threads: [], total: 0, limit: 30, offset: 0, unread: 0 };
    applyInboxHealthBody = {
      health: {
        status: 'degraded',
        active: false,
        checks: {
          outboundSender: true,
          inboundDomain: true,
          mx: true,
          webhookSignature: true,
          forwarding: false,
        },
      },
    };

    render(<MailThreadsPanel />);

    expect((await screen.findByRole('link', { name: 'Finish setup' })).getAttribute('href')).toBe(
      '/jobs/apply/profile',
    );
    expect(screen.getByText(/Set up your apply address/)).toBeTruthy();
    // The list (below lg) and the reading pane (from lg) each carry it; CSS shows one.
    expect(screen.getAllByText('No messages yet').length).toBeGreaterThan(0);
    expect(screen.queryByText('Your inbox is ready')).toBeNull();
  });

  it('does not send the reader to setup when this deployment cannot send at all', async () => {
    applyInboxHealthBody = {
      health: {
        status: 'degraded',
        active: false,
        address: 'me@careers.test',
        checks: {
          outboundSender: false,
          inboundDomain: true,
          mx: true,
          webhookSignature: false,
          forwarding: false,
        },
      },
    };
    render(<MailThreadsPanel />);
    fireEvent.click(await screen.findByText('Backend Engineer'));
    // The composer says why Send waits; writing still works as a draft.
    expect(await screen.findByText(/Sending mail isn’t available right now/)).toBeTruthy();
    const reply = screen.getByLabelText('Reply body');
    fireEvent.change(reply, { target: { value: 'Thanks!' } });
    expect((screen.getByRole('button', { name: /Send reply/ }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    fireEvent.keyDown(reply, { key: 'Enter', metaKey: true });
    expect(calls.some((c) => c.url.includes('/reply'))).toBe(false);
    expect(screen.queryByRole('link', { name: 'Finish setup' })).toBeNull();
  });

  it('points a reply at setup when the apply address is not ready yet', async () => {
    applyInboxHealthBody = {
      health: {
        status: 'unavailable',
        active: false,
        checks: {
          outboundSender: true,
          inboundDomain: true,
          mx: true,
          webhookSignature: true,
          forwarding: false,
        },
      },
    };
    render(<MailThreadsPanel />);
    fireEvent.click(await screen.findByText('Backend Engineer'));
    expect(
      (await screen.findByRole('link', { name: 'Finish setting it up' })).getAttribute('href'),
    ).toBe('/jobs/apply/profile');
  });

  it('opens and replies to a first-party employer conversation', async () => {
    threadsBody = { threads: [], total: 0, limit: 30, offset: 0, unread: 0 };
    firstPartyListBody = {
      threads: [firstPartyThread()],
      total: 1,
      unread: 1,
      limit: 30,
      offset: 0,
    };
    firstPartyDetailBody = {
      thread: {
        ...firstPartyThread({ unreadCount: 0 }),
        messages: [firstPartyMessage()],
      },
    };
    firstPartyReplyBody = {
      message: firstPartyMessage({
        id: 'fp-message-2',
        direction: 'candidate',
        body: 'Tuesday works.',
        deliveryStatus: 'sent',
      }),
      created: true,
    };

    render(<MailThreadsPanel />);
    fireEvent.click(await screen.findByText('Your Product Engineer application'));
    expect(await screen.findByText('We would like to schedule a call.')).toBeTruthy();
    fireEvent.change(await screen.findByLabelText('Reply body'), {
      target: { value: 'Tuesday works.' },
    });
    fireEvent.click(screen.getByText('Send reply'));

    await waitFor(() => {
      const call = calls.find((item) =>
        item.url.endsWith('/api/jobs/applications/app-1/messages/reply'),
      );
      expect(call?.method).toBe('POST');
      expect(JSON.parse(call?.body ?? '{}')).toMatchObject({
        body: 'Tuesday works.',
        idempotencyKey: expect.any(String),
      });
    });
    expect((await screen.findAllByText('Tuesday works.')).length).toBeGreaterThan(0);
  });

  it('preserves a first-party conversation deep link', async () => {
    failedMailThreadIds.add('fp-deep');
    firstPartyDetailBody = {
      thread: {
        ...firstPartyThread({ id: 'fp-deep', unreadCount: 0 }),
        messages: [firstPartyMessage({ threadId: 'fp-deep' })],
      },
    };
    const onOpened = vi.fn();

    render(<MailThreadsPanel initialThreadId="fp-deep" onOpened={onOpened} />);

    expect(await screen.findByText('Linear Labs · Product Engineer')).toBeTruthy();
    expect(onOpened).toHaveBeenCalled();
    expect(
      calls.some((item) => item.url.endsWith('/api/jobs/first-party/messages/fp-deep/read')),
    ).toBe(true);
  });

  it('keeps a failed conversation deep link available for retry', async () => {
    failedMailThreadIds.add('missing-thread');
    failedFirstPartyThreadIds.add('missing-thread');
    const onOpened = vi.fn();

    render(<MailThreadsPanel initialThreadId="missing-thread" onOpened={onOpened} />);

    await waitFor(() =>
      expect(
        calls.some((item) => item.url.endsWith('/api/jobs/first-party/messages/missing-thread')),
      ).toBe(true),
    );
    expect(onOpened).not.toHaveBeenCalled();
  });

  it('shows application updates without duplicating linked apply-mail notifications', async () => {
    inboxBody = {
      notifications: [
        {
          id: 10,
          kind: 'stage_change',
          title: 'Application moved to interview',
          body: 'Your application is now in Interview.',
          jobId: 'job-10',
          createdAt: '2026-01-03T00:00:00Z',
        },
        {
          id: 11,
          kind: 'email_reply',
          title: 'Duplicate mail notification',
          body: 'mail-thread:t1\nA recruiter replied.',
          createdAt: '2026-01-03T00:00:00Z',
        },
      ],
      unread: 2,
    };
    const onOpenJob = vi.fn();

    render(<MailThreadsPanel onOpenJob={onOpenJob} />);
    fireEvent.click(await screen.findByText('Application moved to interview'));
    expect(
      (await screen.findAllByText('Your application is now in Interview.')).length,
    ).toBeGreaterThan(0);
    expect(screen.queryByText('Duplicate mail notification')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'View job' }));
    expect(onOpenJob).toHaveBeenCalledWith('job-10');
    await waitFor(() =>
      expect(
        calls.some(
          (item) => item.method === 'POST' && item.url.endsWith('/api/jobs/inbox/10/read'),
        ),
      ).toBe(true),
    );
  });

  it('opens an application update while a mail thread is still loading', async () => {
    inboxBody = {
      notifications: [
        {
          id: 12,
          kind: 'stage_change',
          title: 'Application moved to offer',
          body: 'Your application is now in Offer.',
          jobId: 'job-12',
          createdAt: '2026-01-03T00:00:00Z',
        },
      ],
      unread: 1,
    };
    let resolveThread!: (value: unknown) => void;
    pendingMailThread = new Promise((resolve) => {
      resolveThread = resolve;
    });
    const onOpenJob = vi.fn();

    render(<MailThreadsPanel onOpenJob={onOpenJob} />);
    fireEvent.click(await screen.findByText('Backend Engineer'));
    await waitFor(() =>
      expect(calls.some((c) => c.method === 'GET' && c.url.endsWith('/mail/threads/t1'))).toBe(
        true,
      ),
    );

    fireEvent.click(screen.getByText('Application moved to offer'));
    await act(async () => resolveThread(threadBody));

    // The mail request's finally can no longer own the spinner, so the update
    // has to clear it — otherwise the detail pane spins forever.
    expect(await screen.findByRole('button', { name: 'View job' })).toBeTruthy();
    expect(calls.some((c) => c.method === 'POST' && c.url.endsWith('/mail/threads/t1/read'))).toBe(
      false,
    );
    fireEvent.click(screen.getByRole('button', { name: 'View job' }));
    expect(onOpenJob).toHaveBeenCalledWith('job-12');
  });

  it('keeps account-level forwarding status out of each conversation', async () => {
    render(<MailThreadsPanel />);
    fireEvent.click(await screen.findByText('Backend Engineer'));
    expect(await screen.findByLabelText('Reply body')).toBeTruthy();
    expect(screen.queryByText(/forwarding active|Forwarding unavailable/i)).toBeNull();
    expect(screen.queryByText(/Sending mail isn’t available/)).toBeNull();
  });

  it('swaps the list for the reading pane on narrow screens, with a way back', async () => {
    render(<MailThreadsPanel />);
    fireEvent.click(await screen.findByText('Backend Engineer'));
    await screen.findByText(/interview you/);
    const list = screen.getByRole('region', { name: 'Inbox items' });
    const pane = screen.getByRole('region', { name: 'Reading pane' });
    expect(list.hasAttribute('data-narrow-hidden')).toBe(true);
    expect(pane.hasAttribute('data-narrow-hidden')).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: 'Back to inbox' }));
    expect(await screen.findByText('Select a conversation')).toBeTruthy();
    expect(list.hasAttribute('data-narrow-hidden')).toBe(false);
    expect(pane.hasAttribute('data-narrow-hidden')).toBe(true);
    expect(screen.queryByRole('button', { name: 'Back to inbox' })).toBeNull();
  });

  it('keeps the list and its filters when a label filter fails', async () => {
    labelFilterFail = true;
    countsBody = { ...(countsBody as object), labels: { interview: 1 } };
    render(<MailThreadsPanel />);
    await screen.findByText('Backend Engineer');
    await pickCategory('Interview invite');

    expect(await screen.findByText('Some inbox items could not load.')).toBeTruthy();
    expect(screen.queryByText('Could not load your inbox')).toBeNull();
    // The filter's trigger names the current tag, and its popover marks it pressed.
    const trigger = await tagTrigger();
    expect(trigger.getAttribute('aria-label')).toContain('Interview invite');
    fireEvent.click(trigger);
    const pop = await screen.findByRole('dialog', { name: 'Filter by tag' });
    expect(
      within(pop)
        .getByRole('button', { name: /^Interview invite/ })
        .getAttribute('aria-pressed'),
    ).toBe('true');
    fireEvent.click(within(pop).getByRole('button', { name: 'Clear tag filter' }));
    await waitFor(() => expect(listCalls().at(-1)?.url).not.toContain('label='));
  });

  it('shows plain message headers and links the thread to its job', async () => {
    threadsBody = {
      threads: [thread({ jobId: 'job-7' })],
      total: 1,
      limit: 30,
      offset: 0,
      unread: 2,
    };
    threadBody = {
      thread: thread({ unreadCount: 0, jobId: 'job-7' }),
      messages: [message(), message({ id: 2, direction: 'outbound', bodyText: 'Thanks!' })],
    };
    const onOpenJob = vi.fn();
    render(<MailThreadsPanel onOpenJob={onOpenJob} />);
    fireEvent.click(await screen.findByText('Backend Engineer'));
    await screen.findByText('Thanks!');
    expect(screen.queryByText(/\b(inbound|outbound)\b/)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'View job' }));
    expect(onOpenJob).toHaveBeenCalledWith('job-7');
    expect(screen.queryByText('View Application')).toBeNull();
  });

  it('names an employer reply’s delivery state in words', async () => {
    threadsBody = { threads: [], total: 0, limit: 30, offset: 0, unread: 0 };
    firstPartyListBody = {
      threads: [firstPartyThread()],
      total: 1,
      unread: 0,
      limit: 30,
      offset: 0,
    };
    firstPartyDetailBody = {
      thread: {
        ...firstPartyThread({ unreadCount: 0 }),
        messages: [
          firstPartyMessage({
            id: 'm2',
            direction: 'candidate',
            body: 'On it.',
            deliveryStatus: 'queued',
          }),
        ],
      },
    };
    render(<MailThreadsPanel />);
    fireEvent.click(await screen.findByText('Your Product Engineer application'));
    expect(await screen.findByText(/^Sending… ·/)).toBeTruthy();
    expect(screen.queryByText(/queued/)).toBeNull();
  });

  it('offers a 1-click OTP copy chip when a message contains a verification code', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    threadsBody = {
      threads: [thread({ subject: 'Your Greenhouse verification code' })],
      total: 1,
      limit: 30,
      offset: 0,
      unread: 1,
    };
    threadBody = {
      thread: thread({ unreadCount: 0, subject: 'Your Greenhouse verification code' }),
      messages: [
        message({
          bodyText: 'Enter this verification code: 482910 to finish your application for 2026.',
        }),
      ],
    };

    render(<MailThreadsPanel />);
    fireEvent.click(await screen.findByText('Your Greenhouse verification code'));
    const copyBtn = await screen.findByRole('button', { name: 'Copy verification code 482910' });
    fireEvent.click(copyBtn);
    expect(writeText).toHaveBeenCalledWith('482910');
    expect(await screen.findByText('Copied 482910')).toBeTruthy();
  });

  describe('folders, bulk actions, and the new reading-pane tools', () => {
    const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();

    it('opens each folder with its own list request', async () => {
      render(<MailThreadsPanel />);
      await screen.findByText('Backend Engineer');
      for (const [name, folder] of [
        ['Starred', 'starred'],
        ['Snoozed', 'snoozed'],
        ['Waiting on reply', 'awaiting'],
        ['Sent', 'sent'],
        ['Trash', 'trash'],
      ] as const) {
        openFolder(name);
        await waitFor(() => expect(listCalls().at(-1)?.url).toContain(`folder=${folder}`));
      }
      openFolder('Inbox');
      await waitFor(() => expect(listCalls().at(-1)?.url).not.toContain('folder='));
    });

    it('stars a conversation from its row', async () => {
      render(<MailThreadsPanel />);
      const star = await screen.findByRole('button', { name: 'Star Backend Engineer' });
      fireEvent.click(star);
      await waitFor(() =>
        expect(
          calls.find((c) => c.method === 'POST' && c.url.endsWith('/mail/threads/t1/star'))?.body,
        ).toBe(JSON.stringify({ starred: true })),
      );
      expect(
        screen
          .getByRole('button', { name: 'Unstar Backend Engineer' })
          .getAttribute('aria-pressed'),
      ).toBe('true');
    });

    it('archives selected conversations in one bulk request', async () => {
      threadsBody = {
        threads: [thread(), thread({ id: 't2', subject: 'Frontend Engineer', unreadCount: 0 })],
        total: 2,
        limit: 30,
        offset: 0,
        unread: 2,
      };
      render(<MailThreadsPanel />);
      await screen.findByText('Frontend Engineer');
      fireEvent.click(screen.getByLabelText(/^Select .*: Backend Engineer/));
      fireEvent.click(screen.getByLabelText(/^Select .*: Frontend Engineer/));
      const bar = screen.getByRole('toolbar', { name: 'Selected conversations' });
      expect(within(bar).getByText('2 selected')).toBeTruthy();
      fireEvent.click(within(bar).getByRole('button', { name: 'Archive selected' }));
      await waitFor(() =>
        expect(calls.find((c) => c.url.endsWith('/mail/threads/bulk'))?.body).toBe(
          JSON.stringify({ ids: ['t1', 't2'], action: 'archive' }),
        ),
      );
      await waitFor(() =>
        expect(screen.queryByRole('toolbar', { name: 'Selected conversations' })).toBeNull(),
      );
    });

    it('turns search operators into list filters', async () => {
      render(<MailThreadsPanel />);
      await screen.findByText('Backend Engineer');
      fireEvent.change(screen.getByLabelText('Search inbox'), {
        target: { value: 'from:priya tag:interview is:starred acme' },
      });
      await waitFor(() => {
        const url = new URL(listCalls().at(-1)?.url ?? '', 'http://x');
        expect(url.searchParams.get('from')).toBe('priya');
        expect(url.searchParams.get('label')).toBe('interview');
        expect(url.searchParams.get('folder')).toBe('starred');
        expect(url.searchParams.get('q')).toBe('acme');
      });
    });

    it('moves with J and archives with E', async () => {
      threadsBody = {
        threads: [thread(), thread({ id: 't2', subject: 'Frontend Engineer' })],
        total: 2,
        limit: 30,
        offset: 0,
        unread: 2,
      };
      render(<MailThreadsPanel />);
      await screen.findByText('Frontend Engineer');
      fireEvent.keyDown(window, { key: 'j' });
      await screen.findByText(/interview you/);
      fireEvent.keyDown(window, { key: 'e' });
      await waitFor(() =>
        expect(
          calls.some((c) => c.method === 'POST' && c.url.endsWith('/mail/threads/t1/archive')),
        ).toBe(true),
      );
    });

    it('keeps a reply draft per conversation and marks it in the list', async () => {
      threadsBody = {
        threads: [thread(), thread({ id: 't2', subject: 'Frontend Engineer', unreadCount: 0 })],
        total: 2,
        limit: 30,
        offset: 0,
        unread: 2,
      };
      mailThreadBodies = {
        t2: {
          thread: thread({ id: 't2', subject: 'Frontend Engineer' }),
          messages: [message({ id: 9, threadId: 't2', bodyText: 'This is thread B.' })],
        },
      };
      render(<MailThreadsPanel />);
      fireEvent.click(await screen.findByText('Backend Engineer'));
      await screen.findByText(/interview you/);
      fireEvent.change(screen.getByLabelText('Reply body'), {
        target: { value: 'Half-written reply' },
      });
      fireEvent.click(screen.getByText('Frontend Engineer'));
      await screen.findByText('This is thread B.');
      expect((screen.getByLabelText('Reply body') as HTMLTextAreaElement).value).toBe('');
      expect(
        within(screen.getByRole('region', { name: 'Inbox items' })).getByText('Draft'),
      ).toBeTruthy();
      fireEvent.click(screen.getByText('Backend Engineer'));
      await screen.findByText(/interview you/);
      expect((screen.getByLabelText('Reply body') as HTMLTextAreaElement).value).toBe(
        'Half-written reply',
      );
    });

    it('shows how long a sent mail has waited and offers a nudge', async () => {
      const waiting = thread({
        unreadCount: 0,
        lastDirection: 'outbound',
        lastMessageAt: daysAgo(7),
      });
      applyInboxHealthBody = {
        health: {
          status: 'active',
          active: true,
          name: 'Ahmed Amer',
          checks: { outboundSender: true, inboundDomain: true },
        },
      };
      threadsBody = { threads: [waiting], total: 1, limit: 30, offset: 0, unread: 0 };
      threadBody = {
        thread: waiting,
        messages: [
          message({
            id: 3,
            direction: 'outbound',
            bodyText: 'Checking in.',
            receivedAt: daysAgo(7),
          }),
        ],
      };
      render(<MailThreadsPanel />);
      expect(await screen.findByText('Waiting 7d')).toBeTruthy();
      fireEvent.click(screen.getByText('Backend Engineer'));
      fireEvent.click(await screen.findByRole('button', { name: 'Write a nudge' }));
      await waitFor(
        () =>
          expect((screen.getByLabelText('Reply body') as HTMLTextAreaElement).value).toContain(
            'following up on my message from 1 week ago',
          ),
        { timeout: 30_000 },
      );
    });

    it('moves the linked role through the pipeline from the conversation', async () => {
      const linked = thread({
        applicationId: 'app-1',
        jobId: 'job-1',
        jobTitle: 'Backend Engineer',
        jobCompany: 'Acme',
        applicationStatus: 'applied',
      });
      threadsBody = { threads: [linked], total: 1, limit: 30, offset: 0, unread: 2 };
      threadBody = { thread: { ...linked, unreadCount: 0 }, messages: [message()] };
      render(<MailThreadsPanel />);
      fireEvent.click((await screen.findAllByText('Backend Engineer'))[0]!);
      const stage = await screen.findByLabelText('Pipeline stage');
      fireEvent.change(stage, { target: { value: 'interviewing' } });
      await waitFor(() =>
        expect(
          calls.find((c) => c.method === 'PATCH' && c.url.endsWith('/api/jobs/applications/app-1'))
            ?.body,
        ).toBe(JSON.stringify({ status: 'interviewing' })),
      );
      expect(screen.getByRole('link', { name: /Open role/ }).getAttribute('href')).toBe(
        '/jobs/pipeline?app=app-1',
      );
    });

    it('suggests the role an unlinked conversation is about, and links it', async () => {
      applicationsBody = {
        applications: [
          {
            id: 'app-9',
            jobId: 'job-9',
            jobTitle: 'Backend Engineer',
            jobCompany: 'Acme',
            status: 'applied',
          },
        ],
        total: 1,
      };
      render(<MailThreadsPanel />);
      fireEvent.click(await screen.findByText('Backend Engineer'));
      fireEvent.click(await screen.findByRole('button', { name: 'Link to this role' }));
      await waitFor(() =>
        expect(calls.find((c) => c.url.endsWith('/mail/threads/t1/link'))?.body).toBe(
          JSON.stringify({ applicationId: 'app-9' }),
        ),
      );
    });

    it('folds the read middle of a long thread but keeps what arrived unread open', async () => {
      const read = '2026-01-02T00:00:00Z';
      threadBody = {
        thread: thread({ unreadCount: 0 }),
        messages: [
          message({ id: 1, bodyText: 'First note.', readAt: read }),
          message({ id: 2, bodyText: 'Second note.', readAt: read }),
          message({ id: 3, bodyText: 'Third note.', readAt: read }),
          message({ id: 4, bodyText: 'The new offer details.' }),
          message({ id: 5, bodyText: 'Fifth note.', readAt: read }),
          message({ id: 6, bodyText: 'Sixth note.', readAt: read }),
          message({ id: 7, bodyText: 'Seventh note.', readAt: read }),
          message({ id: 8, bodyText: 'Last note.', readAt: read }),
        ],
      };
      render(<MailThreadsPanel />);
      fireEvent.click(await screen.findByText('Backend Engineer'));
      expect(await screen.findByText('The new offer details.')).toBeTruthy();
      // Marking the thread read must not fold away the message the reader came for.
      await waitFor(() => expect(calls.some((c) => c.url.endsWith('/t1/read'))).toBe(true));
      expect(screen.getByText('The new offer details.')).toBeTruthy();
      const pills = screen.getAllByRole('button', { name: 'Show 2 older messages' });
      expect(pills).toHaveLength(2);
      expect(screen.queryByText('Second note.')).toBeNull();
      fireEvent.click(pills[0]!);
      expect(screen.getByText('Second note.')).toBeTruthy();
      expect(screen.queryByText('Fifth note.')).toBeNull();
    });

    it.each([
      ['Star selected', 'starred', 'unstar'],
      ['Archive selected', 'archived', 'unarchive'],
    ])('undoes %s only for threads that changed', async (button, flag, undo) => {
      threadsBody = {
        threads: [
          thread({ [flag]: true }),
          thread({ id: 't2', subject: 'Frontend Engineer', unreadCount: 0 }),
        ],
        total: 2,
        limit: 30,
        offset: 0,
        unread: 2,
      };
      testingRender(
        <RuntimeProvider runtime={runtime}>
          <MemoryRouter>
            <ToastProvider>
              <MailThreadsPanel />
            </ToastProvider>
          </MemoryRouter>
        </RuntimeProvider>,
      );
      await screen.findByText('Frontend Engineer');
      fireEvent.click(screen.getByLabelText(/^Select .*: Backend Engineer/));
      fireEvent.click(screen.getByLabelText(/^Select .*: Frontend Engineer/));
      fireEvent.click(screen.getByRole('button', { name: button }));
      fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
      await waitFor(() =>
        expect(calls.filter((c) => c.url.endsWith('/mail/threads/bulk')).at(-1)?.body).toBe(
          JSON.stringify({ ids: ['t2'], action: undo }),
        ),
      );
    });

    it('clears a search that matched nothing from the empty list', async () => {
      render(<MailThreadsPanel />);
      await screen.findByText('Backend Engineer');
      threadsBody = { threads: [], total: 0, limit: 30, offset: 0, unread: 0 };
      const search = screen.getByLabelText('Search inbox') as HTMLInputElement;
      fireEvent.change(search, { target: { value: 'zzz' } });
      fireEvent.click(await screen.findByRole('button', { name: 'Clear search' }));
      expect(search.value).toBe('');
      expect(document.activeElement).toBe(search);
    });

    it('Undo send puts the reply back, keeps newer writing, and focuses the box', async () => {
      setUndoSeconds(5);
      render(<MailThreadsPanel />);
      fireEvent.click(await screen.findByText('Backend Engineer'));
      const box = (await screen.findByLabelText('Reply body')) as HTMLTextAreaElement;
      fireEvent.change(box, { target: { value: 'Thursday works.' } });
      fireEvent.click(screen.getByText('Send reply'));
      expect(box.value).toBe('');
      fireEvent.change(box, { target: { value: 'Also, Friday?' } });
      act(() => {
        undoMailSend(outboxSnapshot(runtime)[0]!.id, runtime);
      });
      await waitFor(() => expect(box.value).toBe('Thursday works.\n\nAlso, Friday?'));
      expect(document.activeElement).toBe(box);
      expect(calls.some((c) => c.url.endsWith('/mail/threads/t1/reply'))).toBe(false);
    });

    it('restores from Trash or deletes forever after a confirm', async () => {
      const trashed = thread({ deleted: true, unreadCount: 0 });
      render(<MailThreadsPanel />);
      await screen.findByText('Backend Engineer');
      threadsBody = { threads: [trashed], total: 1, limit: 30, offset: 0, unread: 0 };
      threadBody = { thread: trashed, messages: [message()] };
      openFolder('Trash');
      expect(screen.queryByText('Backend Engineer')).toBeNull();
      await waitFor(() => expect(listCalls().at(-1)?.url).toContain('folder=trash'));
      fireEvent.click(await screen.findByText('Backend Engineer'));
      expect(await screen.findByRole('button', { name: /Restore/ })).toBeTruthy();
      expect(screen.queryByLabelText('Reply body')).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: /Delete forever/ }));
      expect(calls.some((c) => c.url.endsWith('/purge'))).toBe(false);
      fireEvent.click(
        within(screen.getByRole('alert')).getByRole('button', { name: /Delete forever/ }),
      );
      await waitFor(() =>
        expect(
          calls.some((c) => c.method === 'POST' && c.url.endsWith('/mail/threads/t1/purge')),
        ).toBe(true),
      );
    });
  });
});

describe('MailThreadsPanel redesign pass', () => {
  it('names an update by where it came from, with its sentence as the preview', async () => {
    inboxBody = {
      notifications: [
        {
          id: 21,
          kind: 'interview_scheduled',
          title: 'Interview scheduled with Fabrikam',
          body: 'Thursday 10:00 CET',
          createdAt: '2026-01-03T00:00:00Z',
        },
      ],
      unread: 1,
    };
    render(<MailThreadsPanel />);
    const subject = await screen.findByText('Interview scheduled with Fabrikam');
    const row = subject.closest('.mx-row') as HTMLElement;
    // The sender column used to be the body's first line ("Thursday 10:00 CET").
    expect(within(row).getByText('Interviews')).toBeTruthy();
    expect(within(row).getByText(/Thursday 10:00 CET/)).toBeTruthy();
    expect(within(row).queryByText('Update')).toBeNull();
  });

  it('says how many messages a conversation holds, not a bare number', async () => {
    threadsBody = {
      threads: [thread({ messageCount: 7 })],
      total: 1,
      limit: 30,
      offset: 0,
      unread: 2,
    };
    render(<MailThreadsPanel />);
    expect(await screen.findByText('7 messages')).toBeTruthy();
  });

  it('opens exactly the category a "needs you" chip counts', async () => {
    countsBody = { ...(countsBody as object), labels: { interview: 2, offer: 1, recruiter: 4 } };
    render(<MailThreadsPanel />);
    await screen.findByText('Backend Engineer');
    // Recruiter mail is not an action category: no chip for it in the pane.
    const pane = screen.getByRole('region', { name: 'Reading pane' });
    expect(within(pane).queryByRole('button', { name: /recruiter/ })).toBeNull();
    fireEvent.click(within(pane).getByRole('button', { name: '2 interview invites' }));
    await waitFor(() => {
      const url = new URL(listCalls().at(-1)?.url ?? '', 'http://x');
      expect(url.searchParams.get('label')).toBe('interview');
      expect(url.searchParams.get('unread')).toBeNull();
    });
  });

  it('names the filtered role even when none of its mail is on the page', async () => {
    const appId = '11111111-2222-4333-8444-555555555555';
    threadsBody = { threads: [], total: 0, limit: 30, offset: 0, unread: 0 };
    const stub = globalThis.fetch as ReturnType<typeof vi.fn>;
    const base = stub.getMockImplementation()! as (
      url: string,
      init?: RequestInit,
    ) => Promise<unknown>;
    stub.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.endsWith(`/api/jobs/applications/${appId}`)) {
        calls.push({ url, method: 'GET' });
        return {
          ok: true,
          status: 200,
          json: async () => ({
            application: { id: appId, jobTitle: 'Data Engineer', jobCompany: 'Globex' },
          }),
        };
      }
      return base(url, init);
    });
    render(<MailThreadsPanel initialApplicationId={appId} />);
    expect(await screen.findByText('Data Engineer · Globex')).toBeTruthy();
    expect(screen.queryByText('This role')).toBeNull();
    const list = screen.getByRole('region', { name: 'Inbox items' });
    const showAll = await within(list).findByRole('button', { name: 'Show all roles' });
    expect(within(list).getByRole('status').textContent).toContain('No mail about this role');
    fireEvent.click(showAll);
    await waitFor(() => expect(screen.queryByText('Data Engineer · Globex')).toBeNull());
  });

  it('requires a fresh confirmation when the selected trash changes', async () => {
    threadsBody = {
      threads: [thread({ deleted: true }), thread({ id: 't2', subject: 'Other', deleted: true })],
      total: 2,
      limit: 30,
      offset: 0,
      unread: 0,
    };
    render(<MailThreadsPanel initialFolder="trash" />);
    fireEvent.click(await screen.findByLabelText(/^Select .*: Backend Engineer/));
    fireEvent.click(screen.getByRole('button', { name: 'Delete selected forever' }));
    expect(screen.getByRole('button', { name: 'Delete 1 forever' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Clear selection' }));
    fireEvent.click(screen.getByLabelText(/^Select .*: Other/));
    expect(screen.queryByRole('button', { name: 'Delete 1 forever' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Delete selected forever' }));
    fireEvent.click(screen.getByLabelText(/^Select .*: Backend Engineer/));
    expect(screen.getByRole('button', { name: 'Delete selected forever' })).toBeTruthy();
    expect(calls.some((c) => c.url.endsWith('/mail/threads/bulk'))).toBe(false);
  });

  it('lets a bulk "delete forever" be taken back before it runs', async () => {
    const trashed = thread({ deleted: true, unreadCount: 0 });
    render(<MailThreadsPanel initialFolder="trash" />);
    threadsBody = { threads: [trashed], total: 1, limit: 30, offset: 0, unread: 0 };
    await screen.findByText('Backend Engineer');
    fireEvent.click(screen.getByLabelText(/^Select .*: Backend Engineer/));
    const bulk = screen.getByRole('toolbar', { name: 'Selected conversations' });
    expect(within(bulk).getByRole('checkbox', { name: 'Select all on this page' })).toBeTruthy();
    expect(
      within(bulk).getByRole('group', { name: 'Actions for selected conversations' }),
    ).toBeTruthy();
    const bar = screen.getByRole('toolbar', { name: 'Selected conversations' });
    fireEvent.click(within(bar).getByRole('button', { name: 'Delete selected forever' }));
    fireEvent.click(within(bar).getByRole('button', { name: 'Keep' }));
    expect(within(bar).getByRole('button', { name: 'Delete selected forever' })).toBeTruthy();
    expect(calls.some((c) => c.url.endsWith('/mail/threads/bulk'))).toBe(false);
  });

  it('folds a forwarded copy to one line instead of showing it as a reply', async () => {
    threadBody = {
      thread: thread({ unreadCount: 0 }),
      messages: [
        message(),
        message({
          id: 9,
          direction: 'outbound',
          fromAddress: 'me@careers.test',
          toAddresses: ['me@personal.test'],
          bodyText:
            'FYI\n\n---------- Forwarded message ----------\nWe would like to interview you.',
          receivedAt: '2026-01-02T00:00:00Z',
          forwardOf: 1,
        }),
      ],
    };
    render(<MailThreadsPanel />);
    fireEvent.click(await screen.findByText('Backend Engineer'));
    expect(await screen.findByText('Forwarded to me@personal.test')).toBeTruthy();
    expect(screen.queryByText(/---------- Forwarded message/)).toBeNull();
  });

  it('lets a reply go when health is down for reasons setup cannot fix', async () => {
    // Enabled inbox with an address, but a cached MX timeout makes it inactive.
    applyInboxHealthBody = {
      health: {
        status: 'degraded',
        active: false,
        address: 'me@careers.test',
        checks: {
          outboundSender: true,
          inboundDomain: true,
          mx: false,
          webhookSignature: true,
          forwarding: true,
        },
      },
    };
    render(<MailThreadsPanel />);
    fireEvent.click(await screen.findByText('Backend Engineer'));
    const reply = await screen.findByLabelText('Reply body');
    await waitFor(() =>
      expect(calls.some((c) => c.url.includes('/apply-inbox/health'))).toBe(true),
    );
    fireEvent.change(reply, { target: { value: 'Thanks!' } });
    expect(screen.queryByRole('link', { name: 'Finish setting it up' })).toBeNull();
    expect((screen.getByRole('button', { name: /Send reply/ }) as HTMLButtonElement).disabled).toBe(
      false,
    );
    fireEvent.click(screen.getByRole('button', { name: /Send reply/ }));
    await waitFor(() =>
      expect(
        calls.some((c) => c.method === 'POST' && c.url.endsWith('/mail/threads/t1/reply')),
      ).toBe(true),
    );
  });

  it('keeps each forwarded copy on its own line beside folded messages', async () => {
    const forward = (id: number, at: string) =>
      message({
        id,
        direction: 'outbound',
        fromAddress: 'me@careers.test',
        toAddresses: ['me@personal.test'],
        bodyText: 'Forwarded body',
        receivedAt: at,
        forwardOf: 1,
      });
    threadBody = {
      thread: thread({ unreadCount: 0 }),
      messages: [
        message({ readAt: '2026-01-01T00:00:00Z' }),
        message({
          id: 2,
          bodyText: 'Second.',
          readAt: '2026-01-01T00:00:00Z',
          receivedAt: '2026-01-01T01:00:00Z',
        }),
        message({
          id: 3,
          bodyText: 'Third.',
          readAt: '2026-01-01T00:00:00Z',
          receivedAt: '2026-01-01T02:00:00Z',
        }),
        forward(4, '2026-01-01T03:00:00Z'),
        forward(5, '2026-01-01T04:00:00Z'),
        message({
          id: 6,
          bodyText: 'Sixth.',
          readAt: '2026-01-01T00:00:00Z',
          receivedAt: '2026-01-01T05:00:00Z',
        }),
        message({
          id: 7,
          bodyText: 'Seventh.',
          readAt: '2026-01-01T00:00:00Z',
          receivedAt: '2026-01-01T06:00:00Z',
        }),
      ],
    };
    render(<MailThreadsPanel />);
    fireEvent.click(await screen.findByText('Backend Engineer'));
    await screen.findByText('Seventh.');
    // Two forwards in a row stay two "Forwarded to …" lines, not one fold.
    expect(screen.getAllByText('Forwarded to me@personal.test')).toHaveLength(2);
    // The folded middle (messages 2–3) is its own run.
    expect(screen.getByRole('button', { name: 'Show 2 older messages' })).toBeTruthy();
  });

  it('keeps the purpose line, not "All caught up", until the inbox has loaded', async () => {
    let release!: () => void;
    pendingFirstPartyPage = null;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const stub = globalThis.fetch as ReturnType<typeof vi.fn>;
    const base = stub.getMockImplementation()! as (
      url: string,
      init?: RequestInit,
    ) => Promise<unknown>;
    stub.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.includes('/mail/threads?')) await gate;
      return base(url, init);
    });
    threadsBody = { threads: [], total: 0, limit: 30, offset: 0, unread: 0 };
    render(<MailThreadsPanel />);
    await waitFor(() => expect(calls.some((c) => c.url.includes('/mail/counts'))).toBe(true));
    expect(screen.queryByText('All caught up')).toBeNull();
    await act(async () => release());
  });

  it('displays outbound bounce status and delivery error telemetry in the thread view', async () => {
    threadBody = {
      thread: thread({ unreadCount: 0 }),
      messages: [
        message({
          id: 9,
          direction: 'outbound',
          fromAddress: 'me@careers.test',
          toAddresses: ['bounced@acme.test'],
          bodyText: 'Following up on my application.',
          deliveryStatus: 'bounced',
          deliveryError: '550 5.1.1 The email account does not exist.',
          readAt: '2026-01-01T00:00:00Z',
        }),
      ],
    };
    render(<MailThreadsPanel />);
    fireEvent.click(await screen.findByText('Backend Engineer'));
    await screen.findByText('Following up on my application.');
    expect(
      screen.getByText(/Bounced: 550 5\.1\.1 The email account does not exist\./),
    ).toBeTruthy();
  });
});
