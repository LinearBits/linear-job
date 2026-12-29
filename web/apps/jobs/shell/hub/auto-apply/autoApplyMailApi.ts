import { apiRequestOrThrow } from '@jobs/platform/api/platformClient';
import { isLocalId } from '@jobs/lib/persistence/localId';
import { notifyMailChange } from '../shared/mailSignal';
import type {
  EmailMessage,
  EmailThread,
  InterviewEvent,
  JobsNotification,
  MailFolder,
} from '@jobs/lib/types/jobTypes';

async function request<T>(path: string, init: RequestInit = {}): Promise<T | null> {
  return apiRequestOrThrow<T | null>(path, init);
}

export async function listMailThreads(
  opts: {
    q?: string;
    label?: string;
    limit?: number;
    offset?: number;
    folder?: MailFolder;
    unread?: boolean;
    application?: string;
    from?: string;
    signal?: AbortSignal;
  } = {},
): Promise<{ threads: EmailThread[]; total: number; unread: number }> {
  const qs = new URLSearchParams();
  if (opts.q) qs.set('q', opts.q);
  if (opts.label) qs.set('label', opts.label);
  if (opts.folder && opts.folder !== 'inbox') qs.set('folder', opts.folder);
  if (opts.unread) qs.set('unread', '1');
  if (opts.application) qs.set('application', opts.application);
  if (opts.from) qs.set('from', opts.from);
  if (opts.limit != null) qs.set('limit', String(opts.limit));
  if (opts.offset) qs.set('offset', String(opts.offset));
  const suffix = qs.size > 0 ? `?${qs}` : '';
  const res = await request<{ threads: EmailThread[]; total: number; unread: number }>(
    `/api/jobs/mail/threads${suffix}`,
    opts.signal ? { signal: opts.signal } : {},
  );
  return { threads: res?.threads ?? [], total: res?.total ?? 0, unread: res?.unread ?? 0 };
}

export async function replyMailThread(id: string, body: string): Promise<EmailMessage> {
  const res = await request<{ message: EmailMessage }>(
    `/api/jobs/mail/threads/${encodeURIComponent(id)}/reply`,
    {
      method: 'POST',
      body: JSON.stringify({ body }),
    },
  );
  if (!res) throw new Error('Reply failed');
  notifyMailChange({ kind: 'reply', threadId: id });
  return res.message;
}

