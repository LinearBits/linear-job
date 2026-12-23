import type { ReactNode } from 'react';
import { CheckIcon } from 'lucide-react';
import { cn } from '@/lib/utils/cn';

/** One row of the setup list: its state and summary, and its form while open. */
export function Step({
  index,
  done,
  open,
  icon,
  title,
  summary,
  onToggle,
  onSkip,
  children,
}: {
  index: number;
  done: boolean;
  open: boolean;
  icon: ReactNode;
  title: string;
  summary: string;
  onToggle: () => void;
  /** Offered on the open step while a later one is still unfinished. */
  onSkip?: (() => void) | undefined;
  children: ReactNode;
}) {
  return (
    <li
      aria-current={open ? 'step' : undefined}
      className={cn('flex min-w-0 flex-col gap-3 px-3.5 py-3', open && 'bg-[var(--jh-soft)]')}
    >
      <button
        tabIndex={0}
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        className="flex w-full items-start gap-3 rounded-lg text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]"
      >
        <span
          aria-hidden
          className={cn(
            'grid size-7 shrink-0 place-items-center rounded-full text-[length:var(--fs-xs)] font-semibold',
            done ? 'bg-[var(--jh)] text-[var(--jh-on)]' : 'bg-panel2 text-ink2',
          )}
        >
          {done ? <CheckIcon className="size-3.5" /> : index}
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="flex items-center gap-1.5 text-[length:var(--fs-sm)] font-semibold text-ink">
            <span aria-hidden className="text-ink3">
              {icon}
            </span>
            {title}
            {done ? <span className="sr-only">(done)</span> : null}
          </h2>
          <p className="text-[length:var(--fs-xs)] text-ink3">{summary}</p>
        </div>
      </button>
      {open ? (
        <div className="flex flex-col gap-3 sm:pl-10">
          {children}
          {onSkip ? (
            <button
              tabIndex={0}
              type="button"
              className="-ml-1 inline-flex min-h-10 items-center self-start rounded-md px-1 text-[length:var(--fs-xs)] font-medium text-ink3 hover:text-ink hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)] sm:min-h-7"
              onClick={onSkip}
            >
              Skip for now
            </button>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}
