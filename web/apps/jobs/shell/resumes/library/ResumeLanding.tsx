import type { ReactNode } from 'react';
import { AlertTriangleIcon, CheckCircle2Icon, Loader2Icon, RotateCcwIcon } from 'lucide-react';

// The pre-résumé landing that lived here was replaced by ResumeHub; the page
// still shows its notices with this banner.

/** A dismissible one-line notice (a deletion, a failed open), with an optional Undo. */
export function ResumeStatusBanner({
  tone,
  children,
  onDismiss,
  action,
}: {
  tone: 'good' | 'bad';
  children: ReactNode;
  onDismiss: () => void;
  action?: { label: string; onClick: () => void; busy?: boolean } | undefined;
}) {
  const Icon = tone === 'good' ? CheckCircle2Icon : AlertTriangleIcon;
  return (
    <div className="resume-banner" data-tone={tone} aria-busy={action?.busy || undefined}>
      <Icon className="h-4 w-4 shrink-0" aria-hidden />
      {children}
      {action ? (
        <button
          tabIndex={action.busy ? -1 : 0}
          type="button"
          onClick={action.onClick}
          disabled={action.busy}
          className="resume-banner__action"
        >
          {action.busy ? (
            <Loader2Icon className="h-3.5 w-3.5 animate-spin" aria-hidden />
          ) : (
            <RotateCcwIcon className="h-3.5 w-3.5" aria-hidden />
          )}
          {action.label}
        </button>
      ) : null}
      <button tabIndex={0} type="button" onClick={onDismiss} className="resume-banner__dismiss">
        Dismiss
      </button>
    </div>
  );
}
