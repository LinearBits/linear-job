import { useEffect } from 'react';
import { ChevronLeftIcon, ChevronRightIcon } from 'lucide-react';
import { chromeText, cn, focusRing, RADIUS_CTRL } from '@linearbits/sdk/ui';

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

export interface JobsRecordNavProps {
  /** Zero-based index of the active record (`-1` hides the bar). */
  readonly currentIndex: number;
  readonly total: number;
  readonly onPrev: () => void;
  readonly onNext: () => void;
  readonly label?: string | undefined;
  readonly prevLabel?: string | undefined;
  readonly nextLabel?: string | undefined;
  readonly disabled?: boolean | undefined;
  readonly wrap?: boolean | undefined;
  readonly keyboardShortcuts?: boolean | undefined;
  readonly className?: string | undefined;
}

/**
 * Compact prev/next record stepper mirroring `linear-erp`'s `EditPaginationBar`
 * (`← 3 / 14 →`). Lets users step through applications, candidates, or letters
 * sequentially without closing and reopening the sheet (`Alt+←` / `Alt+→`).
 */
export function JobsRecordNav({
  currentIndex,
  total,
  onPrev,
  onNext,
  label = 'Record pagination',
  prevLabel = 'Previous record',
  nextLabel = 'Next record',
  disabled = false,
  wrap = false,
  keyboardShortcuts = true,
  className,
}: JobsRecordNavProps) {
  const valid = currentIndex >= 0 && total > 1;
  const hasPrev = valid && (wrap || currentIndex > 0);
  const hasNext = valid && (wrap || currentIndex < total - 1);

  useEffect(() => {
    if (!valid || !keyboardShortcuts || disabled) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (!event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return;
      if (isTypingTarget(event.target)) return;
      if (event.key === 'ArrowLeft' && hasPrev) {
        event.preventDefault();
        onPrev();
      } else if (event.key === 'ArrowRight' && hasNext) {
        event.preventDefault();
        onNext();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [valid, keyboardShortcuts, disabled, hasPrev, hasNext, onPrev, onNext]);

  if (!valid) return null;

  const btnClass = cn(
    focusRing,
    RADIUS_CTRL,
    'grid size-6 place-items-center text-ink2 transition-colors hover:bg-panel hover:text-ink disabled:cursor-not-allowed disabled:opacity-40 pointer-coarse:size-9',
  );

  return (
    <div
      role="navigation"
      aria-label={label}
      className={cn(
        'inline-flex items-center gap-0.5 rounded-md border border-[var(--jh-line)] bg-panel2/60 p-0.5',
        className,
      )}
    >
      <button
        tabIndex={disabled || !hasPrev ? -1 : 0}
        type="button"
        aria-label={prevLabel}
        title={`${prevLabel} (Alt+←)`}
        aria-keyshortcuts="Alt+ArrowLeft"
        disabled={disabled || !hasPrev}
        onClick={onPrev}
        className={btnClass}
      >
        <ChevronLeftIcon aria-hidden="true" className="size-3.5 rtl:-scale-x-100" />
      </button>
      <span
        className={cn(chromeText.xs, 'px-1.5 font-medium text-ink2 tabular-nums')}
        aria-live="polite"
      >
        {currentIndex + 1} / {total}
      </span>
      <button
        tabIndex={disabled || !hasNext ? -1 : 0}
        type="button"
        aria-label={nextLabel}
        title={`${nextLabel} (Alt+→)`}
        aria-keyshortcuts="Alt+ArrowRight"
        disabled={disabled || !hasNext}
        onClick={onNext}
        className={btnClass}
      >
        <ChevronRightIcon aria-hidden="true" className="size-3.5 rtl:-scale-x-100" />
      </button>
    </div>
  );
}
