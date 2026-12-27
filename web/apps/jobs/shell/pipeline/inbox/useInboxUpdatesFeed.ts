import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { LIVE_READ } from '@jobs/platform/api/liveRead';
import { listInbox, type JobsNotification } from '@jobs/shell/hub/auto-apply/autoApplyApi';
import { PAGE_SIZE, isMailNotification, mergeFreshFirstPage } from './mailThreadsHelpers';

export type InboxFeed = 'mail' | 'employers' | 'updates';

export function useInboxUpdatesFeed({
  signedIn,
  searchText,
  retryKey,
  setError,
  reportFeed,
}: {
  signedIn: boolean;
  searchText: string;
  retryKey: number;
  setError: React.Dispatch<React.SetStateAction<string | null>>;
  /** Records this feed's own load failure, or that it loaded. */
  reportFeed: (feed: InboxFeed, message: string | null) => void;
}) {
  const runtime = useAppRuntime();
  const [updates, setUpdates] = useState<JobsNotification[]>([]);
  const [updatesUnread, setUpdatesUnread] = useState(0);
  const [updatesNextOffset, setUpdatesNextOffset] = useState(0);
  const [updatesHasMore, setUpdatesHasMore] = useState(false);
  const [updatesLoadingMore, setUpdatesLoadingMore] = useState(false);
  const [updatesLoading, setUpdatesLoading] = useState(true);
  const updatesLoadedRef = useRef(false);
  const updatesListVersionRef = useRef(0);
  const updatesScopeRef = useRef<string | null>(null);
  const updatesPagingRef = useRef(0);
  updatesPagingRef.current = updatesNextOffset;

  const updatesQuery = useQuery(
    {
      queryKey: ['jobs', 'inbox-updates', searchText, retryKey],
      queryFn: () => listInbox({ q: searchText, limit: PAGE_SIZE, source: 'updates' }),
      enabled: signedIn,
      ...LIVE_READ,
    },
    runtime.queryClient,
  );

  useEffect(() => {
    updatesListVersionRef.current += 1;
    const scope = `${signedIn}:${searchText}`;
    const keepOlderPages =
      updatesScopeRef.current === scope && updatesPagingRef.current > PAGE_SIZE;
    updatesScopeRef.current = scope;
    if (!keepOlderPages) {
      setUpdatesNextOffset(0);
      setUpdatesHasMore(false);
    }
    setUpdatesLoadingMore(false);
    if (!signedIn) {
      setUpdates([]);
      setUpdatesUnread(0);
      setUpdatesLoading(false);
      return;
    }
    if (!updatesLoadedRef.current && updatesQuery.isFetching) {
      setUpdatesLoading(true);
    }
    if (updatesQuery.isSuccess) {
      const response = updatesQuery.data;
      reportFeed('updates', null);
      setUpdates((previous) =>
        keepOlderPages
          ? mergeFreshFirstPage(response.notifications, previous)
          : response.notifications,
      );
      setUpdatesUnread(
        response.unreadUpdates ??
          response.notifications.filter(
            (notification) => !isMailNotification(notification) && !notification.readAt,
          ).length,
      );
      if (!keepOlderPages) {
        setUpdatesNextOffset(response.offset + response.notifications.length);
        setUpdatesHasMore(response.hasMore);
      }
      updatesLoadedRef.current = true;
      setUpdatesLoading(false);
    } else if (updatesQuery.isError) {
      const err = updatesQuery.error;
      reportFeed('updates', err instanceof Error ? err.message : 'Could not load updates');
      updatesLoadedRef.current = true;
      setUpdatesLoading(false);
    }
  }, [
    signedIn,
    searchText,
    retryKey,
    reportFeed,
    updatesQuery.data,
    updatesQuery.error,
    updatesQuery.isError,
    updatesQuery.isFetching,
    updatesQuery.isSuccess,
  ]);

  const loadMoreUpdates = async () => {
    if (updatesLoadingMore || !updatesHasMore) return;
    const version = updatesListVersionRef.current;
    const pageOffset = updatesNextOffset;
    setUpdatesLoadingMore(true);
    try {
      const response = await listInbox({
        q: searchText,
        limit: PAGE_SIZE,
        offset: pageOffset,
        source: 'updates',
      });
      if (version !== updatesListVersionRef.current) return;
      setUpdates((previous) => {
        const ids = new Set(previous.map((notification) => notification.id));
        return [
          ...previous,
          ...response.notifications.filter((notification) => !ids.has(notification.id)),
        ];
      });
      setUpdatesNextOffset(response.offset + response.notifications.length);
      setUpdatesHasMore(response.hasMore && response.notifications.length > 0);
    } catch (err) {
      if (version === updatesListVersionRef.current) {
        setError(err instanceof Error ? err.message : 'Could not load older updates');
      }
    } finally {
      if (version === updatesListVersionRef.current) setUpdatesLoadingMore(false);
    }
  };

  return {
    updates,
    setUpdates,
    updatesUnread,
    setUpdatesUnread,
    updatesHasMore,
    updatesLoadingMore,
    updatesLoading,
    loadMoreUpdates,
  };
}
