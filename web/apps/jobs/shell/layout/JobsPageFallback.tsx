import { Skeleton } from '@linearbits/design/components';

/**
 * A page that is still loading: the outline of a Jobs page (command row,
 * toolbar, a few cards) in place of a blank screen with a centred spinner, so
 * the page swaps in without a jump. It fades in after a beat, so a fast load
 * never flashes it. `label` is what a screen reader hears.
 */
export function JobsPageFallback({ label = 'Loading…' }: { label?: string }) {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-busy="true"
      data-testid="jobs-page-fallback"
      className="jobs-page-skeleton min-h-0 flex-1 overflow-hidden"
    >
      <span className="sr-only">{label}</span>
      <div
        aria-hidden
        className="mx-auto grid w-full max-w-[96rem] grid-cols-[minmax(0,1fr)] content-start gap-[var(--jobs-gap,0.75rem)] px-3 pt-[var(--jobs-pad,0.75rem)] sm:px-4"
      >
        <Skeleton className="jobs-page-skeleton__hero" />
        <div className="flex gap-2">
          <Skeleton className="h-8 w-24 rounded-lg" />
          <Skeleton className="h-8 w-20 rounded-lg" />
          <Skeleton className="hidden h-8 w-28 rounded-lg sm:block" />
        </div>
        <div className="grid gap-[var(--jobs-gap,0.75rem)] sm:grid-cols-2 lg:grid-cols-3">
          {[0, 1, 2].map((card) => (
            <div key={card} className="jobs-page-skeleton__card">
              <Skeleton className="h-3.5 w-2/5" />
              <Skeleton className="h-3 w-4/5" />
              <Skeleton className="h-3 w-3/5" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
