import type { ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, Loader2, RotateCcw } from 'lucide-react';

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
  const Icon = tone === 'good' ? CheckCircle2 : AlertTriangle;
  return (
    <div className="resume-banner" data-tone={tone} aria-busy={action?.busy || undefined}>
      <Icon className="h-4 w-4 shrink-0" aria-hidden />
      {children}
      {action ? (
        <button
          type="button"
          onClick={action.onClick}
          disabled={action.busy}
          className="resume-banner__action"
        >
          {action.busy ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
          ) : (
            <RotateCcw className="h-3.5 w-3.5" aria-hidden />
          )}
          {action.label}
        </button>
      ) : null}
      <button type="button" onClick={onDismiss} className="resume-banner__dismiss">
        Dismiss
      </button>
    </div>
  );
}
