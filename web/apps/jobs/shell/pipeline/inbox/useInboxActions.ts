import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  getFirstPartyMessageThread,
  getMailThread,
  markFirstPartyMessageThreadRead,
  markInboxRead,
  markMailThreadRead,
  type EmailMessage,
  type EmailThread,
  type FirstPartyMessage,
  type FirstPartyMessageThread,
  type JobsNotification,
} from '@jobs/shell/hub/auto-apply/autoApplyApi';
import { useInboxBulkAndKeyboard } from './useInboxBulkAndKeyboard';
import { useInboxThreadMutations } from './useInboxThreadMutations';
import { readableBody, senderLabel } from './mailText';
import type { MailActionPanel } from './MailThreadActions';
import {
  parseBodyMetadata,
  unreadFirstPartyKeys,
  unreadMessageKeys,
  type InboxListItem,
  type InboxSource,
} from './mailThreadsHelpers';

export function useInboxActions({
  signedIn,
  initialThreadId,
  onOpened,
  toast,
  threads,
  setThreads,
  setUnread,
  firstPartyThreads,
  setFirstPartyThreads,
  setFirstPartyUnread,
  setUpdates,
  setUpdatesUnread,
  refreshCounts,
  setRetryKey,
  openCompose,
  setShortcutsOpen,
  inboxItems,
  listRef,
  paneRef,
  searchRef,
}: {
  signedIn: boolean;
  initialThreadId?: string | null | undefined;
  onOpened?: (() => void) | undefined;
  toast: (
    message: string,
    tone: 'good' | 'bad' | 'info',
    action?: { label: string; onClick: () => void },
  ) => void;
  threads: EmailThread[];
  setThreads: React.Dispatch<React.SetStateAction<EmailThread[]>>;
  setUnread: React.Dispatch<React.SetStateAction<number>>;
  firstPartyThreads: FirstPartyMessageThread[];
  setFirstPartyThreads: React.Dispatch<React.SetStateAction<FirstPartyMessageThread[]>>;
  setFirstPartyUnread: React.Dispatch<React.SetStateAction<number>>;
  setUpdates: React.Dispatch<React.SetStateAction<JobsNotification[]>>;
  setUpdatesUnread: React.Dispatch<React.SetStateAction<number>>;
  refreshCounts: () => void;
  setRetryKey: React.Dispatch<React.SetStateAction<number>>;
  openCompose: (initial: null) => void;
  setShortcutsOpen: React.Dispatch<React.SetStateAction<boolean>>;
  inboxItems: InboxListItem[];
  listRef: React.RefObject<HTMLDivElement | null>;
  paneRef: React.RefObject<HTMLDivElement | null>;
  searchRef: React.RefObject<HTMLInputElement | null>;
}) {
  const [activeId, setActiveId] = useState<string | null>(null);
  const [activeSource, setActiveSource] = useState<InboxSource | null>(null);
  const [activeThread, setActiveThread] = useState<EmailThread | null>(null);
  const [activeFirstPartyThread, setActiveFirstPartyThread] =
    useState<FirstPartyMessageThread | null>(null);
  const [firstPartyMessages, setFirstPartyMessages] = useState<FirstPartyMessage[]>([]);
  const [activeNotification, setActiveNotification] = useState<JobsNotification | null>(null);
  const [updateReadError, setUpdateReadError] = useState<number | null>(null);
  const [messages, setMessages] = useState<EmailMessage[]>([]);
  const [loadingThread, setLoadingThread] = useState(false);
  const [replyError, setReplyError] = useState<string | null>(null);
  const [composerFocus, setComposerFocus] = useState(0);
  const [actionRequest, setActionRequest] = useState<{
    panel: MailActionPanel;
    nonce: number;
  } | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [threadError, setThreadError] = useState<string | null>(null);

  const pendingUpdateReadsRef = useRef(new Set<number>());
  const openRef = useRef<string | null>(null);
  const openSourceRef = useRef<InboxSource | null>(null);
  const bodies = useMemo(() => new Map(messages.map((m) => [m.id, readableBody(m)])), [messages]);

  const loadThread = async (id: string) => {
    const res = await getMailThread(id);
    if (openRef.current === id && openSourceRef.current === 'mail') {
      setMessages(res.messages);
      setExpanded((prev) => new Set([...prev, ...unreadMessageKeys(res.messages)]));
      setActiveThread(res.thread);
    }
    return res;
  };

  const markOpenMailThreadRead = useCallback(
    async (id: string) => {
      const seen = await markMailThreadRead(id).catch(() => 0);
      if (seen <= 0) return;
      setThreads((prev) => prev.map((t) => (t.id === id ? { ...t, unreadCount: 0 } : t)));
      setUnread((n) => Math.max(0, n - seen));
      refreshCounts();
      if (openRef.current === id && openSourceRef.current === 'mail') {
        setMessages((prev) =>
          prev.map((m) => ({ ...m, readAt: m.readAt ?? new Date().toISOString() })),
        );
      }
    },
    [refreshCounts, setThreads, setUnread],
  );

  const markOpenFirstPartyThreadRead = useCallback(
    async (id: string) => {
      const seen = await markFirstPartyMessageThreadRead(id).catch(() => 0);
      if (seen <= 0) return;
      setFirstPartyThreads((previous) =>
        previous.map((thread) => (thread.id === id ? { ...thread, unreadCount: 0 } : thread)),
      );
      setFirstPartyUnread((count) => Math.max(0, count - seen));
      if (openRef.current === id && openSourceRef.current === 'first-party') {
        setFirstPartyMessages((previous) =>
          previous.map((message) =>
            message.direction === 'employer'
              ? { ...message, readAt: message.readAt ?? new Date().toISOString() }
              : message,
          ),
        );
      }
    },
    [setFirstPartyThreads, setFirstPartyUnread],
  );

  const refreshOpenMailThread = useCallback(
    async (id: string, markRead = true) => {
      const res = await getMailThread(id).catch(() => null);
      if (!res || openRef.current !== id || openSourceRef.current !== 'mail') return;
      setMessages(res.messages);
      setExpanded((prev) => new Set([...prev, ...unreadMessageKeys(res.messages)]));
      setActiveThread(res.thread);
      if (markRead) await markOpenMailThreadRead(id);
    },
    [markOpenMailThreadRead],
  );

  const refreshOpenFirstPartyThread = useCallback(
    async (id: string) => {
      const res = await getFirstPartyMessageThread(id).catch(() => null);
      if (!res || openRef.current !== id || openSourceRef.current !== 'first-party') return;
      setActiveFirstPartyThread(res.thread);
      setFirstPartyMessages(res.thread.messages);
      setExpanded((prev) => new Set([...prev, ...unreadFirstPartyKeys(res.thread.messages)]));
      await markOpenFirstPartyThreadRead(id);
    },
    [markOpenFirstPartyThreadRead],
  );

  const resetPane = () => {
    setReplyError(null);
    setThreadError(null);
    setExpanded(new Set());
    setActionRequest(null);
  };

  const openFirstPartyThread = async (id: string) => {
    openRef.current = id;
    openSourceRef.current = 'first-party';
    setActiveId(id);
    setActiveSource('first-party');
    setActiveNotification(null);
    setActiveThread(null);
    setMessages([]);
    setActiveFirstPartyThread(null);
    setFirstPartyMessages([]);
    setLoadingThread(true);
    resetPane();
    try {
      const res = await getFirstPartyMessageThread(id);
      if (openRef.current !== id || openSourceRef.current !== 'first-party') return false;
      setActiveFirstPartyThread(res.thread);
      setFirstPartyMessages(res.thread.messages);
      setExpanded((prev) => new Set([...prev, ...unreadFirstPartyKeys(res.thread.messages)]));
      await markOpenFirstPartyThreadRead(id);
      return true;
    } catch (err) {
      if (openRef.current === id && openSourceRef.current === 'first-party') {
        setThreadError(err instanceof Error ? err.message : 'Could not load conversation');
      }
      return false;
    } finally {
      if (openRef.current === id && openSourceRef.current === 'first-party') {
        setLoadingThread(false);
      }
    }
  };

  const openThread = async (id: string, firstPartyFallback = false) => {
    openRef.current = id;
    openSourceRef.current = 'mail';
    setActiveId(id);
    setActiveSource('mail');
    setActiveNotification(null);
    setActiveFirstPartyThread(null);
    setFirstPartyMessages([]);
    setActiveThread(null);
    setMessages([]);
    setLoadingThread(true);
    resetPane();
    try {
      await loadThread(id);
      if (openRef.current !== id || openSourceRef.current !== 'mail') return false;
      await markOpenMailThreadRead(id);
      return true;
    } catch (err) {
      if (firstPartyFallback && openRef.current === id && openSourceRef.current === 'mail') {
        return openFirstPartyThread(id);
      }
      if (openRef.current === id && openSourceRef.current === 'mail') {
        setThreadError(err instanceof Error ? err.message : 'Could not load thread');
      }
      return false;
    } finally {
      if (openRef.current === id && openSourceRef.current === 'mail') setLoadingThread(false);
    }
  };

  const markNotificationRead = (notification: JobsNotification, trackError: boolean) => {
    if (notification.readAt || pendingUpdateReadsRef.current.has(notification.id)) return;
    pendingUpdateReadsRef.current.add(notification.id);
    void markInboxRead(notification.id)
      .then(() => {
        const readAt = new Date().toISOString();
        setUpdates((previous) =>
          previous.map((item) => (item.id === notification.id ? { ...item, readAt } : item)),
        );
        setUpdatesUnread((count) => Math.max(0, count - 1));
        setActiveNotification((previous) =>
          previous?.id === notification.id ? { ...previous, readAt } : previous,
        );
        setUpdateReadError((id) => (id === notification.id ? null : id));
      })
      .catch(() => {
        if (trackError) setUpdateReadError(notification.id);
      })
      .finally(() => pendingUpdateReadsRef.current.delete(notification.id));
  };

  const openNotification = async (notification: JobsNotification) => {
    const mailThreadId = parseBodyMetadata(notification.body, 'mail-thread:');
    if (mailThreadId) {
      markNotificationRead(notification, false);
      await openThread(mailThreadId);
      return;
    }
    openRef.current = null;
    openSourceRef.current = 'update';
    setLoadingThread(false);
    setActiveId(`update:${notification.id}`);
    setActiveSource('update');
    setActiveNotification(notification);
    setActiveThread(null);
    setActiveFirstPartyThread(null);
    setMessages([]);
    setFirstPartyMessages([]);
    resetPane();
    setUpdateReadError(null);
    markNotificationRead(notification, true);
  };

  const revealPane = () => {
    if (window.matchMedia?.('(min-width: 1024px)')?.matches !== false) return;
    requestAnimationFrame(() => paneRef.current?.focus());
  };

  const closeItem = () => {
    const key = activeSource === 'update' ? activeId : `${activeSource}:${activeId}`;
    openRef.current = null;
    openSourceRef.current = null;
    setActiveId(null);
    setActiveSource(null);
    setLoadingThread(false);
    setThreadError(null);
    requestAnimationFrame(() => {
      const rows = listRef.current?.querySelectorAll<HTMLElement>('[data-inbox-key]') ?? [];
      Array.from(rows)
        .find((row) => row.dataset.inboxKey === key)
        ?.focus();
    });
  };

  useEffect(() => {
    if (!signedIn || !initialThreadId) return;
    void openThread(initialThreadId, true).then((opened) => {
      if (opened) onOpened?.();
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signedIn, initialThreadId]);

  const listed = threads.find((t) => t.id === activeId);
  const active: EmailThread | null =
    activeSource === 'mail'
      ? listed && activeThread?.id === activeId
        ? { ...activeThread, ...listed, unreadCount: listed.unreadCount }
        : (listed ?? (activeThread && activeThread.id === activeId ? activeThread : null))
      : null;
  const activeFirstParty =
    activeSource === 'first-party'
      ? (firstPartyThreads.find((thread) => thread.id === activeId) ??
        (activeFirstPartyThread?.id === activeId ? activeFirstPartyThread : null))
      : null;
  const activeCounterpartLabel = senderLabel(
    active?.counterpartName ||
      [...messages]
        .reverse()
        .find(
          (m) =>
            m.direction === 'inbound' &&
            m.fromName &&
            m.fromAddress.toLowerCase() === (active?.counterpart ?? '').toLowerCase(),
        )?.fromName,
    active?.counterpart,
  );
  const activeJobId =
    activeSource === 'first-party'
      ? activeFirstParty?.catalogJobId
      : activeSource === 'update'
        ? activeNotification?.jobId
        : active?.jobId;

  const patchMailThread = (id: string, patch: Partial<EmailThread>) => {
    setThreads((prev) => prev.map((t) => (t.id === id ? { ...t, ...patch } : t)));
    setActiveThread((prev) => (prev && prev.id === id ? { ...prev, ...patch } : prev));
  };

  const {
    composerReload,
    stageBusy,
    suggestion,
    setDismissedSuggest,
    linkBusy,
    handleReply,
    onStage,
    linkSuggested,
    toggleStar,
  } = useInboxThreadMutations({
    activeId,
    activeSource,
    active,
    activeFirstParty,
    activeCounterpartLabel,
    openRef,
    openSourceRef,
    setThreads,
    setActiveThread,
    setMessages,
    setFirstPartyThreads,
    setFirstPartyMessages,
    setReplyError,
    loadThread,
    patchMailThread,
    refreshCounts,
    toast,
  });

  const openItem = (item: InboxListItem) => {
    revealPane();
    if (item.source === 'mail') void openThread(item.thread.id);
    else if (item.source === 'first-party') void openFirstPartyThread(item.thread.id);
    else void openNotification(item.notification);
  };

  const bulkAndKeys = useInboxBulkAndKeyboard({
    inboxItems,
    threads,
    activeId,
    activeSource,
    active,
    loadingThread,
    listRef,
    searchRef,
    openItem,
    closeItem,
    toggleStar,
    openCompose,
    setShortcutsOpen,
    setComposerFocus,
    setActionRequest,
    setRetryKey,
    toast,
  });

  return {
    openRef,
    openSourceRef,
    activeId,
    activeSource,
    active,
    activeThread,
    setActiveThread,
    activeFirstParty,
    activeCounterpartLabel,
    activeJobId,
    activeNotification,
    activeIndex: bulkAndKeys.activeIndex,
    updateReadError,
    messages,
    setMessages,
    firstPartyMessages,
    setFirstPartyMessages,
    bodies,
    loadingThread,
    threadError,
    setThreadError,
    replyError,
    composerFocus,
    composerReload,
    actionRequest,
    expanded,
    setExpanded,
    stageBusy,
    suggestion,
    setDismissedSuggest,
    linkBusy,
    selected: bulkAndKeys.selected,
    setSelected: bulkAndKeys.setSelected,
    mailRowIds: bulkAndKeys.mailRowIds,
    selectedIds: bulkAndKeys.selectedIds,
    bulkBusy: bulkAndKeys.bulkBusy,
    bulkTagOpen: bulkAndKeys.bulkTagOpen,
    setBulkTagOpen: bulkAndKeys.setBulkTagOpen,
    bulkPurgeArmed: bulkAndKeys.bulkPurgeArmed,
    setBulkPurgeArmed: bulkAndKeys.setBulkPurgeArmed,
    refreshOpenMailThread,
    refreshOpenFirstPartyThread,
    openThread,
    openFirstPartyThread,
    openNotification,
    revealPane,
    closeItem,
    patchMailThread,
    handleReply,
    onStage,
    linkSuggested,
    toggleStar,
    checkRow: bulkAndKeys.checkRow,
    runBulk: bulkAndKeys.runBulk,
    openItem,
    step: bulkAndKeys.step,
  };
}
