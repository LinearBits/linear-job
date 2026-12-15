import {
  Bell,
  Briefcase,
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  Hourglass,
  Inbox as InboxIcon,
  Mail,
  XCircle,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { Skeleton } from '@linearbits/design/components';
import { InboxComposeIcon } from '@jobs/design/components/InboxIcons';
import { JOBS_PATHS, type InboxFolderParam } from '@jobs/jobsPaths';
import type { ApplicationStatus } from '@jobs/shell/jobs/data/jobsApi';
import type { Application } from '@jobs/lib/types/jobTypes';
import type {
  EmailMessage,
  EmailThread,
  FirstPartyMessageThread,
  JobsNotification,
} from '@jobs/shell/hub/auto-apply/autoApplyApi';
import { LinkSuggestion, MailMessageCard, type ViewMessage } from './InboxParts';
import { MailComposer } from './MailComposer';
import { MailExtractedActionsBanner } from './MailExtractedActionsBanner';
import { MailThreadActions, type MailActionPanel } from './MailThreadActions';
import type { MailCounts } from './mailActionsApi';
import { draftKey } from './mailDrafts';
import { messageTime, shortWhen } from './mailText';
import { recipientFirstName } from './TemplateInserter';
import { MAIL_LABEL_HUE, MailAvatar, MailLabelChip, mailLabelText } from './mailUi';
import { InboxRoleStrip, displayNotificationBody, type InboxSource } from './mailThreadsHelpers';

export interface MailThreadDetailPaneProps {
  activeId: string | null;
  activeSource: InboxSource | null;
  initialLoading: boolean;
  genuinelyEmpty: boolean;
  forwardingActive: boolean | null;
  inboxItemsLength: number;
  actionLabels: ReadonlyArray<readonly [string, number]>;
  counts: MailCounts;
  loadingThread: boolean;
  threadError: string | null;
  activeNotification: JobsNotification | null;
  updateReadError: number | null;
  active: EmailThread | null;
  activeFirstParty: FirstPartyMessageThread | null;
  activeCounterpartLabel: string;
  activeJobId: string | null | undefined;
  activeIndex: number;
  threads: EmailThread[];
  messages: EmailMessage[];
  effectiveFolder: InboxFolderParam;
  effectiveLabel: string;
  sendBlock: 'off' | 'setup' | null;
  actionRequest: { panel: MailActionPanel; nonce: number } | null;
  stageBusy: boolean;
  suggestion: Application | null;
  linkBusy: boolean;
  viewMessages: ViewMessage[];
  collapsedAt: boolean[];
  myName: string;
  signature: string;
  awaitingDays: number | undefined;
  composerFocus: number;
  composerReload: number;
  replyError: string | null;
  onOpenCompose: () => void;
  onChangeFolder: (folder: InboxFolderParam) => void;
  onChangeLabel: (label: string) => void;
  onRetryThread: () => void;
  onRetryNotificationRead: (notification: JobsNotification) => void;
  onOpenJob: ((jobId: string) => void) | undefined;
  onOpenInterviews: (() => void) | undefined;
  onStep: (direction: 1 | -1) => void;
  onRemoved: (threadId: string) => void;
  onRestored: () => void;
  onLinked: (next: EmailThread) => void;
  onChanged: (threadId: string, patch: Partial<EmailThread>) => void;
  onTagged: (next: EmailThread) => void;
  onStage: (status: ApplicationStatus) => void;
  onLinkSuggested: (app: Application) => void;
  onDismissSuggestion: (threadId: string) => void;
  onExtractedActionsApplied: () => void;
  onExpandMessages: (keys: string[]) => void;
  onReply: (body: string) => void;
}

/**
 * Right-hand inbox reading pane: empty/overview state, loading skeleton, thread
 * error fallback, notification view, or full email / first-party conversation + composer.
 */
export function MailThreadDetailPane({
  activeId,
  activeSource,
  initialLoading,
  genuinelyEmpty,
  forwardingActive,
  inboxItemsLength,
  actionLabels,
  counts,
  loadingThread,
  threadError,
  activeNotification,
  updateReadError,
  active,
  activeFirstParty,
  activeCounterpartLabel,
  activeJobId,
  activeIndex,
  threads,
  messages,
  effectiveFolder,
  effectiveLabel,
  sendBlock,
  actionRequest,
  stageBusy,
  suggestion,
  linkBusy,
  viewMessages,
  collapsedAt,
  myName,
  signature,
  awaitingDays,
  composerFocus,
  composerReload,
  replyError,
  onOpenCompose,
  onChangeFolder,
  onChangeLabel,
  onRetryThread,
  onRetryNotificationRead,
  onOpenJob,
  onOpenInterviews,
  onStep,
  onRemoved,
  onRestored,
  onLinked,
  onChanged,
  onTagged,
  onStage,
  onLinkSuggested,
  onDismissSuggestion,
  onExtractedActionsApplied,
  onExpandMessages,
  onReply,
}: MailThreadDetailPaneProps) {
  if (!activeId) {
    if (initialLoading) return <Skeleton className="m-4 h-40" />;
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
            <button type="button" className="jobs-btn-soft mt-2" onClick={onOpenCompose}>
              <InboxComposeIcon className="h-3.5 w-3.5" />
              Write a message
            </button>
          ) : null}
        </div>
        {!genuinelyEmpty &&
        (actionLabels.length > 0 || counts.awaiting > 0 || counts.snoozed > 0) ? (
          <div className="flex flex-wrap justify-center gap-2">
            {actionLabels.map(([key, n]) => (
              <button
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
                type="button"
                className="mx-chip h-7 px-3 text-[12px]"
                data-hue="orange"
                onClick={() => onChangeFolder('awaiting')}
              >
                <Hourglass className="h-3 w-3" aria-hidden />
                Waiting on {counts.awaiting} repl{counts.awaiting === 1 ? 'y' : 'ies'}
              </button>
            ) : null}
            {counts.snoozed > 0 ? (
              <button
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

  if (loadingThread) {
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

  if (threadError) {
    return (
      <div
        role="alert"
        className="flex flex-1 flex-col items-center justify-center gap-2 py-8 text-center"
      >
        <XCircle className="h-4 w-4 text-bad" aria-hidden />
        <p className="text-[length:var(--fs-xs)] font-medium text-ink">Could not open this item</p>
        <p className="max-w-xs text-[length:var(--fs-2xs)] text-ink3">{threadError}</p>
        <button
          type="button"
          onClick={onRetryThread}
          className="text-[length:var(--fs-xs)] font-medium text-ink2 hover:text-ink hover:underline"
        >
          Retry
        </button>
      </div>
    );
  }

  if (activeSource === 'update' && activeNotification) {
    return (
      <div className="mx-scroll">
        <div className="grid gap-3 p-4">
          {updateReadError === activeNotification.id ? (
            <div
              role="alert"
              className="flex items-center justify-between gap-2 rounded-md bg-[var(--jobs-muted-fill)] px-3 py-2 text-[12px] text-ink"
            >
              <span className="flex min-w-0 items-center gap-2">
                <span aria-hidden className="jobs-dot jobs-dot--warn" />
                Could not mark this update read.
              </span>
              <button
                type="button"
                onClick={() => onRetryNotificationRead(activeNotification)}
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
                activeNotification.kind.includes('interview') ? <CalendarClock /> : <Bell />
              }
            />
            <div className="min-w-0 flex-1">
              <span className="mx-chip" data-hue="indigo">
                Application update
              </span>
              <h2 className="mx-subject mt-1">{activeNotification.title}</h2>
              <p className="mt-0.5 text-[12px] text-ink3">
                <time dateTime={activeNotification.createdAt}>
                  {messageTime(activeNotification.createdAt)}
                </time>
              </p>
            </div>
            {activeJobId && onOpenJob ? (
              <button
                type="button"
                onClick={() => onOpenJob(activeJobId)}
                className="jobs-btn-soft shrink-0"
              >
                <Briefcase className="h-3.5 w-3.5" aria-hidden /> View job
              </button>
            ) : null}
          </div>
          <p className="whitespace-pre-wrap text-[13.5px] leading-relaxed text-ink">
            {displayNotificationBody(activeNotification.body) || 'No additional details.'}
          </p>
          {activeNotification.kind.includes('interview') && onOpenInterviews ? (
            <button type="button" className="jobs-btn-hue w-fit" onClick={onOpenInterviews}>
              <CalendarClock className="h-3.5 w-3.5" aria-hidden /> Open interview requests
            </button>
          ) : null}
        </div>
      </div>
    );
  }

  const subject =
    activeSource === 'first-party'
      ? activeFirstParty?.subject || activeFirstParty?.jobTitle || 'Employer message'
      : active?.subject || '(no subject)';
  const draftKeyValue = draftKey(activeSource ?? 'mail', activeId);

  return (
    <>
      <div className="mx-pane-head">
        <div className="flex items-center gap-1">
          {activeSource === 'mail' && active ? (
            <div data-mx-actions className="min-w-0 flex-1">
              <MailThreadActions
                thread={{
                  ...active,
                  archived:
                    threads.find((t) => t.id === active.id)?.archived ??
                    active.archived ??
                    effectiveFolder === 'archived',
                  deleted: active.deleted ?? effectiveFolder === 'trash',
                }}
                messages={messages}
                canForward={forwardingActive === true}
                {...(sendBlock === 'off'
                  ? { cannotForwardReason: 'Sending mail isn’t available right now' }
                  : {})}
                request={actionRequest}
                onRemoved={() => onRemoved(active.id)}
                onRestored={onRestored}
                onLinked={onLinked}
                onChanged={(patch) => onChanged(active.id, patch)}
                onTagged={(next) => {
                  onTagged(next);
                  if (effectiveLabel && next.label !== effectiveLabel) {
                    onRestored();
                  }
                }}
              />
            </div>
          ) : (
            <span className="flex-1" />
          )}
          {activeIndex >= 0 ? (
            <span className="flex shrink-0 items-center text-[11.5px] tabular-nums text-ink3">
              <button
                type="button"
                className="mx-icon-btn"
                aria-label="Newer conversation"
                title="Newer (K)"
                disabled={activeIndex <= 0}
                onClick={() => onStep(-1)}
              >
                <ChevronLeft aria-hidden />
              </button>
              {activeIndex + 1}/{inboxItemsLength}
              <button
                type="button"
                className="mx-icon-btn"
                aria-label="Older conversation"
                title="Older (J)"
                disabled={activeIndex >= inboxItemsLength - 1}
                onClick={() => onStep(1)}
              >
                <ChevronRight aria-hidden />
              </button>
            </span>
          ) : null}
        </div>
        <div className="flex items-start gap-2.5">
          <MailAvatar
            size="lg"
            name={
              activeSource === 'first-party'
                ? activeFirstParty?.organizationName
                : activeCounterpartLabel
            }
            fallback={activeSource === 'first-party' ? <Briefcase /> : <Mail />}
          />
          <div className="min-w-0 flex-1">
            <h2 className="mx-subject">{subject}</h2>
            <p className="mt-0.5 truncate text-[12px] text-ink3">
              {activeSource === 'first-party'
                ? `${activeFirstParty?.organizationName ?? 'Employer'}${
                    activeFirstParty?.jobTitle ? ` · ${activeFirstParty.jobTitle}` : ''
                  }`
                : activeCounterpartLabel}
              {activeSource === 'mail' &&
              active?.counterpart &&
              activeCounterpartLabel !== active.counterpart ? (
                <span className="text-ink3"> · {active.counterpart}</span>
              ) : null}
            </p>
            <div className="mt-1 flex flex-wrap items-center gap-1 empty:hidden">
              {activeSource === 'first-party' ? (
                <span className="mx-chip" data-hue="teal">
                  Employer
                </span>
              ) : null}
              {activeSource === 'mail' && active ? (
                <>
                  <MailLabelChip label={active.label} tagged={active.labelSource === 'user'} />
                  {active.snoozedUntil ? (
                    <span className="mx-chip" data-hue="violet">
                      Snoozed until {shortWhen(active.snoozedUntil)}
                    </span>
                  ) : null}
                  {active.deleted ? (
                    <span className="mx-chip" data-hue="rose">
                      In Trash
                    </span>
                  ) : null}
                </>
              ) : null}
            </div>
          </div>
          {activeSource === 'mail' && active?.label === 'interview' && onOpenInterviews ? (
            <button type="button" className="jobs-btn-soft shrink-0" onClick={onOpenInterviews}>
              <CalendarClock className="h-3.5 w-3.5" aria-hidden />
              <span className="max-sm:sr-only">Interviews</span>
            </button>
          ) : null}
        </div>
        {activeSource === 'mail' && active?.applicationId ? (
          <InboxRoleStrip
            key={`inbox-role:${active.applicationId}`}
            applicationId={active.applicationId}
            title={active.jobTitle ?? ''}
            company={active.jobCompany ?? ''}
            status={active.applicationStatus ?? ''}
            jobId={active.jobId}
            onStage={onStage}
            onOpenJob={onOpenJob}
            stageBusy={stageBusy}
          />
        ) : activeSource === 'mail' &&
          active &&
          !active.applicationId &&
          active.jobId &&
          onOpenJob ? (
          <div className="flex">
            <button
              type="button"
              onClick={() => onOpenJob(active.jobId!)}
              className="jobs-btn-soft"
            >
              <Briefcase className="h-3.5 w-3.5" aria-hidden /> View job
            </button>
          </div>
        ) : activeSource === 'first-party' && activeJobId && onOpenJob ? (
          <div className="flex">
            <button type="button" onClick={() => onOpenJob(activeJobId)} className="jobs-btn-soft">
              <Briefcase className="h-3.5 w-3.5" aria-hidden /> View job
            </button>
          </div>
        ) : null}
        {suggestion && active ? (
          <LinkSuggestion
            title={suggestion.jobTitle}
            company={suggestion.jobCompany}
            busy={linkBusy}
            onLink={() => onLinkSuggested(suggestion)}
            onDismiss={() => onDismissSuggestion(active.id)}
          />
        ) : null}
        {activeSource === 'mail' && active ? (
          <MailExtractedActionsBanner
            key={active.id}
            threadId={active.id}
            applicationId={active.applicationId}
            onApplied={onExtractedActionsApplied}
          />
        ) : null}
      </div>
      <div className="mx-scroll">
        <div className="mx-messages">
          {viewMessages.map((message, index) => {
            const collapsed = collapsedAt[index] === true;
            const inRun = (at: number) => collapsedAt[at] === true && !viewMessages[at]?.forwarded;
            if (inRun(index) && inRun(index - 1)) return null;
            let run = 0;
            while (inRun(index) && inRun(index + run)) run += 1;
            if (run > 1) {
              const keys = viewMessages.slice(index, index + run).map((m) => m.key);
              return (
                <button
                  key={`gap:${message.key}`}
                  type="button"
                  className="mx-collapsed-gap"
                  onClick={() => onExpandMessages(keys)}
                >
                  Show {run} older messages
                </button>
              );
            }
            return (
              <MailMessageCard
                key={message.key}
                message={message}
                collapsed={collapsed}
                onExpand={() => onExpandMessages([message.key])}
              />
            );
          })}
        </div>
      </div>
      {active?.deleted ? (
        <p className="border-t border-[var(--jobs-hairline)] px-4 py-2.5 text-[12px] text-ink3">
          Restore this conversation to reply.
        </p>
      ) : (
        <MailComposer
          draftKey={draftKeyValue}
          placeholder={`Reply to ${
            activeSource === 'first-party'
              ? activeFirstParty?.organizationName || 'this employer'
              : activeCounterpartLabel || 'this thread'
          }`}
          recipientName={
            activeSource === 'mail'
              ? recipientFirstName(
                  activeCounterpartLabel === active?.counterpart ? '' : activeCounterpartLabel,
                  active?.counterpart,
                )
              : ''
          }
          senderName={myName}
          signature={signature}
          applicationId={activeSource === 'mail' ? active?.applicationId : undefined}
          awaitingDays={awaitingDays}
          focusToken={composerFocus}
          reloadToken={composerReload}
          error={replyError}
          blocked={
            activeSource !== 'mail' ? null : sendBlock === 'off' ? (
              'Sending mail isn’t available right now. What you write stays here as a draft.'
            ) : sendBlock === 'setup' ? (
              <>
                Replies go out from your apply address.{' '}
                <Link to={JOBS_PATHS.applyProfile}>Finish setting it up</Link> to send this one.
              </>
            ) : null
          }
          onSend={onReply}
        />
      )}
    </>
  );
}
