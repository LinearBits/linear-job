import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { pageCoverLetters, type CoverLetter } from '@jobs/shell/hub/auto-apply/autoApplyApi';
import { LETTER_PAGE_SIZE } from './coverLetterHelpers';

interface CoverLettersQueryData {
  coverLetters: CoverLetter[];
  hasMore: boolean;
  nextOffset: number;
  loadedSearch: string;
}

/** Paginated, debounced saved cover letters list state. */
export function useCoverLetterLibrary(signedIn: boolean) {
  const { queryClient } = useAppRuntime();
  const [savedSearch, setSavedSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);
  const requestVersion = useRef(0);

  const trimmedSearch = savedSearch.trim();
  const effectiveSearch = trimmedSearch ? debouncedSearch : '';

  useEffect(() => {
    if (!trimmedSearch) {
      setDebouncedSearch('');
      return;
    }
    const timer = window.setTimeout(() => setDebouncedSearch(trimmedSearch), 200);
    return () => window.clearTimeout(timer);
  }, [trimmedSearch]);

  const queryKey = useMemo(
    () => ['jobs', 'apply', 'cover-letters', effectiveSearch] as const,
    [effectiveSearch],
  );

  const query = useQuery<CoverLettersQueryData>(
    {
      queryKey,
      enabled: signedIn,
      staleTime: 30_000,
      placeholderData: keepPreviousData,
      queryFn: async () => {
        const version = ++requestVersion.current;
        const page = await pageCoverLetters({ search: effectiveSearch, limit: LETTER_PAGE_SIZE });
        if (version !== requestVersion.current) {
          throw new Error('Superseded cover letter request');
        }
        return {
          coverLetters: page.coverLetters,
          hasMore: page.hasMore,
          nextOffset: page.coverLetters.length,
          loadedSearch: effectiveSearch,
        };
      },
    },
    queryClient,
  );

  const loadedSearch = signedIn ? (query.data?.loadedSearch ?? '') : '';
  const resultsCurrent = trimmedSearch === loadedSearch;
  const letters = signedIn ? (query.data?.coverLetters ?? []) : [];
  const hasMoreLetters = signedIn ? (query.data?.hasMore ?? false) : false;
  const nextOffset = signedIn ? (query.data?.nextOffset ?? 0) : 0;
  const searching =
    signedIn && (trimmedSearch !== effectiveSearch || (query.isFetching && !resultsCurrent));
  const loading = signedIn && query.isPending;
  const listError = !signedIn
    ? null
    : (loadMoreError ??
      (query.error
        ? query.error instanceof Error
          ? query.error.message
          : 'Could not load cover letters'
        : null));

  const setLetters: Dispatch<SetStateAction<CoverLetter[]>> = useCallback(
    (updater) => {
      queryClient.setQueryData<CoverLettersQueryData>(queryKey, (previous) => {
        const current = previous?.coverLetters ?? [];
        const next = typeof updater === 'function' ? updater(current) : updater;
        return previous
          ? { ...previous, coverLetters: next }
          : {
              coverLetters: next,
              hasMore: false,
              nextOffset: next.length,
              loadedSearch: effectiveSearch,
            };
      });
    },
    [effectiveSearch, queryClient, queryKey],
  );

  const refresh = () => {
    setLoadMoreError(null);
    return query.refetch();
  };

  const loadMore = async () => {
    if (loadingMore || searching || !hasMoreLetters || !resultsCurrent) return;
    const version = requestVersion.current;
    setLoadingMore(true);
    try {
      const page = await pageCoverLetters({
        search: loadedSearch,
        limit: LETTER_PAGE_SIZE,
        offset: nextOffset,
      });
      if (version === requestVersion.current) {
        queryClient.setQueryData<CoverLettersQueryData>(queryKey, (previous) => {
          const prevLetters = previous?.coverLetters ?? [];
          const seen = new Set(prevLetters.map((letter) => letter.id));
          return {
            coverLetters: [
              ...prevLetters,
              ...page.coverLetters.filter((letter) => !seen.has(letter.id)),
            ],
            nextOffset: (previous?.nextOffset ?? nextOffset) + page.coverLetters.length,
            hasMore: page.hasMore,
            loadedSearch,
          };
        });
        setLoadMoreError(null);
      }
    } catch (err) {
      if (version === requestVersion.current) {
        setLoadMoreError(
          err instanceof Error ? err.message : 'Could not load more cover letters',
        );
      }
    } finally {
      setLoadingMore(false);
    }
  };

  return {
    letters,
    setLetters,
    savedSearch,
    setSavedSearch,
    hasMoreLetters,
    searching,
    loadingMore,
    loading,
    listError,
    resultsCurrent,
    refresh,
    loadMore,
  };
}
