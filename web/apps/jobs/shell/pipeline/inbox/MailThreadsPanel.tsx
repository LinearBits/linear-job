import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { ArrowLeftIcon, KeyboardIcon, MailIcon, XCircleIcon } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Notice } from '@linearbits/design/components';
import { useAuthOptional } from '@/platform/session/authContext';
import { useToast } from '@linearbits/shared/ui/toast';
import { useSignedIn } from '@jobs/hooks/useSignedIn';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { PipelineDialog } from '../PipelineDialog';
import '../playCards.css';
import { EmailComposeDialog, type ComposeInitial } from './EmailComposeDialog';
import { InboxFolderNav, InboxShortcutsList, folderDef } from './InboxParts';
import { MAIL_LABEL_TEXT } from './mailActionsApi';
import { draftKeys, draftsVersion, subscribeDrafts } from './mailDrafts';
import { ACTION_MAIL_LABELS } from './mailUi';
import { daysSince } from '@jobs/lib/format';
import { InboxListColumn } from './InboxListColumn';
import { MailThreadDetailPane } from './MailThreadDetailPane';
import { COLLAPSE_AFTER, PAGE_SIZE, useWideScreen, type InboxSource } from './mailThreadsHelpers';
import { InboxCommandToolbar } from './InboxCommandToolbar';
import {
  buildInboxRowModel,
  buildThreadViewMessages,
  type MailThreadsPanelProps,
} from './mailThreadViewModels';
import { useInboxFeeds } from './useInboxFeeds';
import { useInboxActions } from './useInboxActions';
import { subscribeMailChanges } from '@jobs/shell/hub/shared/mailSignal';
import './inbox.css';

