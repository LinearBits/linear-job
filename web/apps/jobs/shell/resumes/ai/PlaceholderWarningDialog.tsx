import { type ReactNode, useCallback, useRef, useState } from 'react';
import { AlertTriangleIcon, DownloadIcon } from 'lucide-react';
import { Btn } from '@linearbits/sdk/ui';
import { JobsDialog } from '@jobs/shell/components/JobsDialog';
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
  if (!open) return null;
  const preview = [...new Set(placeholders)].slice(0, 5);

  return (
    <JobsDialog
      open
      size="small"
      role="alertdialog"
      hue="amber"
      icon={AlertTriangleIcon}
      title="Placeholders left to fill"
      subtitle="Replace bracketed text before sending"
      onClose={onClose}
      footer={
        <>
          <Btn variant="quiet" size="sm" onClick={onClose}>
            Review and edit
          </Btn>
          <Btn
            variant="primary"
            size="sm"
            onClick={() => {
              onClose();
              onConfirmExport();
            }}
          >
            <DownloadIcon className="size-3.5" aria-hidden />
            Export anyway
          </Btn>
        </>
      }
    >
      <div className="space-y-3">
        <p className="text-[length:var(--fs-sm)] leading-relaxed text-ink2">
          The AI left bracketed placeholders in your résumé:
        </p>
        <div className="flex flex-wrap gap-1.5">
          {preview.map((p, i) => (
            <span
              key={i}
              className="rounded-md border border-edge bg-panel2 px-2 py-0.5 font-mono text-[12px] font-medium text-ink"
            >
              {p}
            </span>
          ))}
          {placeholders.length > 5 ? (
            <span className="self-center text-[12px] text-ink3">
              +{placeholders.length - 5} more
            </span>
          ) : null}
        </div>
        <p className="text-[length:var(--fs-xs)] text-ink3">
          Replace them with your real numbers before you send it.
        </p>
      </div>
    </JobsDialog>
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
