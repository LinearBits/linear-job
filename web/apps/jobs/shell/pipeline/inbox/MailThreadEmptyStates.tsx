import {
  BellIcon,
  BriefcaseIcon,
  CalendarClockIcon,
  HourglassIcon,
  InboxIcon as InboxIcon,
  XCircleIcon,
} from 'lucide-react';
import { Skeleton } from '@linearbits/design/components';
import { InboxComposeIcon } from '@jobs/design/components/InboxIcons';
import { Link } from 'react-router-dom';
import type { InboxFolderParam } from '@jobs/jobsPaths';
import type { JobsNotification } from '@jobs/shell/hub/auto-apply/autoApplyApi';
import type { MailCounts } from './mailActionsApi';
import { messageTime } from './mailText';
import { MAIL_LABEL_HUE, MailAvatar, mailLabelText } from './mailUi';
import { aiApplyNotificationHref, displayNotificationBody } from '../notificationLinks';

export function MailThreadEmptyState({
  genuinelyEmpty,
  forwardingActive,
  inboxItemsLength,
  actionLabels,
  counts,
  onOpenCompose,
  onChangeFolder,
  onChangeLabel,
}: {
  genuinelyEmpty: boolean;
  forwardingActive: boolean | null;
  inboxItemsLength: number;
  actionLabels: ReadonlyArray<readonly [string, number]>;
  counts: MailCounts;
  onOpenCompose: () => void;
  onChangeFolder: (folder: InboxFolderParam) => void;
  onChangeLabel: (label: string) => void;
}) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
      <div className="grid max-w-xs justify-items-center gap-1">
        <InboxIcon className="mb-1 h-5 w-5 text-ink3" aria-hidden />
        <p className="text-sm font-semibold text-ink">
          {genuinelyEmpty
            ? forwardingActive
              ? 'Your inbox is ready'
              : 'No messages yet'
            : inboxItemsLength === 0
              ? 'Nothing to read here'
              : 'Select a conversation'}
        </p>
        <p className="text-[length:var(--fs-xs)] leading-5 text-ink3">
          {genuinelyEmpty
            ? 'Replies to your applications arrive here.'
            : inboxItemsLength === 0
              ? 'Pick another folder or tag, or clear the filter.'
              : 'Press ? for keyboard shortcuts.'}
        </p>
        {genuinelyEmpty ? (
          <button tabIndex={0} type="button" className="jobs-btn-soft mt-2" onClick={onOpenCompose}>
            <InboxComposeIcon className="h-3.5 w-3.5" />
            Write a message
          </button>
        ) : null}
      </div>
      {!genuinelyEmpty && (actionLabels.length > 0 || counts.awaiting > 0 || counts.snoozed > 0) ? (
        <div className="flex flex-wrap justify-center gap-2">
          {actionLabels.map(([key, n]) => (
            <button
              tabIndex={0}
              key={key}
              type="button"
              className="mx-chip h-7 px-3 text-[12px]"
              data-hue={MAIL_LABEL_HUE[key]}
              onClick={() => {
                onChangeFolder('inbox');
                onChangeLabel(key);
              }}
            >
              <span aria-hidden className="mx-chip__dot" />
              {n} {mailLabelText(key).toLowerCase()}
              {n === 1 ? '' : 's'}
            </button>
          ))}
          {counts.awaiting > 0 ? (
            <button
              tabIndex={0}
              type="button"
              className="mx-chip h-7 px-3 text-[12px]"
              data-hue="orange"
              onClick={() => onChangeFolder('awaiting')}
            >
              <HourglassIcon className="h-3 w-3" aria-hidden />
              Waiting on {counts.awaiting} repl{counts.awaiting === 1 ? 'y' : 'ies'}
            </button>
          ) : null}
          {counts.snoozed > 0 ? (
            <button
              tabIndex={0}
              type="button"
              className="mx-chip h-7 px-3 text-[12px]"
              data-hue="violet"
              onClick={() => onChangeFolder('snoozed')}
            >
              {counts.snoozed} snoozed
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export function MailThreadLoadingState() {
  return (
    <div role="status" aria-label="Loading conversation" className="grid gap-3 p-4">
      <div className="flex items-center gap-2.5">
        <Skeleton className="h-9 w-9 rounded-full" />
        <div className="grid flex-1 gap-1.5">
          <Skeleton className="h-4 w-3/5" />
          <Skeleton className="h-3 w-2/5" />
        </div>
      </div>
      <Skeleton className="h-24 w-full" />
      <Skeleton className="h-16 w-full" />
    </div>
  );
}

export function MailThreadErrorState({ error, onRetry }: { error: string; onRetry: () => void }) {
  return (
    <div
      role="alert"
      className="flex flex-1 flex-col items-center justify-center gap-2 py-8 text-center"
    >
      <XCircleIcon className="h-4 w-4 text-bad" aria-hidden />
      <p className="text-[length:var(--fs-xs)] font-medium text-ink">Could not open this item</p>
      <p className="max-w-xs text-[length:var(--fs-2xs)] text-ink3">{error}</p>
      <button
        tabIndex={0}
        type="button"
        onClick={onRetry}
        className="text-[length:var(--fs-xs)] font-medium text-ink2 hover:text-ink hover:underline"
      >
        Retry
      </button>
    </div>
  );
}

export function MailNotificationDetail({
  notification,
  updateReadError,
  activeJobId,
  onRetryRead,
  onOpenJob,
  onOpenInterviews,
}: {
  notification: JobsNotification;
  updateReadError: number | null;
  activeJobId: string | null | undefined;
  onRetryRead: (notification: JobsNotification) => void;
  onOpenJob: ((jobId: string) => void) | undefined;
  onOpenInterviews: (() => void) | undefined;
}) {
  return (
    <div className="mx-scroll">
      <div className="grid gap-3 p-4">
        {updateReadError === notification.id ? (
          <div
            role="alert"
            className="flex items-center justify-between gap-2 rounded-md bg-[var(--jobs-muted-fill)] px-3 py-2 text-[12px] text-ink"
          >
            <span className="flex min-w-0 items-center gap-2">
              <span aria-hidden className="jobs-dot jobs-dot--warn" />
              Could not mark this update read.
            </span>
            <button
              tabIndex={0}
              type="button"
              onClick={() => onRetryRead(notification)}
              className="shrink-0 font-semibold text-accent hover:underline"
            >
              Retry marking as read
            </button>
          </div>
        ) : null}
        <div className="flex items-start gap-3">
          <MailAvatar
            size="lg"
            fallback={
              notification.kind.includes('interview') ? <CalendarClockIcon /> : <BellIcon />
            }
          />
          <div className="min-w-0 flex-1">
            <span className="mx-chip" data-hue="indigo">
              {notification.kind === 'ai_apply' ? 'AI Apply' : 'Application update'}
            </span>
            <h2 className="mx-subject mt-1">{notification.title}</h2>
            <p className="mt-0.5 text-[12px] text-ink3">
              <time dateTime={notification.createdAt}>{messageTime(notification.createdAt)}</time>
            </p>
          </div>
          {activeJobId && onOpenJob ? (
            <button
              tabIndex={0}
              type="button"
              onClick={() => onOpenJob(activeJobId)}
              className="jobs-btn-soft shrink-0"
            >
              <BriefcaseIcon className="h-3.5 w-3.5" aria-hidden /> View job
            </button>
          ) : null}
        </div>
        <p className="whitespace-pre-wrap text-[13.5px] leading-relaxed text-ink">
          {displayNotificationBody(notification.body) || 'No additional details.'}
        </p>
        {notification.kind === 'ai_apply' ? (
          <Link to={aiApplyNotificationHref(notification)} className="jobs-btn-hue w-fit">
            {notification.title.startsWith('AI Apply could not queue:') &&
            notification.applicationId
              ? 'View application'
              : 'Open AI Apply'}
          </Link>
        ) : null}
        {notification.kind.includes('interview') && onOpenInterviews ? (
          <button
            tabIndex={0}
            type="button"
            className="jobs-btn-hue w-fit"
            onClick={onOpenInterviews}
          >
            <CalendarClockIcon className="h-3.5 w-3.5" aria-hidden /> Open interview requests
          </button>
        ) : null}
      </div>
    </div>
  );
}
