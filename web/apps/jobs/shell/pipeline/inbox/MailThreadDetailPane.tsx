import {
  BriefcaseIcon,
  CalendarClockIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  MailIcon,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { Skeleton } from '@linearbits/design/components';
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
import {
  MailNotificationDetail,
  MailThreadEmptyState,
  MailThreadErrorState,
  MailThreadLoadingState,
} from './MailThreadEmptyStates';
import type { MailCounts } from './mailActionsApi';
import { draftKey } from './mailDrafts';
import { shortWhen } from './mailText';
import { recipientFirstName } from './TemplateInserter';
import { MailAvatar, MailLabelChip } from './mailUi';
import { InboxRoleStrip, type InboxSource } from './mailThreadsHelpers';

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
      <MailThreadEmptyState
        genuinelyEmpty={genuinelyEmpty}
        forwardingActive={forwardingActive}
        inboxItemsLength={inboxItemsLength}
        actionLabels={actionLabels}
        counts={counts}
        onOpenCompose={onOpenCompose}
        onChangeFolder={onChangeFolder}
        onChangeLabel={onChangeLabel}
      />
    );
  }

  if (loadingThread) return <MailThreadLoadingState />;
  if (threadError) return <MailThreadErrorState error={threadError} onRetry={onRetryThread} />;

  if (activeSource === 'update' && activeNotification) {
    return (
      <MailNotificationDetail
        notification={activeNotification}
        updateReadError={updateReadError}
        activeJobId={activeJobId}
        onRetryRead={onRetryNotificationRead}
        onOpenJob={onOpenJob}
        onOpenInterviews={onOpenInterviews}
      />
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
                tabIndex={0}
                type="button"
                className="mx-icon-btn"
                aria-label="Newer conversation"
                title="Newer (K)"
                disabled={activeIndex <= 0}
                onClick={() => onStep(-1)}
              >
                <ChevronLeftIcon aria-hidden />
              </button>
              {activeIndex + 1}/{inboxItemsLength}
              <button
                tabIndex={0}
                type="button"
                className="mx-icon-btn"
                aria-label="Older conversation"
                title="Older (J)"
                disabled={activeIndex >= inboxItemsLength - 1}
                onClick={() => onStep(1)}
              >
                <ChevronRightIcon aria-hidden />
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
            fallback={activeSource === 'first-party' ? <BriefcaseIcon /> : <MailIcon />}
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
            <button
              tabIndex={0}
              type="button"
              className="jobs-btn-soft shrink-0"
              onClick={onOpenInterviews}
            >
              <CalendarClockIcon className="h-3.5 w-3.5" aria-hidden />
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
              tabIndex={0}
              type="button"
              onClick={() => onOpenJob(active.jobId!)}
              className="jobs-btn-soft"
            >
              <BriefcaseIcon className="h-3.5 w-3.5" aria-hidden /> View job
            </button>
          </div>
        ) : activeSource === 'first-party' && activeJobId && onOpenJob ? (
          <div className="flex">
            <button
              tabIndex={0}
              type="button"
              onClick={() => onOpenJob(activeJobId)}
              className="jobs-btn-soft"
            >
              <BriefcaseIcon className="h-3.5 w-3.5" aria-hidden /> View job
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
                  tabIndex={0}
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
          role={activeSource === 'mail' ? active?.jobTitle : activeFirstParty?.jobTitle}
          company={
            activeSource === 'mail' ? active?.jobCompany : activeFirstParty?.organizationName
          }
          stage={activeSource === 'mail' ? active?.applicationStatus : undefined}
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
