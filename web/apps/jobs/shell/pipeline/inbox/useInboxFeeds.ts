import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { LIVE_READ } from '@jobs/platform/api/liveRead';
import type { InboxFolderParam } from '@jobs/jobsPaths';
import { subscribeNotificationEvents } from '@jobs/platform/api/notificationApi';
import { getApplication } from '@jobs/shell/jobs/data/jobsApi';
import {
  listFirstPartyMessageThreads,
  listMailThreads,
  markAllFirstPartyMessageThreadsRead,
  markAllInboxRead,
  markAllMailRead,
  type EmailThread,
  type FirstPartyMessageThread,
} from '@jobs/shell/hub/auto-apply/autoApplyApi';
import { useApplyInboxHealth } from './useApplyInboxHealth';
import { type InboxFeed, useInboxUpdatesFeed } from './useInboxUpdatesFeed';
import {
  EMPTY_MAIL_COUNTS,
  getMailCounts,
  getMailSignature,
  type MailCounts,
} from './mailActionsApi';
import { parseMailSearch } from './mailSearch';
import {
  EVENT_REFRESH_MS,
  PAGE_SIZE,
  displayNotificationBody,
  isMailNotification,
  mailFolderParam,
  mergeFreshFirstPage,
  type InboxListItem,
  type InboxSource,
} from './mailThreadsHelpers';
import { MAIL_SIGNATURE_QUERY_KEY } from './mailSignature';

interface UseInboxFeedsParams {
  signedIn: boolean;
  initialFolder: InboxFolderParam;
  initialApplicationId: string;
  activeId: string | null;
  openRef: React.MutableRefObject<string | null>;
  openSourceRef: React.MutableRefObject<InboxSource | null>;
  refreshOpenMailRef: React.MutableRefObject<(id: string) => Promise<void>>;
  refreshOpenFirstPartyRef: React.MutableRefObject<(id: string) => Promise<void>>;
  markMessagesRead: () => void;
  markFirstPartyMessagesRead: () => void;
  onViewChange?: ((view: { folder: InboxFolderParam; app: string }) => void) | undefined;
  onUnreadChange?: ((unread: number) => void) | undefined;
}

