import {
  ChevronLeftIcon,
  ChevronRightIcon,
  ChevronsLeftIcon,
  ChevronsRightIcon,
} from 'lucide-react';
import { Button } from '@linearbits/shared/ui/formControls';

interface PaginationControlsProps {
  page: number;
  pageCount: number;
  itemCount: number;
  label: string;
  onPageChange: (page: number) => void;
}

export function PaginationControls({
  page,
  pageCount,
  itemCount,
  label,
  onPageChange,
}: PaginationControlsProps) {
  if (pageCount <= 1) return null;

  const goTo = (nextPage: number) => {
    onPageChange(Math.min(pageCount, Math.max(1, nextPage)));
  };

  return (
    <nav
      aria-label={`${label} pagination`}
      className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-edge pt-3"
    >
      {/* Visible caption only — the surrounding surface owns the single polite
          live region that announces page changes, so this one must not also
          announce (it would double up for screen readers). */}
      <p className="text-xs tabular-nums text-ink3">
        Page {page} of {pageCount} · {itemCount} {itemCount === 1 ? 'item' : 'items'}
      </p>
      <div className="flex items-center gap-1">
        <Button
          variant="quiet"
          size="sm"
          onClick={() => goTo(1)}
          disabled={page === 1}
          aria-label={`First ${label} page`}
        >
          <ChevronsLeftIcon className="h-3.5 w-3.5" aria-hidden />
          <span className="hidden sm:inline">First</span>
        </Button>
        <Button
          variant="quiet"
          size="sm"
          onClick={() => goTo(page - 1)}
          disabled={page === 1}
          aria-label={`Previous ${label} page`}
        >
          <ChevronLeftIcon className="h-3.5 w-3.5" aria-hidden />
          <span className="hidden sm:inline">Previous</span>
        </Button>
        <Button
          variant="quiet"
          size="sm"
          onClick={() => goTo(page + 1)}
          disabled={page === pageCount}
          aria-label={`Next ${label} page`}
        >
          <span className="hidden sm:inline">Next</span>
          <ChevronRightIcon className="h-3.5 w-3.5" aria-hidden />
        </Button>
        <Button
          variant="quiet"
          size="sm"
          onClick={() => goTo(pageCount)}
          disabled={page === pageCount}
          aria-label={`Last ${label} page`}
        >
          <span className="hidden sm:inline">Last</span>
          <ChevronsRightIcon className="h-3.5 w-3.5" aria-hidden />
        </Button>
      </div>
    </nav>
  );
}
