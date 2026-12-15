import { useCallback, useEffect, useState } from 'react';

const SEARCH_SETTLE_MS = 250;

/**
 * An employer search box. `query` is what the box shows; `search` is what the
 * list asks the server for: trimmed (a space between words never refetches)
 * and settled a moment after the last keystroke, so typing a name sends one
 * request, not one per letter. `searchNow` (Enter, a saved view, Clear) skips
 * the wait.
 */
export function useSettledSearch(): {
  query: string;
  search: string;
  setQuery: (next: string) => void;
  searchNow: (next: string) => void;
} {
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');

  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(query.trim()), SEARCH_SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [query]);

  const searchNow = useCallback((next: string) => {
    setQuery(next);
    setSearch(next.trim());
  }, []);

  return { query, search, setQuery, searchNow };
}
