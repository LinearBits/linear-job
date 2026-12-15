import { useCallback, useEffect, useRef } from 'react';
import type { Application } from '@jobs/shell/jobs/data/jobsApi';

/**
 * The row an edit started from: it follows `row` while nothing is edited and
 * holds once `editing`, so a save made against it notices changes made
 * elsewhere meanwhile (the Companion, another tab, a reload). `rebase` moves it
 * to a row this editor saved itself.
 */
export function useEditBase(row: Application, editing: boolean) {
  const base = useRef(row);
  useEffect(() => {
    if (!editing || base.current.id !== row.id) base.current = row;
  });
  const get = useCallback(() => base.current, []);
  const rebase = useCallback((saved: Application | undefined) => {
    if (saved && saved.id === base.current.id) base.current = saved;
  }, []);
  return { get, rebase };
}
