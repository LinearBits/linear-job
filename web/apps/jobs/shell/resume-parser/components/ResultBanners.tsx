import { useEffect, useRef } from 'react';
import { CircleAlert, Loader2 } from 'lucide-react';
import { Btn, chromeText, cn, rescueFocus } from '@linearbits/sdk/ui';

const banner = cn(
  chromeText.sm,
  'flex items-center gap-2 rounded-[var(--radius)] border px-3 py-2',
);

/** Shown while a new analysis runs over a result that stays on screen. */
export function AnalyzingBanner({ modelName }: { readonly modelName: string }) {
  return (
    <div
      role="status"
      data-print="hide"
      className={cn(banner, 'border-[var(--eh-line)] bg-[var(--eh-soft)] text-ink2')}
    >
      <Loader2 aria-hidden="true" className="size-4 animate-spin motion-reduce:animate-none" />
      <span>
        <strong className="text-ink">Updating with {modelName}.</strong> The current result stays
        visible until the new analysis is ready.
      </span>
    </div>
  );
}

/** A failed re-analysis; when the retry that failed took focus with it, Try again takes it. */
export function AnalysisFailedBanner({
  error,
  onRetry,
}: {
  readonly error: string;
  readonly onRetry: () => void;
}) {
  const retryRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    rescueFocus(retryRef);
  }, []);
  return (
    <div role="alert" data-print="hide" className={cn(banner, 'border-bad/40 bg-badbg text-bad')}>
      <CircleAlert aria-hidden="true" className="size-4 shrink-0" />
      <span className="flex-1">
        <strong>Could not update this result.</strong> {error}
      </span>
      <Btn ref={retryRef} size="xs" onClick={onRetry}>
        Try again
      </Btn>
    </div>
  );
}

/** What the parser was unsure about, with a way into the editor to fix it. */
export function ReviewNotices({
  notices,
  corrected,
  onReview,
}: {
  readonly notices: readonly string[];
  /** The viewer has already saved corrections, so these notes may be resolved. */
  readonly corrected: boolean;
  readonly onReview: () => void;
}) {
  if (notices.length === 0) return null;
  return (
    <section
      aria-label={corrected ? 'Original parser notes' : 'Details to review'}
      className="flex flex-wrap items-start gap-3 rounded-[var(--radius)] border border-warn/40 bg-warnbg px-3 py-2.5"
    >
      <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warn" />
      <div className="min-w-[14rem] flex-1">
        <h2 className={cn(chromeText.sm, 'font-semibold text-ink')}>
          {corrected ? 'Original parser notes' : 'A few details need review'}
        </h2>
        {corrected && (
          <p className={cn(chromeText.xs, 'text-ink2')}>
            These notes came from the initial parse and may already be resolved by your corrections.
          </p>
        )}
        <ul className={cn(chromeText.xs, 'mt-1 list-disc space-y-0.5 ps-4 text-ink2')}>
          {notices.map((notice) => (
            <li key={notice}>{notice}</li>
          ))}
        </ul>
      </div>
      <Btn size="xs" data-print="hide" onClick={onReview}>
        {corrected ? 'Review corrections' : 'Review details'}
      </Btn>
    </section>
  );
}
