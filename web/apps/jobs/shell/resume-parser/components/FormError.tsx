import { useEffect, useRef, type ReactNode } from 'react';
import { RotateCcwIcon } from 'lucide-react';
import { announce, Btn, chromeText, cn, RADIUS_CTRL } from '@linearbits/sdk/ui';

/** The box's words without its buttons ("Could not load the counts. Timed out"). */
function spokenText(box: HTMLElement): string {
  const copy = box.cloneNode(true) as HTMLElement;
  for (const control of copy.querySelectorAll('button')) control.remove();
  return (copy.textContent ?? '').replace(/\s+/g, ' ').trim();
}

/**
 * The parser's inline error box (as in ERP forms); takes focus when it
 * appears. `quiet` makes it a status that never takes focus (a background
 * refresh that failed over data still on screen, a read whose failure must not
 * pull focus from a field in use). A quiet box's own live region is off: it is
 * spoken once, politely, through `announce()`, and again only when its words
 * change; quiet failures that arrive together are spoken as one sentence.
 */
export function FormError({
  id,
  children,
  className,
  quiet = false,
}: {
  readonly id?: string | undefined;
  readonly children: ReactNode;
  readonly className?: string | undefined;
  readonly quiet?: boolean | undefined;
}) {
  const ref = useRef<HTMLParagraphElement>(null);
  const spoken = useRef<string | null>(null);
  // Take focus when a new message appears, not on every re-render of rich children.
  const message = typeof children === 'string' ? children : null;
  useEffect(() => {
    if (!quiet) ref.current?.focus();
  }, [message, quiet]);
  useEffect(() => {
    const box = ref.current;
    if (!box) return;
    const text = spokenText(box);
    if (text === spoken.current) return;
    spoken.current = text;
    if (quiet) announce(text, 'polite', { merge: true });
  });
  return (
    <p
      ref={ref}
      id={id}
      role={quiet ? 'status' : 'alert'}
      aria-live={quiet ? 'off' : undefined}
      tabIndex={-1}
      className={cn(
        chromeText.sm,
        'border border-bad/40 bg-badbg px-3 py-2 text-bad outline-none',
        RADIUS_CTRL,
        className,
      )}
    >
      {children}
    </p>
  );
}

/**
 * A read that failed, as one alert line ("Could not load <what>." and the
 * error) with a small retry. `quiet` leaves focus alone and is spoken once.
 */
export function LoadFailedLine({
  what,
  error,
  onRetry,
  retryLabel = 'Try again',
  quiet = false,
  className,
}: {
  readonly what: string;
  readonly error?: string | null | undefined;
  readonly onRetry: () => void;
  readonly retryLabel?: string | undefined;
  readonly quiet?: boolean | undefined;
  readonly className?: string | undefined;
}) {
  return (
    <FormError quiet={quiet} className={cn('flex flex-wrap items-center gap-2', className)}>
      <span className="min-w-0 flex-1">{`Could not load ${what}.${error ? ` ${error}` : ''}`}</span>
      <Btn size="xs" variant="ghost" icon={<RotateCcwIcon className="size-3" />} onClick={onRetry}>
        {retryLabel}
      </Btn>
    </FormError>
  );
}
