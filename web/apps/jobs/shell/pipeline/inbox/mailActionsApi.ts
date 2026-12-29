import { apiRequestOrThrow } from '@jobs/platform/api/platformClient';
import type { EmailThread } from '@jobs/lib/types/jobTypes';
import { notifyMailChange } from '@jobs/shell/hub/shared/mailSignal';

/** Apply-inbox thread actions and personal-inbox forwarding settings. */

const THREADS = '/api/jobs/mail/threads';

function threadPath(id: string, action: string): string {
  return `${THREADS}/${encodeURIComponent(id)}/${action}`;
}

export async function archiveMailThread(id: string, archived = true): Promise<void> {
  await apiRequestOrThrow<null>(threadPath(id, 'archive'), {
    method: 'POST',
    body: JSON.stringify({ archived }),
  });
  notifyMailChange({ kind: 'move', threadId: id });
}

export async function deleteMailThread(id: string): Promise<void> {
  await apiRequestOrThrow<null>(threadPath(id, 'delete'), { method: 'POST' });
  notifyMailChange({ kind: 'move', threadId: id });
}

export async function restoreMailThread(id: string): Promise<void> {
  await apiRequestOrThrow<null>(threadPath(id, 'restore'), { method: 'POST' });
  notifyMailChange({ kind: 'move', threadId: id });
}

/** Attach the thread to one of your applications; an empty id detaches it. */
export async function linkMailThread(id: string, applicationId: string): Promise<EmailThread> {
  const out = await apiRequestOrThrow<{ thread: EmailThread }>(threadPath(id, 'link'), {
    method: 'POST',
    body: JSON.stringify({ applicationId }),
  });
  return out.thread;
}

/**
 * Tag the thread with one of the mail categories; an empty label clears the
 * tag so the classifier's category shows again. Returns what now shows.
 */
export async function labelMailThread(
  id: string,
  label: string,
): Promise<{ label: string; labelSource: 'user' | 'auto' | '' }> {
  return apiRequestOrThrow<{ label: string; labelSource: 'user' | 'auto' | '' }>(
    threadPath(id, 'label'),
    {
      method: 'POST',
      body: JSON.stringify({ label }),
    },
  );
}

/** Star (pin) or unstar a thread. */
export async function starMailThread(id: string, starred = true): Promise<void> {
  await apiRequestOrThrow<null>(threadPath(id, 'star'), {
    method: 'POST',
    body: JSON.stringify({ starred }),
  });
}

/** Hide the thread from the inbox until `until`; null wakes it now. */
export async function snoozeMailThread(id: string, until: Date | null): Promise<void> {
  await apiRequestOrThrow<null>(threadPath(id, 'snooze'), {
    method: 'POST',
    body: JSON.stringify({ until: until ? until.toISOString() : '' }),
  });
}

/** Flag the newest inbound message unread again; returns how many flipped. */
export async function markMailThreadUnread(id: string): Promise<number> {
  const out = await apiRequestOrThrow<{ updated: number } | null>(threadPath(id, 'unread'), {
    method: 'POST',
  });
  if (out?.updated) notifyMailChange({ kind: 'move', threadId: id });
  return out?.updated ?? 0;
}

/** Permanently remove a thread that is already in Trash. */
export async function purgeMailThread(id: string): Promise<void> {
  await apiRequestOrThrow<null>(threadPath(id, 'purge'), { method: 'POST' });
}

export type MailBulkAction =
  | 'archive'
  | 'unarchive'
  | 'delete'
  | 'restore'
  | 'read'
  | 'unread'
  | 'star'
  | 'unstar'
  | 'label'
  | 'purge';

/** One action over many threads (at most 200); returns how many changed. */
export async function bulkMailThreads(
  ids: string[],
  action: MailBulkAction,
  label?: string,
): Promise<number> {
  const out = await apiRequestOrThrow<{ updated: number } | null>(`${THREADS}/bulk`, {
    method: 'POST',
    body: JSON.stringify(label === undefined ? { ids, action } : { ids, action, label }),
  });
  if (out?.updated) notifyMailChange({ kind: 'counts' });
  return out?.updated ?? 0;
}

