import type { ReactNode } from 'react';
import { X, type LucideIcon } from 'lucide-react';
import type { JobsHue } from '../jobsHue';
import { IconChip } from './IconChip';

/**
 * The head of every Jobs dialog and sheet (52px): a small hued icon chip, the
 * title (the dialog's accessible name via `titleId`), an optional one-line
 * context, optional actions, and the close button. Pair it with
 * `.jobs-dialog__body` and `.jobs-dialog__foot` (jobs-design.css).
 */
export function JobsDialogHeader({
  titleId,
  title,
  description,
  descriptionId,
  icon,
  leading,
  hue,
  onClose,
  closeLabel = 'Close',
  actions,
}: {
  titleId: string;
  title: ReactNode;
  description?: ReactNode;
  descriptionId?: string;
  icon?: LucideIcon;
  /** Replaces the icon chip, e.g. a company logo or monogram. */
  leading?: ReactNode;
  hue?: JobsHue;
  onClose?: () => void;
  closeLabel?: string;
  actions?: ReactNode;
}) {
  return (
    <div className="jobs-dialog__head" data-hue={hue}>
      {leading ?? (icon ? <IconChip icon={icon} size="sm" /> : null)}
      <div className="min-w-0 flex-1">
        <h2
          id={titleId}
          className="truncate text-[14px] font-semibold leading-5 tracking-[-0.01em] text-ink"
        >
          {title}
        </h2>
        {description ? (
          <p
            id={descriptionId}
            className="line-clamp-2 text-[length:var(--fs-xs)] leading-[1.35] text-ink3"
          >
            {description}
          </p>
        ) : null}
      </div>
      {actions ? (
        <div className="flex shrink-0 items-center gap-1.5 self-center">{actions}</div>
      ) : null}
      {onClose ? (
        <button
          type="button"
          onClick={onClose}
          aria-label={closeLabel}
          className="grid size-8 shrink-0 place-items-center rounded-md text-ink3 transition hover:bg-[var(--jobs-muted-fill)] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/45"
        >
          <X className="h-4 w-4" aria-hidden />
        </button>
      ) : null}
    </div>
  );
}
