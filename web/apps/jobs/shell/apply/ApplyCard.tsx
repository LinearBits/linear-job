import { useEffect, useId, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import type { LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils/cn';

/**
 * One Auto-apply panel: a flat hairline card with a small icon, the heading,
 * at most one helper line, then the panel.
 */
export function ApplyCard({
  id,
  title,
  hint,
  icon: Icon,
  actions,
  className,
  children,
}: {
  /** Anchor a `#id` link opens (see `APPLY_CARDS`). */
  id?: string;
  title: string;
  hint?: ReactNode;
  icon?: LucideIcon;
  actions?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  const headingId = useId();
  return (
    <section
      {...(id ? { id } : {})}
      aria-labelledby={headingId}
      className={cn(
        'jobs-card flex min-w-0 scroll-mt-3 flex-col gap-3 border-border-default bg-surface-100 p-4',
        className,
      )}
    >
      <header className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1.5">
        {Icon ? (
          <span
            aria-hidden
            className="grid size-7 shrink-0 place-items-center rounded-[var(--jobs-radius-icon,var(--radius))] border border-border-muted bg-surface-75 text-foreground-lighter shadow-[var(--surface-rim,none)]"
          >
            <Icon className="size-3.5" strokeWidth={1.6} />
          </span>
        ) : null}
        {/* A phone wraps the hint instead of cutting it off mid-sentence. */}
        <div className="min-w-[min(100%,12rem)] flex-1">
          <h2 id={headingId} title={title} className="heading-default truncate text-foreground">
            {title}
          </h2>
          {hint ? (
            <p
              {...(typeof hint === 'string' ? { title: hint } : {})}
              className="text-[length:var(--fs-2xs)] leading-4 text-ink3 sm:truncate"
            >
              {hint}
            </p>
          ) : null}
        </div>
        {actions ? <div className="flex flex-wrap items-center gap-1.5">{actions}</div> : null}
      </header>
      {children}
    </section>
  );
}

const FOLLOW_MS = 3000;
// Any reader input ends the follow, including a click that opens a section.
const READER_SCROLLS = ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const;

/**
 * Brings the card a `#id` link names into view. The panels load after the page
 * mounts and push the card down, so it keeps the card in view until the layout
 * settles or the reader scrolls on their own. A page still loading passes
 * `ready: false` and scrolls once it renders its cards.
 */
export function useScrollToHashCard(ready = true): void {
  // `key` re-runs the scroll when the same card link is followed again.
  const { hash, key } = useLocation();
  useEffect(() => {
    const card = ready && hash.length > 1 ? document.getElementById(hash.slice(1)) : null;
    if (!card) return;
    const reveal = () => card.scrollIntoView({ block: 'start' });
    reveal();
    const grid = card.parentElement;
    if (!grid || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(reveal);
    let timer = 0;
    const stop = () => {
      observer.disconnect();
      window.clearTimeout(timer);
      for (const type of READER_SCROLLS) window.removeEventListener(type, stop);
    };
    observer.observe(grid);
    timer = window.setTimeout(stop, FOLLOW_MS);
    for (const type of READER_SCROLLS) window.addEventListener(type, stop, { passive: true });
    return stop;
  }, [hash, key, ready]);
}