/** Thread counts per folder, unread inbox threads, and inbox threads per category. */
export interface MailCounts {
  inbox: number;
  unread: number;
  starred: number;
  snoozed: number;
  awaiting: number;
  sent: number;
  archived: number;
  trash: number;
  labels: Record<string, number>;
}

export const EMPTY_MAIL_COUNTS: MailCounts = {
  inbox: 0,
  unread: 0,
  starred: 0,
  snoozed: 0,
  awaiting: 0,
  sent: 0,
  archived: 0,
  trash: 0,
  labels: {},
};

export async function getMailCounts(signal?: AbortSignal): Promise<MailCounts> {
  const out = await apiRequestOrThrow<Partial<MailCounts> | null>(
    '/api/jobs/mail/counts',
    signal ? { signal } : {},
  );
  return { ...EMPTY_MAIL_COUNTS, ...(out ?? {}), labels: out?.labels ?? {} };
}

/** Mail activity for one application, for pipeline cards and the role sheet. */
export interface ApplicationMailSummary {
  applicationId: string;
  threads: number;
  unread: number;
  lastMessageAt: string;
  lastDirection: 'inbound' | 'outbound';
  latestThreadId: string;
}

export async function listApplicationMail(
  applicationIds?: string[],
  signal?: AbortSignal,
): Promise<ApplicationMailSummary[]> {
  const qs = applicationIds?.length
    ? `?ids=${applicationIds.map(encodeURIComponent).join(',')}`
    : '';
  const out = await apiRequestOrThrow<{ applications: ApplicationMailSummary[] } | null>(
    `/api/jobs/mail/applications${qs}`,
    signal ? { signal } : {},
  );
  return out?.applications ?? [];
}

export const MAX_SIGNATURE_LENGTH = 1000;

export async function getMailSignature(signal?: AbortSignal): Promise<string> {
  const out = await apiRequestOrThrow<{ signature: string } | null>(
    '/api/jobs/mail/signature',
    signal ? { signal } : {},
  );
  return out?.signature ?? '';
}

export async function saveMailSignature(signature: string): Promise<string> {
  const out = await apiRequestOrThrow<{ signature: string } | null>('/api/jobs/mail/signature', {
    method: 'PUT',
    body: JSON.stringify({ signature }),
  });
  return out?.signature ?? '';
}

/** Forward one message from your apply address, with an optional note. */
export async function forwardMailMessage(
  messageId: number,
  to: string,
  note: string,
): Promise<void> {
  await apiRequestOrThrow<unknown>(`/api/jobs/mail/messages/${messageId}/forward`, {
    method: 'POST',
    body: JSON.stringify({ to, note }),
  });
}

export interface MailForwarding {
  forwardAll: boolean;
  labels: string[];
}

export async function getMailForwarding(
  signal?: AbortSignal,
): Promise<{ forwarding: MailForwarding; labels: string[] }> {
  const out = await apiRequestOrThrow<{ forwarding: MailForwarding; labels: string[] }>(
    '/api/jobs/mail/forwarding',
    signal ? { signal } : {},
  );
  return { forwarding: out.forwarding, labels: out.labels ?? [] };
}

export async function saveMailForwarding(input: MailForwarding): Promise<MailForwarding> {
  const out = await apiRequestOrThrow<{ forwarding: MailForwarding }>('/api/jobs/mail/forwarding', {
    method: 'PUT',
    body: JSON.stringify(input),
  });
  return out.forwarding;
}

/** Display names for the classifier's labels; unknown labels show as written. */
export const MAIL_LABEL_TEXT: Record<string, string> = {
  interview: 'Interview invite',
  offer: 'Offer',
  assessment_invite: 'Assessment invite',
  incomplete_application: 'Incomplete application',
  recruiter: 'Recruiter',
  application_confirmation: 'Application confirmation',
  rejection: 'Not this time',
  eeo_form: 'EEO form',
  newsletter: 'Newsletter',
  auto_reply: 'Auto-reply',
  other: 'Other',
};
