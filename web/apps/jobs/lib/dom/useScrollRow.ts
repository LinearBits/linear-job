import { useEffect, type RefObject } from 'react';
import { observeScrollRow, revealInRow } from './scrollRow';

/**
 * A row of pills or tabs that scrolls sideways on narrow screens: marks the row
 * with `data-scroll-edges` ("start", "end") while content hides past an edge.
 */
export function useScrollRow(
  ref: RefObject<HTMLElement | null>,
  current?: { selector: string; key: unknown },
): void {
  useEffect(() => {
    const row = ref.current;
    if (!row) return;
    return observeScrollRow(row);
  }, [ref]);

  const selector = current?.selector;
  const key = current?.key;
  useEffect(() => {
    const row = ref.current;
    if (!row || !selector) return;
    const item = row.querySelector<HTMLElement>(selector);
    if (item) revealInRow(row, item);
  }, [ref, selector, key]);
}