export async function sendMail(payload: {
  to: string;
  subject: string;
  body: string;
  jobId?: string;
  applicationId?: string;
}): Promise<{ thread: EmailThread; message: EmailMessage }> {
  const res = await request<{ thread: EmailThread; message: EmailMessage }>('/api/jobs/mail/send', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  if (!res) throw new Error('Send failed');
  notifyMailChange({ kind: 'reply', threadId: res.thread.id });
  return res;
}

export async function markMailThreadRead(id: string): Promise<number> {
  const res = await request<{ updated: number }>(
    `/api/jobs/mail/threads/${encodeURIComponent(id)}/read`,
    {
      method: 'POST',
    },
  );
  if (res?.updated) notifyMailChange({ kind: 'counts' });
  return res?.updated ?? 0;
}

export async function markAllMailRead(): Promise<number> {
  const res = await request<{ updated: number }>('/api/jobs/mail/read-all', { method: 'POST' });
  if (res?.updated) notifyMailChange({ kind: 'counts' });
  return res?.updated ?? 0;
}

export async function getMailThread(
  id: string,
): Promise<{ thread: EmailThread; messages: EmailMessage[] }> {
  const res = await request<{ thread: EmailThread; messages: EmailMessage[] }>(
    `/api/jobs/mail/threads/${encodeURIComponent(id)}`,
  );
  if (!res) throw new Error('Thread not found');
  return res;
}

export interface FirstPartyMessageThread {
  id: string;
  applicationId: string;
  organizationId: string;
  organizationName: string;
  catalogJobId?: string;
  jobTitle: string;
  subject: string;
  lastMessage: string;
  lastMessageAt: string;
  unreadCount: number;
}

export interface FirstPartyMessage {
  id: string;
  threadId: string;
  senderProfileId?: string;
  direction: 'employer' | 'candidate';
  body: string;
  deliveryStatus: string;
  providerId?: string;
  readAt?: string;
  createdAt: string;
}

export async function listFirstPartyMessageThreads(
  opts: { q?: string; limit?: number; offset?: number } = {},
): Promise<{
  threads: FirstPartyMessageThread[];
  total: number;
  unread: number;
  limit: number;
  offset: number;
}> {
  const qs = new URLSearchParams();
  if (opts.q) qs.set('q', opts.q);
  if (opts.limit != null) qs.set('limit', String(opts.limit));
  if (opts.offset) qs.set('offset', String(opts.offset));
  const suffix = qs.size > 0 ? `?${qs}` : '';
  const res = await request<{
    threads: FirstPartyMessageThread[];
    total: number;
    unread: number;
    limit: number;
    offset: number;
  }>(`/api/jobs/first-party/messages${suffix}`);
  return {
    threads: res?.threads ?? [],
    total: res?.total ?? 0,
    unread: res?.unread ?? 0,
    limit: res?.limit ?? opts.limit ?? 30,
    offset: res?.offset ?? opts.offset ?? 0,
  };
}

export async function getFirstPartyMessageThread(id: string): Promise<{
  thread: FirstPartyMessageThread & { messages: FirstPartyMessage[] };
}> {
  const res = await request<{
    thread: FirstPartyMessageThread & { messages: FirstPartyMessage[] };
  }>(`/api/jobs/first-party/messages/${encodeURIComponent(id)}`);
  if (!res) throw new Error('Conversation not found');
  return res;
}

export async function markFirstPartyMessageThreadRead(id: string): Promise<number> {
  const res = await request<{ updated: number }>(
    `/api/jobs/first-party/messages/${encodeURIComponent(id)}/read`,
    { method: 'POST' },
  );
  return res?.updated ?? 0;
}

export async function markAllFirstPartyMessageThreadsRead(): Promise<number> {
  let offset = 0;
  let total: number;
  let updated = 0;
  do {
    const page = await listFirstPartyMessageThreads({ limit: 100, offset });
    total = page.total;
    const results = await Promise.allSettled(
      page.threads
        .filter((thread) => thread.unreadCount > 0)
        .map((thread) => markFirstPartyMessageThreadRead(thread.id)),
    );
    if (results.some((result) => result.status === 'rejected')) {
      throw new Error('Some employer conversations could not be marked read');
    }
    updated += results.reduce(
      (sum, result) => sum + (result.status === 'fulfilled' ? result.value : 0),
      0,
    );
    if (page.threads.length === 0) break;
    offset += page.threads.length;
  } while (offset < total);
  return updated;
}

export async function replyFirstPartyApplication(
  applicationId: string,
  body: string,
  idempotencyKey: string,
): Promise<{ message: FirstPartyMessage; created: boolean }> {
  if (isLocalId(applicationId)) throw new Error('not found');
  const res = await request<{ message: FirstPartyMessage; created: boolean }>(
    `/api/jobs/applications/${encodeURIComponent(applicationId)}/messages/reply`,
    {
      method: 'POST',
      headers: { 'Idempotency-Key': idempotencyKey },
      body: JSON.stringify({ body, idempotencyKey }),
    },
  );
  if (!res) throw new Error('Reply failed');
  return res;
}

// --- Interview requests detected from apply mail ---

export async function listInterviewEvents(includeClosed = false): Promise<InterviewEvent[]> {
  const suffix = includeClosed ? '?includeClosed=true' : '';
  const res = await request<{ interviewEvents: InterviewEvent[] }>(
    `/api/jobs/interview-events${suffix}`,
  );
  if (!Array.isArray(res?.interviewEvents)) throw new Error('Interview requests are unavailable');
  return res.interviewEvents;
}

/** `reopen` puts a handled or dismissed event back: scheduled when it has a time, else awaiting a reply. */
export async function updateInterviewEvent(
  id: string,
  action: 'complete' | 'dismiss' | 'reopen' | 'schedule',
  slot?: { startsAt: string; timezone: string; expectedUpdatedAt: string },
): Promise<InterviewEvent> {
  const res = await request<{ interviewEvent: InterviewEvent }>(
    `/api/jobs/interview-events/${encodeURIComponent(id)}/${action}`,
    { method: 'POST', ...(slot ? { body: JSON.stringify(slot) } : {}) },
  );
  if (!res) throw new Error('Interview update failed');
  return res.interviewEvent;
}

// --- Inbox ---

export async function listInbox(
  opts: { q?: string; limit?: number; offset?: number; source?: 'updates' } = {},
): Promise<{
  notifications: JobsNotification[];
  unread: number;
  unreadUpdates: number | undefined;
  hasMore: boolean;
  offset: number;
}> {
  const qs = new URLSearchParams();
  if (opts.q) qs.set('q', opts.q);
  if (opts.limit != null) qs.set('limit', String(opts.limit));
  if (opts.offset) qs.set('offset', String(opts.offset));
  if (opts.source) qs.set('source', opts.source);
  const res = await request<{
    notifications: JobsNotification[];
    unread: number;
    unreadUpdates?: number;
    hasMore?: boolean;
    offset?: number;
  }>(`/api/jobs/inbox${qs.size > 0 ? `?${qs}` : ''}`);
  return {
    notifications: res?.notifications ?? [],
    unread: res?.unread ?? 0,
    unreadUpdates: res?.unreadUpdates,
    hasMore: res?.hasMore ?? false,
    offset: res?.offset ?? opts.offset ?? 0,
  };
}

export async function markInboxRead(id: number): Promise<void> {
  await request(`/api/jobs/inbox/${encodeURIComponent(String(id))}/read`, { method: 'POST' });
}

export async function markAllInboxRead(): Promise<void> {
  await request('/api/jobs/inbox/read-all', { method: 'POST' });
}

export interface CandidateInboxActivity {
  unread: number;
  /** Every notification up to this ID is in `unread`; 0 when there are none. */
  newestNotificationId: number;
}

export async function getCandidateInboxActivity(): Promise<CandidateInboxActivity> {
  // Read before the threads: a message is stored no later than its
  // notification, so the counts below cover every ID this read returned.
  const updates = await request<{
    notifications: JobsNotification[];
    unread: number;
    unreadUpdates?: number;
  }>('/api/jobs/inbox?limit=1');
  const [mail, firstParty] = await Promise.all([
    request<{ threads: EmailThread[]; total: number; unread: number }>(
      '/api/jobs/mail/threads?limit=1',
    ),
    request<{
      threads: FirstPartyMessageThread[];
      total: number;
      unread: number;
      limit: number;
      offset: number;
    }>('/api/jobs/first-party/messages?limit=1'),
  ]);
  if (!updates || !mail || !firstParty) throw new Error('Inbox activity is unavailable');
  const updateUnread =
    updates.unreadUpdates ??
    updates.notifications.filter(
      (notification) =>
        !(
          (notification.kind === 'email_reply' || notification.kind === 'interview_request') &&
          notification.body.split('\n').some((line) => line.trim().startsWith('mail-thread:'))
        ) && !notification.readAt,
    ).length;
  return {
    unread: updateUnread + mail.unread + firstParty.unread,
    newestNotificationId: updates.notifications[0]?.id ?? 0,
  };
}

export async function getCandidateInboxUnread(): Promise<number> {
  return (await getCandidateInboxActivity()).unread;
}
