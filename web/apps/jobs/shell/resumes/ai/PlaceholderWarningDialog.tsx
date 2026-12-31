import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangleIcon, DownloadIcon, XIcon } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { chromeText } from '@/shell/chromeUi';
import { listFocusables } from '@linearbits/shared/ui/focusable';
import type { ResumeMapping } from '../data/resumesApi';
import { listResumePlaceholders } from './resumeAiDiff';

export function PlaceholderWarningDialog({
  open,
  placeholders,
  onClose,
  onConfirmExport,
}: {
  open: boolean;
  placeholders: string[];
  onClose: () => void;
  onConfirmExport: () => void;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const cancelBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    cancelBtnRef.current?.focus();
    return () => {
      if (prev?.isConnected) prev.focus();
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.key !== 'Tab') return;

      const dialog = dialogRef.current;
      if (!dialog) return;
      const focusable = listFocusables(dialog);
      if (focusable.length === 0) {
        e.preventDefault();
        dialog.focus();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!first || !last) return;
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const preview = [...new Set(placeholders)].slice(0, 5);

  return (
    <div
      className="jobs-dialog-backdrop fixed inset-0 z-[var(--z-modal,100)] flex items-center justify-center p-4 bg-ink/40 backdrop-blur-sm"
      onClick={onClose}
      role="presentation"
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="jobs-dialog relative w-full max-w-md overflow-hidden rounded-2xl border border-edge bg-panel shadow-2xl outline-none"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="placeholder-warning-title"
      >
        <div className="jobs-dialog__body flex items-start gap-2.5">
          <AlertTriangleIcon className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden />
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between">
              <h3
                id="placeholder-warning-title"
                className="text-sm font-semibold tracking-[-0.01em] text-ink"
              >
                Placeholders left to fill
              </h3>
              <button
                tabIndex={0}
                type="button"
                onClick={onClose}
                aria-label="Close"
                className="rounded-lg p-1 text-ink3 hover:bg-[var(--jobs-muted-fill)] hover:text-ink"
              >
                <XIcon className="size-4" aria-hidden />
              </button>
            </div>
            <p className={cn('mt-1.5 text-ink3 text-xs leading-relaxed', chromeText.sm)}>
              The AI left bracketed placeholders in your résumé:
            </p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {preview.map((p, i) => (
                <span
                  key={i}
                  className="rounded-md bg-[var(--jobs-muted-fill)] px-1.5 py-0.5 font-mono text-[12px] font-medium text-ink"
                >
                  {p}
                </span>
              ))}
              {placeholders.length > 5 && (
                <span className="text-[12px] text-ink3 self-center">
                  +{placeholders.length - 5} more
                </span>
              )}
            </div>
            <p className="mt-2 text-xs text-ink3">
              Replace them with your real numbers before you send it.
            </p>
          </div>
        </div>

        <div className="jobs-dialog__foot">
          <button
            tabIndex={0}
            ref={cancelBtnRef}
            type="button"
            onClick={onClose}
            className="h-8 rounded-lg border border-edge bg-panel px-3.5 text-xs font-medium text-ink2 transition-colors hover:bg-[var(--jobs-muted-fill)] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]"
          >
            Review and edit
          </button>
          <button
            tabIndex={0}
            type="button"
            onClick={() => {
              onClose();
              onConfirmExport();
            }}
            className="flex h-8 items-center gap-1.5 rounded-lg border border-edge bg-panel px-3.5 text-xs font-medium text-ink transition-colors hover:bg-[var(--jobs-muted-fill)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]"
          >
            <DownloadIcon className="size-3.5" />
            Export anyway
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * Every export path (menu, ⌘⇧E, palette) asks before shipping a résumé that
 * still holds `[placeholder]` text; `guard(run)` runs it at once when none remain.
 */
export function usePlaceholderExportGuard(mapping: ResumeMapping): {
  guard: (run: () => void) => void;
  dialog: ReactNode;
} {
  const [pending, setPending] = useState<{ found: string[]; run: () => void } | null>(null);
  const mappingRef = useRef(mapping);
  mappingRef.current = mapping;
  const guard = useCallback((run: () => void) => {
    const found = listResumePlaceholders(mappingRef.current);
    if (found.length > 0) setPending({ found, run });
    else run();
  }, []);
  const dialog = (
    <PlaceholderWarningDialog
      open={pending !== null}
      placeholders={pending?.found ?? []}
      onClose={() => setPending(null)}
      onConfirmExport={() => {
        const run = pending?.run;
        setPending(null);
        run?.();
      }}
    />
  );
  return { guard, dialog };
}
