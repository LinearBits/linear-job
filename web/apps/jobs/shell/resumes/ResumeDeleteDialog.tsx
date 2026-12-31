import { useEffect, useRef } from 'react';
import { AlertTriangleIcon, Trash2Icon } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { chromeText } from '@/shell/chromeUi';
import type { ResumeDeleteTarget } from './useResumeStudioRouting';
import { DELETED_RESUME_RETENTION_DAYS } from './data/resumesApi';
import { listFocusables } from '@linearbits/shared/ui/focusable';

export function ResumeDeleteDialog({
  target,
  deleting,
  error,
  recoverable,
  onCancel,
  onConfirm,
}: {
  target: ResumeDeleteTarget | null;
  deleting: boolean;
  error: string;
  /** Saved to the account: it waits in Recently deleted. A device-only draft is gone for good. */
  recoverable: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const deleteDialogRef = useRef<HTMLDivElement>(null);
  const deleteCancelRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!target) return;
    const previouslyFocused = document.activeElement as HTMLElement | null;
    deleteCancelRef.current?.focus();
    return () => {
      if (previouslyFocused?.isConnected) previouslyFocused.focus();
    };
  }, [target]);

  useEffect(() => {
    if (!target) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !deleting) {
        event.preventDefault();
        onCancel();
        return;
      }
      if (event.key !== 'Tab') return;

      const dialog = deleteDialogRef.current;
      if (!dialog) return;
      const focusable = listFocusables(dialog);
      if (focusable.length === 0) {
        event.preventDefault();
        dialog.focus();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!first || !last) return;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [target, deleting, onCancel]);

  if (!target) return null;

  return (
    <div
      className="jobs-dialog-backdrop fixed inset-0 z-[var(--z-modal,100)] flex items-center justify-center p-4"
      onClick={() => {
        if (deleting) return;
        onCancel();
      }}
      role="presentation"
    >
      <div
        ref={deleteDialogRef}
        tabIndex={-1}
        aria-busy={deleting || undefined}
        data-hue="rose"
        className="jobs-dialog w-full max-w-md overflow-hidden outline-none"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="delete-resume-title"
        aria-describedby="delete-resume-description"
      >
        <div className="jobs-dialog__body flex items-start gap-3">
          <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-[var(--jobs-muted-fill)] text-bad">
            <Trash2Icon className="h-4 w-4" aria-hidden />
          </span>
          <div className="min-w-0">
            <h2 id="delete-resume-title" className="text-[14px] font-semibold leading-6 text-ink">
              Delete résumé?
            </h2>
            <p id="delete-resume-description" className={cn('mt-1 text-ink3', chromeText.sm)}>
              {recoverable
                ? `“${target.title}” moves to Recently deleted with its edits and tailored versions. You can restore it for ${DELETED_RESUME_RETENTION_DAYS} days.`
                : `This permanently deletes “${target.title}”, its edits, and its tailored versions from this device. This can’t be undone.`}
            </p>
          </div>
        </div>
        {error && (
          <div className="mx-4 mb-4 flex items-center gap-2 rounded-xl border border-bad/30 bg-panel px-3 py-2 text-bad">
            <AlertTriangleIcon className="h-4 w-4 shrink-0" aria-hidden />
            <p role="alert" className={chromeText.sm}>
              {error}
            </p>
          </div>
        )}
        <div className="jobs-dialog__foot">
          <button
            tabIndex={deleting ? -1 : 0}
            ref={deleteCancelRef}
            type="button"
            onClick={onCancel}
            disabled={deleting}
            className="h-8 rounded-lg border border-edge bg-panel px-3.5 text-[length:var(--fs-xs)] font-medium text-ink2 transition hover:bg-panel2 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/45 disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            tabIndex={deleting ? -1 : 0}
            type="button"
            onClick={onConfirm}
            disabled={deleting}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-bad px-3.5 text-[length:var(--fs-xs)] font-semibold text-white transition hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-bad/45 disabled:opacity-50 dark:text-[oklch(0.2_0.03_250)]"
          >
            <Trash2Icon className="h-3.5 w-3.5" aria-hidden />
            {deleting ? 'Deleting…' : 'Delete'}
          </button>
        </div>
      </div>
    </div>
  );
}
