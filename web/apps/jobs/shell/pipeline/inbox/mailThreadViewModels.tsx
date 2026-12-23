import { BellIcon, BriefcaseIcon, CalendarClockIcon, MailIcon } from 'lucide-react';
import type { InboxFolderParam } from '@jobs/jobsPaths';
import type { EmailMessage, FirstPartyMessage } from '@jobs/shell/hub/auto-apply/autoApplyApi';
import type { ComposeInitial } from './EmailComposeDialog';
import type { InboxRowModel, ViewMessage } from './InboxParts';
import { draftKey } from './mailDrafts';
import { senderLabel } from './mailText';
import { daysSince } from '@jobs/lib/format';
import {
  DELIVERY_LABELS,
  displayNotificationBody,
  type InboxListItem,
  updateSender,
} from './mailThreadsHelpers';

export interface MailThreadsPanelProps {
  initialThreadId?: string | null;
  onOpened?: () => void;
  onOpenJob?: (jobId: string) => void;
  onOpenInterviews?: () => void;
  onUnreadChange?: (unread: number) => void;
  initialFolder?: InboxFolderParam;
  /** Filter the list to mail about one application (`?app=`). */
  initialApplicationId?: string;
  /** Open the compose dialog prefilled (`?compose=1`). */
  initialCompose?: ComposeInitial | null;
  /** The folder or role filter changed, so the host can keep the URL in step. */
  onViewChange?: (view: { folder: InboxFolderParam; app: string }) => void;
}

export function buildInboxRowModel(
  item: InboxListItem,
  draftSet: ReadonlySet<string>,
): InboxRowModel {
  if (item.source === 'update') {
    const n = item.notification;
    const firstLine = displayNotificationBody(n.body)
      .split('\n')
      .map((line) => line.trim())
      .find(Boolean);
    return {
      key: item.key,
      source: 'update',
      id: `update:${n.id}`,
      who: updateSender(n.kind),
      subject: n.title,
      preview: firstLine,
      at: item.at,
      unread: n.readAt ? 0 : 1,
      avatarIcon: n.kind.includes('interview') ? <CalendarClockIcon /> : <BellIcon />,
    };
  }
  if (item.source === 'first-party') {
    const t = item.thread;
    return {
      key: item.key,
      source: 'first-party',
      id: t.id,
      who: t.organizationName,
      subject: t.subject || t.jobTitle,
      preview: t.lastMessage,
      at: item.at,
      unread: t.unreadCount,
      avatarName: t.organizationName,
      avatarIcon: <BriefcaseIcon />,
      badge: { text: 'Employer', hue: 'teal' },
      draft: draftSet.has(draftKey('first-party', t.id)),
    };
  }
  const t = item.thread;
  return {
    key: item.key,
    source: 'mail',
    id: t.id,
    who: senderLabel(t.counterpartName, t.counterpart) || 'Unknown',
    subject: t.subject || '(no subject)',
    preview: t.preview,
    at: item.at,
    unread: t.unreadCount,
    label: t.label,
    tagged: t.labelSource === 'user',
    starred: Boolean(t.starred),
    snoozedUntil: t.snoozedUntil,
    waitingDays: t.lastDirection === 'outbound' && !t.deleted ? daysSince(t.lastMessageAt) : null,
    role:
      t.applicationId && (t.jobCompany || t.jobTitle)
        ? {
            title: t.jobTitle ?? '',
            company: t.jobCompany ?? '',
            status: t.applicationStatus ?? '',
          }
        : null,
    count: t.messageCount,
    draft: draftSet.has(draftKey('mail', t.id)),
    avatarName: senderLabel(t.counterpartName, t.counterpart),
    avatarIcon: <MailIcon />,
  };
}

export function buildThreadViewMessages({
  activeSource,
  firstPartyMessages,
  employerName,
  messages,
  bodies,
  activeThreadLabel,
}: {
  activeSource: 'mail' | 'first-party' | 'update' | null;
  firstPartyMessages: readonly FirstPartyMessage[];
  employerName: string | undefined;
  messages: readonly EmailMessage[];
  bodies: ReadonlyMap<number, string>;
  activeThreadLabel: string | undefined;
}): ViewMessage[] {
  if (activeSource === 'first-party') {
    return firstPartyMessages.map((message) => ({
      key: `fp:${message.id}`,
      out: message.direction === 'candidate',
      fromName: message.direction === 'candidate' ? 'You' : employerName || 'Employer',
      at: message.createdAt,
      body: message.body,
      unread: message.direction !== 'candidate' && !message.readAt,
      status:
        message.direction === 'candidate' ? DELIVERY_LABELS[message.deliveryStatus] : undefined,
    }));
  }
  return messages.map((message) => ({
    key: `m:${message.id}`,
    out: message.direction === 'outbound',
    fromName: message.direction === 'outbound' ? 'You' : message.fromName || '',
    fromAddress: message.fromAddress,
    to: message.direction === 'outbound' ? message.toAddresses?.join(', ') : undefined,
    at: message.receivedAt,
    body: bodies.get(message.id) || '',
    unread: message.direction === 'inbound' && !message.readAt,
    // The header already shows the conversation's category; a message
    // repeats it only when this one was filed differently.
    label: message.label && message.label !== activeThreadLabel ? message.label : undefined,
    status:
      message.direction === 'outbound' && message.deliveryStatus
        ? (DELIVERY_LABELS[message.deliveryStatus] ?? message.deliveryStatus)
        : undefined,
    deliveryError: message.direction === 'outbound' ? message.deliveryError : undefined,
    forwarded: Boolean((message as EmailMessage & { forwardOf?: number }).forwardOf),
  }));
}
