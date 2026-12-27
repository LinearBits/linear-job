import { useLayoutEffect, useState } from 'react';

export type AIApplyColumns = 1 | 2 | 3;

const TWO_COLUMNS_PX = 720;
const THREE_COLUMNS_PX = 1000;

/** Before the page is measured, and where it cannot be, the window decides. */
function columnsForWindow(): AIApplyColumns {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return 3;
  if (window.matchMedia('(min-width: 1280px)').matches) return 3;
  return window.matchMedia('(min-width: 1024px)').matches ? 2 : 1;
}

function columnsForWidth(width: number): AIApplyColumns {
  if (width <= 0) return columnsForWindow();
  if (width >= THREE_COLUMNS_PX) return 3;
  return width >= TWO_COLUMNS_PX ? 2 : 1;
}

/** How many columns fit the AI Apply page itself, whatever the side rails beside it take. */
export function useAIApplyColumns() {
  const [page, setPage] = useState<HTMLElement | null>(null);
  const [columns, setColumns] = useState<AIApplyColumns>(columnsForWindow);
  useLayoutEffect(() => {
    if (!page) return;
    const measure = () => setColumns(columnsForWidth(page.clientWidth));
    measure();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure);
      return () => window.removeEventListener('resize', measure);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(page);
    return () => observer.disconnect();
  }, [page]);
  return { columns, pageRef: setPage };
}