/** Apply-mail conversation list + message view. */
export function MailThreadsPanel({
  initialThreadId,
  onOpened,
  onOpenJob,
  onOpenInterviews,
  onUnreadChange,
  initialFolder = 'inbox',
  initialApplicationId = '',
  initialCompose = null,
  onViewChange,
}: MailThreadsPanelProps = {}) {
  const signedIn = useSignedIn();
  const { push: toast } = useToast();
  const accountName = useAuthOptional()?.profile?.display_name ?? '';
  const wide = useWideScreen('(min-width: 1280px)');
  const [composeOpen, setComposeOpen] = useState(Boolean(initialCompose));
  const [composeInitial, setComposeInitial] = useState<ComposeInitial | null>(initialCompose);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);

  const listRef = useRef<HTMLDivElement>(null);
  const listScrollRef = useRef<HTMLDivElement>(null);
  const paneRef = useRef<HTMLDivElement>(null);
  const shellRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const drafts = useSyncExternalStore(
    subscribeDrafts,
    () => draftsVersion(),
    () => '',
  );
  const draftSet = useMemo(() => draftKeys(), [drafts]); // eslint-disable-line react-hooks/exhaustive-deps

  const openRefBridge = useRef<string | null>(null);
  const openSourceBridge = useRef<InboxSource | null>(null);
  const refreshOpenMailRef = useRef<(id: string, markRead?: boolean) => Promise<void>>(
    async () => {},
  );
  const refreshOpenFirstPartyRef = useRef<(id: string) => Promise<void>>(async () => {});
  const markMessagesReadRef = useRef<() => void>(() => {});
  const markFirstPartyMessagesReadRef = useRef<() => void>(() => {});

  const [bridgedActiveId, setBridgedActiveId] = useState<string | null>(null);

  const feeds = useInboxFeeds({
    signedIn,
    initialFolder,
    initialApplicationId,
    activeId: bridgedActiveId,
    openRef: openRefBridge,
    openSourceRef: openSourceBridge,
    refreshOpenMailRef,
    refreshOpenFirstPartyRef,
    markMessagesRead: () => markMessagesReadRef.current(),
    markFirstPartyMessagesRead: () => markFirstPartyMessagesReadRef.current(),
    onViewChange,
    onUnreadChange,
  });

  const openCompose = (initial: ComposeInitial | null) => {
    setComposeInitial(initial ?? (feeds.appFilter ? { applicationId: feeds.appFilter } : null));
    setComposeOpen(true);
  };

  const actions = useInboxActions({
    signedIn,
    initialThreadId,
    onOpened,
    toast,
    threads: feeds.threads,
    setThreads: feeds.setThreads,
    setUnread: feeds.setUnread,
    firstPartyThreads: feeds.firstPartyThreads,
    setFirstPartyThreads: feeds.setFirstPartyThreads,
    setFirstPartyUnread: feeds.setFirstPartyUnread,
    setUpdates: feeds.setUpdates,
    setUpdatesUnread: feeds.setUpdatesUnread,
    refreshCounts: feeds.refreshCounts,
    setRetryKey: feeds.setRetryKey,
    openCompose,
    setShortcutsOpen,
    inboxItems: feeds.inboxItems,
    listRef,
    paneRef,
    searchRef,
  });

  openRefBridge.current = actions.openRef.current;
  openSourceBridge.current = actions.openSourceRef.current;
  refreshOpenMailRef.current = actions.refreshOpenMailThread;
  const closeItemRef = useRef(actions.closeItem);
  closeItemRef.current = actions.closeItem;
  const { setRetryKey } = feeds;
  useEffect(() => {
    if (!signedIn) return;
    return subscribeMailChanges((change) => {
      setRetryKey((value) => value + 1);
      if (
        change.kind === 'counts' ||
        openSourceBridge.current !== 'mail' ||
        openRefBridge.current !== change.threadId
      )
        return;
      if (change.kind === 'move') closeItemRef.current();
      else void refreshOpenMailRef.current(change.threadId, false);
    });
  }, [setRetryKey, signedIn]);
  refreshOpenFirstPartyRef.current = actions.refreshOpenFirstPartyThread;
  markMessagesReadRef.current = () => {
    actions.setMessages((prev) =>
      prev.map((m) => ({ ...m, readAt: m.readAt ?? new Date().toISOString() })),
    );
  };
  markFirstPartyMessagesReadRef.current = () => {
    actions.setFirstPartyMessages((previous) =>
      previous.map((message) => ({
        ...message,
        readAt: message.readAt ?? new Date().toISOString(),
      })),
    );
  };

  useEffect(() => {
    setBridgedActiveId(actions.activeId);
  }, [actions.activeId]);

  useLayoutEffect(() => {
    const shell = shellRef.current;
    if (!shell) return;
    const measure = () => {
      const top = shell.getBoundingClientRect().top;
      const scroller = shell.closest('.jobs-scroll-frame');
      const canvas = shell.closest('.jobs-studio-canvas');
      const bounds = (scroller ?? canvas)?.getBoundingClientRect();
      const bottom = Math.min(window.innerHeight, bounds ? bounds.bottom : window.innerHeight);
      const inner = scroller?.firstElementChild;
      const parsedPad = inner ? parseFloat(getComputedStyle(inner).paddingBottom) : NaN;
      const padBottom = Number.isFinite(parsedPad) ? Math.ceil(parsedPad) : 16;
      const height = Math.max(480, Math.floor(bottom - top - padBottom));
      shell.style.setProperty('--mx-shell-h', `${height}px`);
    };
    measure();
    window.addEventListener('resize', measure);
    const observed =
      shell.closest('.jobs-scroll-frame') ?? shell.closest('.jobs-studio-canvas') ?? shell;
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    observer?.observe(observed);
    return () => {
      window.removeEventListener('resize', measure);
      observer?.disconnect();
    };
  }, [actions.activeId]);

  useEffect(() => {
    actions.setSelected(new Set());
    actions.setBulkPurgeArmed(false);
    listScrollRef.current?.scrollTo?.({ top: 0 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [feeds.effectiveFolder, feeds.effectiveLabel, feeds.appFilter, feeds.query, feeds.offset]);

  const myName = feeds.applyName || accountName;

  if (
    !feeds.initialLoading &&
    feeds.error &&
    feeds.inboxItems.length === 0 &&
    !feeds.label &&
    !feeds.query &&
    feeds.folder === 'inbox' &&
    !feeds.appFilter
  ) {
    return (
      <div>
        <Notice
          badge="Error"
          badgeTone="warning"
          title="Could not load your inbox"
          description={feeds.error}
          media={
            <div className="rounded-lg border border-bad/30 bg-panel2 p-2 text-bad">
              <XCircleIcon className="h-4 w-4" aria-hidden />
            </div>
          }
          actions={
            <button
              tabIndex={0}
              type="button"
              onClick={() => {
                feeds.setError(null);
                feeds.setRetryKey((value) => value + 1);
              }}
              className="text-[length:var(--fs-xs)] font-medium text-accent hover:underline"
            >
              Retry
            </button>
          }
        />
      </div>
    );
  }

  const genuinelyEmpty =
    !feeds.initialLoading &&
    feeds.inboxItems.length === 0 &&
    !feeds.query &&
    !feeds.label &&
    feeds.folder === 'inbox' &&
    !feeds.appFilter &&
    feeds.counts.archived +
      feeds.counts.sent +
      feeds.counts.trash +
      feeds.counts.snoozed +
      feeds.counts.starred ===
      0;

  const page = Math.floor(feeds.offset / PAGE_SIZE) + 1;
  const pages = Math.max(1, Math.ceil(feeds.total / PAGE_SIZE));
  const currentFolder = folderDef(feeds.effectiveFolder);
  const actionLabels = Object.keys(MAIL_LABEL_TEXT)
    .filter((key) => ACTION_MAIL_LABELS.has(key) && (feeds.counts.labels[key] ?? 0) > 0)
    .map((key) => [key, feeds.counts.labels[key] ?? 0] as const);

  const setupPill =
    feeds.forwardingActive === false && feeds.sendBlock !== 'off' ? (
      <span data-hue="sky" className="contents">
        <span id="inbox-setup-hint" className="sr-only">
          Set up your apply address to get replies from outside employers. Messages from employers
          here and application updates already arrive.
        </span>
        <Link
          to={JOBS_PATHS.applyProfile}
          aria-describedby="inbox-setup-hint"
          title="Set up your apply address to get replies from outside employers. Messages from employers here and application updates already arrive."
          data-alert=""
          className="jobs-stat jobs-stat--action"
        >
          <MailIcon className="jobs-stat__icon" aria-hidden strokeWidth={2.2} />
          <span className="jobs-stat__label">Finish setup</span>
        </Link>
      </span>
    ) : null;

  const viewMessages = buildThreadViewMessages({
    activeSource: actions.activeSource,
    firstPartyMessages: actions.firstPartyMessages,
    employerName: actions.activeFirstParty?.organizationName,
    messages: actions.messages,
    bodies: actions.bodies,
    activeThreadLabel: actions.active?.label,
  });
  const collapsible = viewMessages.length > COLLAPSE_AFTER;
  const collapsedAt = viewMessages.map(
    (m, i) =>
      !actions.expanded.has(m.key) &&
      (m.forwarded === true ||
        (collapsible && !m.unread && i !== 0 && i < viewMessages.length - 2)),
  );
  const awaitingDays =
    actions.activeSource === 'mail' &&
    actions.active?.lastDirection === 'outbound' &&
    !actions.active.deleted
      ? daysSince(actions.active.lastMessageAt)
      : undefined;

  return (
    <div className="grid w-full gap-3">
      <InboxCommandToolbar
        activeId={actions.activeId}
        genuinelyEmpty={genuinelyEmpty}
        initialLoading={feeds.initialLoading}
        totalUnread={feeds.totalUnread}
        counts={feeds.counts}
        setupPill={setupPill}
        searchRef={searchRef}
        q={feeds.q}
        onSearchChange={feeds.setQ}
        onSignatureSaved={feeds.setSignature}
        onReadAll={() => void feeds.handleReadAll()}
        onOpenShortcuts={() => setShortcutsOpen(true)}
        applyAddress={feeds.applyAddress}
        onCopyAddress={() => {
          void (
            navigator.clipboard?.writeText(feeds.applyAddress) ??
            Promise.reject(new Error('Clipboard unavailable'))
          )
            .then(() => toast('Apply address copied.', 'good'))
            .catch(() => toast(`Copy did not work. Your address: ${feeds.applyAddress}`, 'bad'));
        }}
        onOpenInterviews={onOpenInterviews}
        onOpenCompose={() => openCompose(null)}
      />
      <div
        ref={shellRef}
        className="mx-shell"
        data-selecting={actions.selectedIds.length > 0 ? '' : undefined}
      >
        {wide ? (
          <InboxFolderNav
            variant="rail"
            folder={feeds.effectiveFolder}
            label={feeds.effectiveLabel}
            counts={feeds.counts}
            totalUnread={feeds.totalUnread}
            onFolder={feeds.changeFolder}
            onLabel={feeds.changeLabel}
          />
        ) : null}
        <InboxListColumn
          listRef={listRef}
          listScrollRef={listScrollRef}
          searchRef={searchRef}
          wide={wide}
          activeId={actions.activeId}
          activeSource={actions.activeSource}
          effectiveFolder={feeds.effectiveFolder}
          effectiveLabel={feeds.effectiveLabel}
          counts={feeds.counts}
          totalUnread={feeds.totalUnread}
          currentFolder={currentFolder}
          total={feeds.total}
          mixedSources={feeds.mixedSources}
          appFilter={feeds.appFilter}
          appFilterLabel={feeds.appFilterLabel}
          parsedFrom={feeds.parsed.from}
          query={feeds.query}
          initialLoading={feeds.initialLoading}
          genuinelyEmpty={genuinelyEmpty}
          error={feeds.error}
          inboxItems={feeds.inboxItems}
          rowModel={(item) => buildInboxRowModel(item, draftSet)}
          selected={actions.selected}
          mailRowIds={actions.mailRowIds}
          selectedIds={actions.selectedIds}
          bulkBusy={actions.bulkBusy}
          bulkTagOpen={actions.bulkTagOpen}
          bulkPurgeArmed={actions.bulkPurgeArmed}
          offset={feeds.offset}
          page={page}
          pages={pages}
          firstPartyNextOffset={feeds.firstPartyNextOffset}
          firstPartyTotal={feeds.firstPartyTotal}
          firstPartyLoadingMore={feeds.firstPartyLoadingMore}
          updatesHasMore={feeds.updatesHasMore}
          updatesLoadingMore={feeds.updatesLoadingMore}
          onChangeFolder={feeds.changeFolder}
          onChangeLabel={feeds.changeLabel}
          onSetSelected={actions.setSelected}
          onSetBulkTagOpen={actions.setBulkTagOpen}
          onSetBulkPurgeArmed={actions.setBulkPurgeArmed}
          onRunBulk={(action, tag) => void actions.runBulk(action, tag)}
          onClearTagFilter={() => {
            feeds.setLabel('');
            if (feeds.parsed.label) {
              feeds.setQ((value) => value.replace(/\b(tag|label|category):\S+/gi, '').trim());
            }
          }}
          onClearAppFilter={() => feeds.setAppFilter('')}
          onClearFromFilter={() =>
            feeds.setQ((value) =>
              value
                .replace(/\bfrom:(?:"[^"]*"|\S+)/gi, '')
                .replace(/\s+/g, ' ')
                .trim(),
            )
          }
          onClearSearch={() => feeds.setQ('')}
          onRetry={() => {
            feeds.setError(null);
            feeds.setRetryKey((value) => value + 1);
          }}
          onOpenCompose={() => openCompose(null)}
          onOpenItem={actions.openItem}
          onCheckRow={actions.checkRow}
          onToggleStar={actions.toggleStar}
          onLoadMoreFirstParty={feeds.loadMoreFirstParty}
          onLoadMoreUpdates={feeds.loadMoreUpdates}
          onSetOffset={feeds.setOffset}
        />
        <div
          ref={paneRef}
          tabIndex={-1}
          aria-label="Reading pane"
          role="region"
          className="mx-col min-h-[320px] outline-none"
          data-narrow-hidden={actions.activeId ? undefined : ''}
        >
          {actions.activeId ? (
            <div className="px-2 pt-2 lg:hidden">
              <button
                tabIndex={0}
                type="button"
                className="mx-text-btn"
                onClick={actions.closeItem}
              >
                <ArrowLeftIcon aria-hidden />
                Back to inbox
              </button>
            </div>
          ) : null}
          <MailThreadDetailPane
            activeId={actions.activeId}
            activeSource={actions.activeSource}
            initialLoading={feeds.initialLoading}
            genuinelyEmpty={genuinelyEmpty}
            forwardingActive={feeds.forwardingActive}
            inboxItemsLength={feeds.inboxItems.length}
            actionLabels={actionLabels}
            counts={feeds.counts}
            loadingThread={actions.loadingThread}
            threadError={actions.threadError}
            activeNotification={actions.activeNotification}
            updateReadError={actions.updateReadError}
            active={actions.active}
            activeFirstParty={actions.activeFirstParty}
            activeCounterpartLabel={actions.activeCounterpartLabel}
            activeJobId={actions.activeJobId}
            activeIndex={actions.activeIndex}
            threads={feeds.threads}
            messages={actions.messages}
            effectiveFolder={feeds.effectiveFolder}
            effectiveLabel={feeds.effectiveLabel}
            sendBlock={feeds.sendBlock}
            actionRequest={actions.actionRequest}
            stageBusy={actions.stageBusy}
            suggestion={actions.suggestion}
            linkBusy={actions.linkBusy}
            viewMessages={viewMessages}
            collapsedAt={collapsedAt}
            myName={myName}
            signature={feeds.signature}
            awaitingDays={awaitingDays}
            composerFocus={actions.composerFocus}
            composerReload={actions.composerReload}
            replyError={actions.replyError}
            onOpenCompose={() => openCompose(null)}
            onChangeFolder={feeds.changeFolder}
            onChangeLabel={feeds.changeLabel}
            onRetryThread={() => {
              if (!actions.activeId) return;
              const id = actions.activeId;
              actions.setThreadError(null);
              if (actions.activeSource === 'first-party') void actions.openFirstPartyThread(id);
              else void actions.openThread(id, true);
            }}
            onRetryNotificationRead={(notification) => void actions.openNotification(notification)}
            onOpenJob={onOpenJob}
            onOpenInterviews={onOpenInterviews}
            onStep={actions.step}
            onRemoved={(threadId) => {
              if (actions.openRef.current === threadId) actions.closeItem();
              feeds.setRetryKey((value) => value + 1);
            }}
            onRestored={() => feeds.setRetryKey((value) => value + 1)}
            onLinked={(next) => {
              actions.setActiveThread(next);
              feeds.setRetryKey((value) => value + 1);
            }}
            onChanged={(threadId, patch) => {
              actions.patchMailThread(threadId, patch);
              feeds.refreshCounts();
            }}
            onTagged={(next) => {
              actions.patchMailThread(next.id, {
                label: next.label,
                labelSource: next.labelSource,
              });
              feeds.refreshCounts();
            }}
            onStage={(status) => void actions.onStage(status)}
            onLinkSuggested={(app) => void actions.linkSuggested(app)}
            onDismissSuggestion={(threadId) =>
              actions.setDismissedSuggest((prev) => new Set(prev).add(threadId))
            }
            onExtractedActionsApplied={() => feeds.setRetryKey((value) => value + 1)}
            onExpandMessages={(keys) => actions.setExpanded((prev) => new Set([...prev, ...keys]))}
            onReply={actions.handleReply}
          />
        </div>
      </div>
      <EmailComposeDialog
        isOpen={composeOpen}
        onClose={() => setComposeOpen(false)}
        onSent={(thread) => {
          feeds.setRetryKey((v) => v + 1);
          if (thread?.id) {
            actions.revealPane();
            void actions.openThread(thread.id);
          }
        }}
        senderAddress={feeds.applyAddress}
        senderName={myName}
        sendingUnavailable={feeds.sendBlock === 'off'}
        {...(composeInitial ? { initial: composeInitial } : {})}
      />
      {shortcutsOpen ? (
        <PipelineDialog
          title="Inbox shortcuts"
          icon={KeyboardIcon}
          onClose={() => setShortcutsOpen(false)}
        >
          <div className="jobs-dialog__body">
            <InboxShortcutsList />
          </div>
        </PipelineDialog>
      ) : null}
    </div>
  );
}
