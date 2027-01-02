import { useCallback, useEffect, useRef, useState } from 'react';
import { useDebouncedValue } from '@jobs/hooks/useDebouncedValue';
import {
  getNetworkOverview,
  type NetworkContactOverview,
  type NetworkFilter,
  type NetworkOverviewPage,
} from '@jobs/shell/jobs/data/featuresApi';

export const NETWORK_PAGE_SIZE = 50;

type Summary = Omit<NetworkOverviewPage, 'contacts'>;

export interface NetworkContacts {
  /** Every page loaded so far; null until the first one arrives. */
  contacts: NetworkContactOverview[] | null;
  summary: Summary | null;
  failed: boolean;
  loadingMore: boolean;
  /** A new search, filter or refresh is being read; the next page waits for it. */
  resetting: boolean;
  hasMore: boolean;
  reload: () => void;
  loadMore: () => void;
  updateContact: (id: string, change: Partial<NetworkContactOverview>) => void;
}

/**
 * The ranked network a page at a time. Search and the filter run on the
 * server, so they reach contacts that are not loaded yet.
 */
export function useNetworkContacts(
  enabled: boolean,
  filter: NetworkFilter,
  search: string,
  onError: () => void,
  pageSize = NETWORK_PAGE_SIZE,
): NetworkContacts {
  const q = useDebouncedValue(search.trim(), 250);
  const [contacts, setContacts] = useState<NetworkContactOverview[] | null>(null);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [failed, setFailed] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [version, setVersion] = useState(0);
  const request = useRef(0);
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  const take = useCallback((page: NetworkOverviewPage, append: boolean) => {
    const { contacts: rows, ...rest } = page;
    setContacts((previous) => {
      if (!append || !previous) return rows;
      const seen = new Set(previous.map((row) => row.id));
      return [...previous, ...rows.filter((row) => !seen.has(row.id))];
    });
    setSummary(rest);
    setFailed(false);
  }, []);

  useEffect(() => {
    if (!enabled) {
      request.current += 1;
      setContacts(null);
      setSummary(null);
      setLoadingMore(false);
      setResetting(false);
      return;
    }
    const id = ++request.current;
    setLoadingMore(false);
    setResetting(true);
    void getNetworkOverview({ limit: pageSize, q, filter }).then(
      (page) => {
        if (id !== request.current) return;
        setResetting(false);
        take(page, false);
      },
      () => {
        if (id !== request.current) return;
        setResetting(false);
        // A failed first read says so; a failed refresh keeps the list shown.
        setFailed(true);
        onErrorRef.current();
      },
    );
  }, [enabled, filter, pageSize, q, take, version]);

  const loaded = contacts?.length ?? 0;
  const hasMore = Boolean(summary && contacts && loaded < summary.total);

  // The list on screen may still be the one before a new search or filter, so
  // its length is no offset into the new one: the next page waits for the reset.
  const loadMore = useCallback(() => {
    if (!hasMore || loadingMore || resetting) return;
    const id = request.current;
    setLoadingMore(true);
    void getNetworkOverview({ limit: pageSize, offset: loaded, q, filter }).then(
      (page) => {
        if (id !== request.current) return;
        setLoadingMore(false);
        take(page, true);
      },
      () => {
        if (id !== request.current) return;
        setLoadingMore(false);
        onErrorRef.current();
      },
    );
  }, [filter, hasMore, loaded, loadingMore, pageSize, q, resetting, take]);

  const reload = useCallback(() => setVersion((value) => value + 1), []);

  const updateContact = useCallback((id: string, change: Partial<NetworkContactOverview>) => {
    setContacts((previous) =>
      previous ? previous.map((row) => (row.id === id ? { ...row, ...change } : row)) : previous,
    );
  }, []);

  return {
    contacts,
    summary,
    failed,
    loadingMore,
    resetting,
    hasMore,
    reload,
    loadMore,
    updateContact,
  };
}
