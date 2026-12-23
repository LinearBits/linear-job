import { CircleAlertIcon } from 'lucide-react';
import { Btn, chromeText, cn } from '@linearbits/sdk/ui';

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
      aria-label={corrected ? 'Notes from the first reading' : 'Details to review'}
      className="flex flex-wrap items-start gap-3 rounded-[var(--radius)] border border-warn/40 bg-warnbg px-3 py-2.5"
    >
      <CircleAlertIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warn" />
      <div className="min-w-[14rem] flex-1">
        <h2 className={cn(chromeText.sm, 'font-semibold text-ink')}>
          {corrected ? 'Notes from the first reading' : 'A few details need review'}
        </h2>
        {corrected && (
          <p className={cn(chromeText.xs, 'text-ink2')}>
            Your corrections may already have settled these.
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
