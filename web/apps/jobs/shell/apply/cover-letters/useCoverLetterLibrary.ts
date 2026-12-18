import { useCallback, useEffect, useRef, useState } from 'react';
import { pageCoverLetters, type CoverLetter } from '@jobs/shell/hub/auto-apply/autoApplyApi';
import { LETTER_PAGE_SIZE } from './coverLetterHelpers';

/** Paginated, debounced saved cover letters list state. */
export function useCoverLetterLibrary(signedIn: boolean) {
  const [letters, setLetters] = useState<CoverLetter[]>([]);
  const [savedSearch, setSavedSearch] = useState('');
  const [loadedSearch, setLoadedSearch] = useState('');
  const [hasMoreLetters, setHasMoreLetters] = useState(false);
  const [nextOffset, setNextOffset] = useState(0);
  const [searching, setSearching] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);
  const requestVersion = useRef(0);

  const resultsCurrent = savedSearch.trim() === loadedSearch;

  const loadFirstPage = useCallback(async (search: string) => {
    const version = ++requestVersion.current;
    try {
      const page = await pageCoverLetters({ search, limit: LETTER_PAGE_SIZE });
      if (version === requestVersion.current) {
        setLetters(page.coverLetters);
        setHasMoreLetters(page.hasMore);
        setNextOffset(page.coverLetters.length);
        setLoadedSearch(search);
        setListError(null);
      }
    } catch (err) {
      if (version === requestVersion.current) {
        setListError(err instanceof Error ? err.message : 'Could not load cover letters');
      }
    }
  }, []);

  const refresh = () => loadFirstPage(savedSearch.trim());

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
        setLetters((previous) => {
          const seen = new Set(previous.map((letter) => letter.id));
          return [...previous, ...page.coverLetters.filter((letter) => !seen.has(letter.id))];
        });
        setNextOffset((offset) => offset + page.coverLetters.length);
        setHasMoreLetters(page.hasMore);
        setListError(null);
      }
    } catch (err) {
      if (version === requestVersion.current) {
        setListError(err instanceof Error ? err.message : 'Could not load more cover letters');
      }
    } finally {
      setLoadingMore(false);
    }
  };

  useEffect(() => {
    if (!signedIn) {
      setLetters([]);
      setHasMoreLetters(false);
      setNextOffset(0);
      setLoadedSearch('');
      setLoading(false);
      return;
    }
    let alive = true;
    const requestCounter = requestVersion;
    setSearching(true);
    const timer = window.setTimeout(
      () => {
        void loadFirstPage(savedSearch.trim()).finally(() => {
          if (alive) {
            setLoading(false);
            setSearching(false);
          }
        });
      },
      savedSearch ? 200 : 0,
    );
    return () => {
      alive = false;
      window.clearTimeout(timer);
      requestCounter.current++;
    };
  }, [signedIn, savedSearch, loadFirstPage]);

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
