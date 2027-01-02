import { Suspense, useEffect, type ComponentProps } from 'react';
import { afterRoutePaint } from '@/lib/runtime/afterRoutePaint';
import { preloadableLazy } from '@/shell/preloadableLazy';
import type { ApplicationDetail } from './ApplicationDetail';
import { applicationTitle } from './applicationText';

type DetailProps = ComponentProps<typeof ApplicationDetail>;

const LazyDetail = preloadableLazy<DetailProps>(() =>
  import('./ApplicationDetail').then((m) => m.ApplicationDetail),
);

export function preloadApplicationDetail(): void {
  void LazyDetail.preload();
}

/** Fetch the panel at once for an address that names an application, else once the page is idle. */
export function useApplicationDetailPreload(named: boolean): void {
  useEffect(() => {
    if (named) {
      preloadApplicationDetail();
      return;
    }
    return afterRoutePaint(preloadApplicationDetail);
  }, [named]);
}

/** One application's panel. Its code loads apart from the board's. */
export function ApplicationDetailPanel(props: DetailProps) {
  const loading = `Loading ${applicationTitle(props.app)}…`;
  return (
    <Suspense
      fallback={
        props.embedded ? (
          <p role="status" className="text-[length:var(--fs-xs)] text-ink3">
            {loading}
          </p>
        ) : (
          <div
            data-hue="amber"
            className="jobs-overlay jobs-app fixed inset-0 z-[70] flex items-end justify-end sm:items-stretch sm:p-2"
          >
            <div className="jobs-dialog-backdrop absolute inset-0" aria-hidden />
            <p
              role="status"
              className="jobs-sheet relative h-full w-full max-w-[min(52rem,100vw)] rounded-[calc(var(--radius)+0.375rem)] border-t-2 border-t-[var(--jh)] bg-surface-100 p-4 text-[length:var(--fs-xs)] text-ink3 max-sm:mt-auto max-sm:h-[75dvh] max-sm:max-h-[92dvh] max-sm:rounded-t-2xl max-sm:rounded-b-none max-sm:border-x-0 max-sm:border-b-0"
            >
              {loading}
            </p>
          </div>
        )
      }
    >
      <LazyDetail {...props} />
    </Suspense>
  );
}
