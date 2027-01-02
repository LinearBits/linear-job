import { useEffect, useId, useState } from 'react';
import { KeyRoundIcon } from 'lucide-react';
import type { InboxFolderParam } from '@jobs/jobsPaths';
import type { MailFolder } from '@jobs/lib/types/jobTypes';
import type {
  EmailMessage,
  EmailThread,
  FirstPartyMessage,
  FirstPartyMessageThread,
  JobsNotification,
} from '@jobs/shell/hub/auto-apply/autoApplyApi';
import { ApplicationPortalCard } from '../applications/ApplicationPortalCard';
import { RoleStrip } from './InboxParts';
import type { MailBulkAction } from './mailActionsApi';

export const PAGE_SIZE = 30;
export const EVENT_REFRESH_MS = 400;
export const COLLAPSE_AFTER = 4;

export type InboxSource = 'mail' | 'first-party' | 'update';

export type InboxListItem =
  | { key: string; source: 'mail'; at: string; thread: EmailThread }
  | { key: string; source: 'first-party'; at: string; thread: FirstPartyMessageThread }
  | { key: string; source: 'update'; at: string; notification: JobsNotification };

import { parseBodyMetadata } from '../notificationLinks';
export { parseBodyMetadata, displayNotificationBody } from '../notificationLinks';

/**
 * Who an update is "from" in the list. Its body is a sentence ("Your
 * application is now Interviewing.", "Thursday 10:00 CET"), which read as a
 * sender's name in bold; the kind names the source instead.
 */
export function updateSender(kind: string): string {
  if (kind.includes('interview')) return 'Interviews';
  if (kind === 'ai_apply' || kind === 'autopilot') return 'AI Apply';
  if (kind === 'saved_search') return 'Saved search';
  if (kind === 'company_watch') return 'Company watch';
  if (kind === 'employer_reply') return 'Employer message';
  if (kind === 'applied') return 'Application sent';
  return 'Application update';
}

export function isMailNotification(notification: JobsNotification): boolean {
  return (
    (notification.kind === 'email_reply' || notification.kind === 'interview_request') &&
    Boolean(parseBodyMetadata(notification.body, 'mail-thread:'))
  );
}

/** A live refresh's first page leads; rows the reader paged in after it stay. */
export function mergeFreshFirstPage<T extends { id: string | number }>(
  fresh: T[],
  previous: T[],
): T[] {
  const ids = new Set(fresh.map((item) => item.id));
  return [...fresh, ...previous.filter((item) => !ids.has(item.id))];
}

/** Messages that arrived unread stay open after the open marks them read. */
export function unreadMessageKeys(messages: EmailMessage[]): string[] {
  return messages.filter((m) => m.direction === 'inbound' && !m.readAt).map((m) => `m:${m.id}`);
}

export function unreadFirstPartyKeys(messages: FirstPartyMessage[]): string[] {
  return messages.filter((m) => m.direction !== 'candidate' && !m.readAt).map((m) => `fp:${m.id}`);
}

export function buildInboxItems(
  threads: readonly EmailThread[],
  firstPartyThreads: readonly FirstPartyMessageThread[],
  visibleUpdates: readonly JobsNotification[],
  {
    includeOtherSources,
    unreadOnly,
    activeId,
  }: {
    includeOtherSources: boolean;
    unreadOnly: boolean;
    activeId: string | null;
  },
): InboxListItem[] {
  const items: InboxListItem[] = threads.map((thread) => ({
    key: `mail:${thread.id}`,
    source: 'mail',
    at: thread.lastMessageAt,
    thread,
  }));
  if (includeOtherSources) {
    items.push(
      ...firstPartyThreads.map((thread): InboxListItem => ({
        key: `first-party:${thread.id}`,
        source: 'first-party',
        at: thread.lastMessageAt,
        thread,
      })),
      ...visibleUpdates.map((notification): InboxListItem => ({
        key: `update:${notification.id}`,
        source: 'update',
        at: notification.createdAt,
        notification,
      })),
    );
  }
  const sorted = items.sort((left, right) => Date.parse(right.at) - Date.parse(left.at));
  if (!unreadOnly) return sorted;
  return sorted.filter((item) =>
    item.source === 'update'
      ? !item.notification.readAt || `update:${item.notification.id}` === activeId
      : item.thread.unreadCount > 0 || item.thread.id === activeId,
  );
}

export const BULK_UNDO: Partial<Record<MailBulkAction, MailBulkAction>> = {
  archive: 'unarchive',
  unarchive: 'archive',
  delete: 'restore',
  star: 'unstar',
  unstar: 'star',
  read: 'unread',
  unread: 'read',
};

export const DELIVERY_LABELS: Record<string, string> = {
  queued: 'Sending…',
  sent: 'Sent',
  received: 'Delivered',
  delivered: 'Delivered',
  delayed: 'Delivery delayed',
  bounced: 'Bounced',
  complained: 'Marked spam · suppressed',
  failed: 'Failed',
};

/** The list request for a folder: Unread is the inbox filtered to unread mail. */
export function mailFolderParam(folder: InboxFolderParam): MailFolder {
  return folder === 'unread' ? 'inbox' : folder;
}

export function useWideScreen(query: string): boolean {
  const get = () =>
    typeof window === 'undefined' ? true : (window.matchMedia?.(query)?.matches ?? true);
  const [wide, setWide] = useState(get);
  useEffect(() => {
    const list = window.matchMedia?.(query);
    if (!list) return;
    const onChange = () => setWide(list.matches);
    onChange();
    list.addEventListener?.('change', onChange);
    return () => list.removeEventListener?.('change', onChange);
  }, [query]);
  return wide;
}

export const EMPTY_FOLDER_TEXT: Record<InboxFolderParam, string> = {
  inbox: 'Nothing new in your inbox.',
  unread: 'No unread messages. You’re all caught up.',
  starred: 'No starred conversations. Star the ones you want close at hand (S).',
  snoozed: 'Nothing snoozed. Snooze a conversation (B) to bring it back when you need it.',
  awaiting: 'Nobody owes you a reply right now.',
  sent: 'Mail you send from your apply address shows here.',
  archived: 'No archived mail. Archived threads wait here until you move them back.',
  trash: 'Trash is empty. Deleted conversations wait here until you restore or remove them.',
};

/**
 * The thread's role strip with the employer portal login one click away: a
 * "Portal" link in the strip, and the login card under it while open.
 */
export function InboxRoleStrip(props: Omit<Parameters<typeof RoleStrip>[0], 'extra'>) {
  const [open, setOpen] = useState(false);
  const portalId = useId();
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-2">
      <RoleStrip
        {...props}
        extra={
          <button
            tabIndex={0}
            type="button"
            className="mx-text-btn"
            aria-expanded={open}
            aria-controls={open ? portalId : undefined}
            title="Employer portal login and credentials"
            onClick={() => setOpen((v) => !v)}
          >
            <KeyRoundIcon aria-hidden />
            Portal
          </button>
        }
      />
      {open ? (
        <div
          id={portalId}
          className="rounded-lg border border-[var(--jobs-hairline)] px-2.5 py-2 text-xs"
        >
          <ApplicationPortalCard applicationId={props.applicationId} compact />
        </div>
      ) : null}
    </div>
  );
}