export function useInboxFeeds({
  signedIn,
  initialFolder,
  initialApplicationId,
  activeId,
  openRef,
  openSourceRef,
  refreshOpenMailRef,
  refreshOpenFirstPartyRef,
  markMessagesRead,
  markFirstPartyMessagesRead,
  onViewChange,
  onUnreadChange,
}: UseInboxFeedsParams) {
  const runtime = useAppRuntime();
  const [threads, setThreads] = useState<EmailThread[]>([]);
  const [total, setTotal] = useState(0);
  const [unread, setUnread] = useState(0);
  const [counts, setCounts] = useState<MailCounts>(EMPTY_MAIL_COUNTS);
  const [firstPartyThreads, setFirstPartyThreads] = useState<FirstPartyMessageThread[]>([]);
  const [firstPartyUnread, setFirstPartyUnread] = useState(0);
  const [firstPartyTotal, setFirstPartyTotal] = useState(0);
  const [firstPartyNextOffset, setFirstPartyNextOffset] = useState(0);
  const [firstPartyLoadingMore, setFirstPartyLoadingMore] = useState(false);
  const [retryKey, setRetryKey] = useState(0);
  const { applyName, forwardingActive, sendBlock, applyAddress } = useApplyInboxHealth(
    signedIn,
    retryKey,
  );
  const [signature, setSignature] = useState('');
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(true);
  const [firstPartyLoading, setFirstPartyLoading] = useState(true);
  const [folder, setFolder] = useState<InboxFolderParam>(initialFolder);
  const [appFilter, setAppFilter] = useState(initialApplicationId);
  const [error, setError] = useState<string | null>(null);
  const [label, setLabel] = useState('');
  // Three feeds and user actions share one banner: a good answer from one must not hide another's failure.
  const feedErrorsRef = useRef<Record<InboxFeed | 'actions', string | null>>({
    mail: null,
    employers: null,
    updates: null,
    actions: null,
  });
  const readAllInFlightRef = useRef(false);
  const firstPartyLoadingMoreRef = useRef(false);
  const reportFeed = useCallback((feed: InboxFeed | 'actions', message: string | null) => {
    const errors = feedErrorsRef.current;
    if (message === null && errors[feed] === null && feed !== 'mail') return;
    errors[feed] = message;
    setError(errors.actions ?? errors.mail ?? errors.employers ?? errors.updates);
  }, []);
  const setErrorAndSync = useCallback<React.Dispatch<React.SetStateAction<string | null>>>(
    (next) => {
      setError((previous) => {
        const value = typeof next === 'function' ? next(previous) : next;
        if (value === null) {
          feedErrorsRef.current.actions = null;
        }
        return value;
      });
    },
    [],
  );

  const mailLoadedRef = useRef(false);
  const countsAbortRef = useRef<AbortController | null>(null);
  const countsVersionRef = useRef(0);
  const firstPartyLoadedRef = useRef(false);
  const firstPartyListVersionRef = useRef(0);
  const firstPartyScopeRef = useRef<string | null>(null);
  const firstPartyPagingRef = useRef(0);
  firstPartyPagingRef.current = firstPartyNextOffset;

  const parsed = useMemo(() => parseMailSearch(query), [query]);
  const {
    updates,
    setUpdates,
    updatesUnread,
    setUpdatesUnread,
    updatesHasMore,
    updatesLoadingMore,
    updatesLoading,
    loadMoreUpdates,
  } = useInboxUpdatesFeed({
    signedIn,
    searchText: parsed.text,
    retryKey,
    setError,
    reportFeed,
  });
  const effectiveFolder: InboxFolderParam = parsed.folder ?? folder;
  const effectiveLabel = parsed.label || label;
  const mixedSources =
    (effectiveFolder === 'inbox' || effectiveFolder === 'unread') &&
    !effectiveLabel &&
    !appFilter &&
    !parsed.from;
  const unreadOnly = effectiveFolder === 'unread';

  useEffect(() => {
    onViewChange?.({ folder, app: appFilter });
  }, [folder, appFilter, onViewChange]);

  const appNamedByList = threads.some((thread) => thread.applicationId === appFilter);
  const filterRoleQuery = useQuery(
    {
      queryKey: ['jobs', 'inbox-filter-role', appFilter],
      queryFn: () => getApplication(appFilter),
      enabled: signedIn && Boolean(appFilter) && !appNamedByList,
      staleTime: 0,
    },
    runtime.queryClient,
  );
  const filterRoleName = filterRoleQuery.data
    ? [filterRoleQuery.data.jobTitle, filterRoleQuery.data.jobCompany].filter(Boolean).join(' · ')
    : '';

  const refreshCounts = useCallback(() => {
    countsAbortRef.current?.abort();
    countsAbortRef.current = null;
    if (!signedIn) return;
    const ctrl = new AbortController();
    countsAbortRef.current = ctrl;
    const version = ++countsVersionRef.current;
    getMailCounts(ctrl.signal)
      .then((next) => {
        if (!ctrl.signal.aborted && version === countsVersionRef.current) {
          setCounts(next);
        }
      })
      .catch(() => {});
  }, [signedIn]);

  useEffect(() => {
    refreshCounts();
    return () => {
      countsAbortRef.current?.abort();
      countsAbortRef.current = null;
    };
  }, [refreshCounts, retryKey]);

  const signatureQuery = useQuery(
    {
      queryKey: MAIL_SIGNATURE_QUERY_KEY,
      queryFn: ({ signal }) => getMailSignature(signal),
      enabled: signedIn,
      ...LIVE_READ,
    },
    runtime.queryClient,
  );
  useEffect(() => {
    if (signatureQuery.data !== undefined) setSignature(signatureQuery.data);
  }, [signatureQuery.data]);

  useEffect(() => {
    const t = setTimeout(() => {
      setQuery(q.trim());
      setOffset(0);
    }, 250);
    return () => clearTimeout(t);
  }, [q]);

  const shownFolderRef = useRef(effectiveFolder);
  const mailQuery = useQuery(
    {
      queryKey: [
        'jobs',
        'inbox-mail-threads',
        effectiveFolder,
        unreadOnly,
        effectiveLabel,
        appFilter,
        parsed.text,
        parsed.from,
        offset,
        retryKey,
      ],
      queryFn: ({ signal }) =>
        listMailThreads({
          q: parsed.text,
          label: effectiveLabel,
          limit: PAGE_SIZE,
          offset,
          folder: mailFolderParam(effectiveFolder),
          ...(unreadOnly ? { unread: true } : {}),
          ...(appFilter ? { application: appFilter } : {}),
          ...(parsed.from ? { from: parsed.from } : {}),
          signal,
        }),
      enabled: signedIn,
      ...LIVE_READ,
    },
    runtime.queryClient,
  );

  useEffect(() => {
    if (!signedIn) {
      setThreads([]);
      setTotal(0);
      setUnread(0);
      setLoading(false);
      return;
    }
    // Never show one folder's rows under another folder's name: Trash offers "Delete forever".
    if (mailQuery.isPending && shownFolderRef.current !== effectiveFolder) {
      setThreads([]);
      setTotal(0);
      mailLoadedRef.current = false;
    }
    shownFolderRef.current = effectiveFolder;
    if (!mailLoadedRef.current && mailQuery.isFetching) setLoading(true);
    if (mailQuery.isSuccess) {
      const res = mailQuery.data;
      setThreads(res.threads);
      setTotal(res.total);
      setUnread(res.unread);
      reportFeed('mail', null);
      const openId = openRef.current;
      if (
        openId &&
        openSourceRef.current === 'mail' &&
        res.threads.some((thread) => thread.id === openId && thread.unreadCount > 0)
      ) {
        void refreshOpenMailRef.current(openId);
      }
      mailLoadedRef.current = true;
      setLoading(false);
    } else if (mailQuery.isError) {
      const err = mailQuery.error;
      reportFeed('mail', err instanceof Error ? err.message : 'Could not load mail');
      mailLoadedRef.current = true;
      setLoading(false);
    }
  }, [
    signedIn,
    mailQuery.data,
    mailQuery.error,
    mailQuery.isError,
    mailQuery.isFetching,
    mailQuery.isPending,
    mailQuery.isSuccess,
    effectiveFolder,
    openRef,
    openSourceRef,
    refreshOpenMailRef,
    reportFeed,
  ]);

  const firstPartyQuery = useQuery(
    {
      queryKey: ['jobs', 'inbox-first-party-threads', parsed.text, retryKey],
      queryFn: () => listFirstPartyMessageThreads({ q: parsed.text, limit: PAGE_SIZE, offset: 0 }),
      enabled: signedIn,
      ...LIVE_READ,
    },
    runtime.queryClient,
  );

  useEffect(() => {
    const scope = `${signedIn}:${parsed.text}`;
    const scopeChanged = firstPartyScopeRef.current !== scope;
    const keepOlderPages = !scopeChanged && firstPartyPagingRef.current > PAGE_SIZE;
    if (scopeChanged) {
      firstPartyScopeRef.current = scope;
      firstPartyListVersionRef.current += 1;
      firstPartyLoadingMoreRef.current = false;
      setFirstPartyTotal(0);
      setFirstPartyNextOffset(0);
      setFirstPartyLoadingMore(false);
    }
    if (!signedIn) {
      setFirstPartyThreads([]);
      setFirstPartyUnread(0);
      setFirstPartyLoading(false);
      return;
    }
    if (!firstPartyLoadedRef.current && firstPartyQuery.isFetching) setFirstPartyLoading(true);
    if (firstPartyQuery.isSuccess) {
      const response = firstPartyQuery.data;
      reportFeed('employers', null);
      setFirstPartyThreads((previous) =>
        keepOlderPages ? mergeFreshFirstPage(response.threads, previous) : response.threads,
      );
      setFirstPartyUnread(response.unread);
      setFirstPartyTotal(response.total);
      if (!keepOlderPages && !firstPartyLoadingMoreRef.current) {
        setFirstPartyNextOffset(response.offset + response.threads.length);
      }
      const openId = openRef.current;
      if (
        openId &&
        openSourceRef.current === 'first-party' &&
        response.threads.some((thread) => thread.id === openId && thread.unreadCount > 0)
      ) {
        void refreshOpenFirstPartyRef.current(openId);
      }
      firstPartyLoadedRef.current = true;
      setFirstPartyLoading(false);
    } else if (firstPartyQuery.isError) {
      const err = firstPartyQuery.error;
      reportFeed(
        'employers',
        err instanceof Error ? err.message : 'Could not load employer conversations',
      );
      firstPartyLoadedRef.current = true;
      setFirstPartyLoading(false);
    }
  }, [
    signedIn,
    parsed.text,
    retryKey,
    firstPartyQuery.data,
    firstPartyQuery.error,
    firstPartyQuery.isError,
    firstPartyQuery.isFetching,
    firstPartyQuery.isSuccess,
    openRef,
    openSourceRef,
    refreshOpenFirstPartyRef,
    reportFeed,
  ]);

  const loadMoreFirstParty = async () => {
    if (firstPartyLoadingMoreRef.current || firstPartyLoadingMore || firstPartyNextOffset >= firstPartyTotal) {
      return;
    }
    const version = firstPartyListVersionRef.current;
    const pageOffset = firstPartyNextOffset;
    firstPartyLoadingMoreRef.current = true;
    setFirstPartyLoadingMore(true);
    try {
      const response = await listFirstPartyMessageThreads({
        q: parsed.text,
        limit: PAGE_SIZE,
        offset: pageOffset,
      });
      if (version !== firstPartyListVersionRef.current) return;
      setFirstPartyThreads((previous) => {
        const ids = new Set(previous.map((thread) => thread.id));
        return [...previous, ...response.threads.filter((thread) => !ids.has(thread.id))];
      });
      setFirstPartyTotal(response.total);
      setFirstPartyNextOffset(
        response.threads.length > 0 ? pageOffset + response.threads.length : response.total,
      );
    } catch (err) {
      if (version === firstPartyListVersionRef.current) {
        reportFeed('actions', err instanceof Error ? err.message : 'Could not load older conversations');
      }
    } finally {
      if (version === firstPartyListVersionRef.current) {
        firstPartyLoadingMoreRef.current = false;
        setFirstPartyLoadingMore(false);
      }
    }
  };

  useEffect(() => {
    if (!signedIn) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const unsubscribe = subscribeNotificationEvents({
      onEvent: () => {
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => setRetryKey((value) => value + 1), EVENT_REFRESH_MS);
      },
    });
    return () => {
      if (timer) clearTimeout(timer);
      unsubscribe();
    };
  }, [signedIn]);

  const visibleUpdates = useMemo(() => {
    const needle = parsed.text.toLocaleLowerCase();
    return updates.filter((notification) => {
      if (isMailNotification(notification)) return false;
      if (!needle) return true;
      return `${notification.title} ${displayNotificationBody(notification.body)}`
        .toLocaleLowerCase()
        .includes(needle);
    });
  }, [parsed.text, updates]);

  const inboxItems = useMemo<InboxListItem[]>(() => {
    const items: InboxListItem[] = threads.map((thread) => ({
      key: `mail:${thread.id}`,
      source: 'mail',
      at: thread.lastMessageAt,
      thread,
    }));
    if (offset === 0 && mixedSources) {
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
  }, [activeId, firstPartyThreads, mixedSources, offset, threads, unreadOnly, visibleUpdates]);

  const totalUnread = unread + firstPartyUnread + updatesUnread;

  useEffect(() => {
    if (loading || firstPartyLoading || updatesLoading) return;
    onUnreadChange?.(totalUnread);
  }, [firstPartyLoading, loading, onUnreadChange, totalUnread, updatesLoading]);

  const changeFolder = (next: InboxFolderParam) => {
    setFolder(next);
    setLabel('');
    setOffset(0);
    if (parsed.folder) setQ((value) => value.replace(/\b(is|in):\S+/gi, '').trim());
  };

  const changeLabel = (next: string) => {
    setLabel(next);
    setOffset(0);
    if (next && (folder === 'unread' || folder === 'trash')) setFolder('inbox');
  };

  const handleReadAll = async () => {
    if (readAllInFlightRef.current) return;
    readAllInFlightRef.current = true;
    try {
      const results = await Promise.allSettled([
        markAllMailRead(),
        markAllInboxRead(),
        markAllFirstPartyMessageThreadsRead(),
      ]);
      if (results.every((result) => result.status === 'rejected')) {
        throw new Error('No inbox source could be marked read');
      }
      if (results[0]?.status === 'fulfilled') {
        setThreads((prev) => prev.map((t) => ({ ...t, unreadCount: 0 })));
        markMessagesRead();
        setUnread(0);
      }
      if (results[1]?.status === 'fulfilled') {
        setUpdates((previous) =>
          previous.map((notification) => ({
            ...notification,
            readAt: notification.readAt ?? new Date().toISOString(),
          })),
        );
        setUpdatesUnread(0);
      }
      if (results[2]?.status === 'fulfilled') {
        setFirstPartyThreads((previous) =>
          previous.map((thread) => ({ ...thread, unreadCount: 0 })),
        );
        markFirstPartyMessagesRead();
        setFirstPartyUnread(0);
      }
      refreshCounts();
      if (results.some((result) => result.status === 'rejected')) {
        reportFeed('actions', 'Some inbox sources could not be marked read. Retry to finish.');
      } else {
        reportFeed('actions', null);
      }
    } catch (err) {
      reportFeed('actions', err instanceof Error ? err.message : 'Could not mark all as read');
    } finally {
      readAllInFlightRef.current = false;
    }
  };

  const appFilterThread = appFilter
    ? threads.find((thread) => thread.applicationId === appFilter)
    : undefined;
  const appFilterLabel = appFilterThread
    ? [appFilterThread.jobTitle, appFilterThread.jobCompany].filter(Boolean).join(' · ')
    : filterRoleName || 'this role';

  return {
    applyName,
    threads,
    setThreads,
    total,
    setUnread,
    counts,
    firstPartyThreads,
    setFirstPartyThreads,
    setFirstPartyUnread,
    firstPartyTotal,
    firstPartyNextOffset,
    firstPartyLoadingMore,
    setUpdates,
    setUpdatesUnread,
    updatesHasMore,
    updatesLoadingMore,
    forwardingActive,
    sendBlock,
    applyAddress,
    signature,
    setSignature,
    q,
    setQ,
    query,
    offset,
    setOffset,
    initialLoading: loading || firstPartyLoading || updatesLoading,
    setRetryKey,
    folder,
    appFilter,
    setAppFilter,
    appFilterLabel,
    error,
    setError: setErrorAndSync,
    label,
    setLabel,
    parsed,
    effectiveFolder,
    effectiveLabel,
    mixedSources,
    inboxItems,
    totalUnread,
    refreshCounts,
    loadMoreFirstParty,
    loadMoreUpdates,
    changeFolder,
    changeLabel,
    handleReadAll,
  };
}
