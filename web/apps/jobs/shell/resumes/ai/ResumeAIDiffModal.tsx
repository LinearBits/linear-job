import { useEffect, useRef, useState } from 'react';
import { requestConfirm } from '@/lib/chrome/confirmDialogStore';
import {
  AlertTriangleIcon,
  CheckIcon,
  CheckSquareIcon,
  CpuIcon,
  DatabaseIcon,
  PaletteIcon,
  SparklesIcon,
  SquareIcon,
  XIcon,
} from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { chromeText } from '@/shell/chromeUi';
import { listFocusables } from '@linearbits/shared/ui/focusable';
import type {
  ResumeDesignRecommendation,
  ResumeDiffChange,
  ResumeMapping,
  TokenSavingsStats,
} from '../data/resumesApi';
import { applyAcceptedChanges, rebaseAcceptedChanges } from './resumeAiDiff';

export function ResumeAIDiffModal({
  open,
  title = 'AI Résumé Polish',
  original,
  base,
  updated,
  changes,
  hasPlaceholders,
  tokenSavings,
  provider,
  model,
  design,
  onClose,
  onApply,
}: {
  open: boolean;
  title?: string;
  original: ResumeMapping;
  /** The editor's résumé now: accepted changes land on it, keeping edits made while AI ran. */
  base?: ResumeMapping | undefined;
  updated: ResumeMapping;
  changes: ResumeDiffChange[];
  hasPlaceholders: boolean;
  tokenSavings?: TokenSavingsStats | undefined;
  provider?: string | undefined;
  model?: string | undefined;
  design?: ResumeDesignRecommendation | undefined;
  onClose: () => void;
  onApply: (merged: ResumeMapping, acceptedCount: number) => void;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const cancelBtnRef = useRef<HTMLButtonElement>(null);
  const [acceptedIds, setAcceptedIds] = useState<Set<string>>(
    () => new Set(changes.map((c) => c.id)),
  );
  const [acceptDesign, setAcceptDesign] = useState<boolean>(() => Boolean(design));

  useEffect(() => {
    setAcceptedIds(new Set(changes.map((c) => c.id)));
  }, [changes]);

  useEffect(() => {
    setAcceptDesign(Boolean(design));
  }, [design]);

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

  const allAccepted = acceptedIds.size === changes.length && changes.length > 0;
  const toggleAll = () => {
    if (allAccepted) {
      setAcceptedIds(new Set());
    } else {
      setAcceptedIds(new Set(changes.map((c) => c.id)));
    }
  };

  const toggleChange = (id: string) => {
    setAcceptedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const totalAccepted = acceptedIds.size + (design && acceptDesign ? 1 : 0);

  const handleApply = async () => {
    let merged =
      base === undefined
        ? applyAcceptedChanges(original, updated, acceptedIds, changes)
        : rebaseAcceptedChanges(base, original, updated, acceptedIds, changes);
    if (!merged) {
      const replace = await requestConfirm({
        title: 'Apply AI version anyway?',
        body: 'The résumé changed shape while AI was working (an entry or bullet was added or removed). Apply the AI version anyway? Your newer edits stay in History.',
        confirmLabel: 'Apply AI version',
      });
      if (!replace) return;
      merged = applyAcceptedChanges(original, updated, acceptedIds, changes);
    }
    if (design && acceptDesign) {
      // With no text change accepted, `merged` is the editor's own résumé object.
      merged = { ...merged };
      if (design.templateId) merged.templateId = design.templateId;
      merged.presentation = {
        ...(merged.presentation ?? {}),
        ...(design.accentColor ? { accentColor: design.accentColor } : {}),
        ...(design.fontFamily ? { fontFamily: design.fontFamily } : {}),
        ...(design.headingStyle ? { headingStyle: design.headingStyle } : {}),
        ...(design.skillLayout ? { skillLayout: design.skillLayout } : {}),
        ...(design.lineHeight ? { lineHeight: design.lineHeight } : {}),
        ...(design.sectionSpacing ? { sectionSpacing: design.sectionSpacing } : {}),
        ...(design.pageMargin ? { pageMargin: design.pageMargin } : {}),
        ...(design.sectionOrder && design.sectionOrder.length > 0
          ? { sectionOrder: [...design.sectionOrder] }
          : {}),
      };
    }
    onApply(merged, totalAccepted);
  };

  return (
    <div
      className="jobs-dialog-backdrop fixed inset-0 z-[var(--z-modal,100)] flex items-center justify-center p-3 sm:p-4 bg-ink/40 backdrop-blur-sm"
      onClick={onClose}
      role="presentation"
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="jobs-dialog relative flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-edge bg-panel shadow-2xl outline-none"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="ai-diff-title"
      >
        {/* Header */}
        <div className="flex items-start justify-between border-b border-edge px-5 py-4">
          <div className="flex items-start gap-2.5">
            <SparklesIcon className="size-4 shrink-0 text-ink3" aria-hidden />
            <div>
              <h3 id="ai-diff-title" className="text-sm font-semibold tracking-[-0.01em] text-ink">
                {title}
              </h3>
              <p className={cn('text-ink3', chromeText.xs)}>
                Review proposed changes below. Check the edits you wish to accept into your résumé
                draft.
              </p>
              {(tokenSavings || provider) && (
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[12px]">
                  {tokenSavings && tokenSavings.savedPercent > 0 && (
                    <span className="inline-flex items-center gap-1 rounded-md bg-[var(--jobs-muted-fill)] px-1.5 py-0.5 font-medium text-ink2">
                      <DatabaseIcon className="size-3 text-good" />
                      Saved {tokenSavings.savedPercent}% tokens ({tokenSavings.savedTokens} tokens ·{' '}
                      {tokenSavings.selectedChunks}/{tokenSavings.totalChunks} vector chunks)
                    </span>
                  )}
                  {provider && (
                    <span className="inline-flex items-center gap-1 rounded-md bg-[var(--jobs-muted-fill)] px-1.5 py-0.5 font-medium text-ink2">
                      <CpuIcon className="size-3 text-ink3" />
                      {provider}
                      {model ? ` · ${model}` : ''}
                    </span>
                  )}
                </div>
              )}
            </div>
          </div>
          <button
            tabIndex={0}
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-ink3 hover:bg-[var(--jobs-muted-fill)] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]"
            aria-label="Close dialog"
          >
            <XIcon className="size-4" />
          </button>
        </div>

        {/* Warning if placeholders exist */}
        {hasPlaceholders && (
          <div className="mx-5 mt-4 flex items-start gap-2.5 rounded-xl border border-warn/30 bg-warn/10 p-3 text-xs text-warn">
            <AlertTriangleIcon className="size-4 shrink-0 mt-0.5" aria-hidden />
            <div>
              <strong className="font-semibold">Bracketed placeholders detected</strong>
              <p className="mt-0.5 leading-snug">
                The AI suggested metric placeholders (e.g. <code>[cut X% latency]</code>). When
                accepted, be sure to update brackets with your real accomplishments.
              </p>
            </div>
          </div>
        )}

        {/* Controls bar */}
        <div className="flex items-center justify-between border-b border-edge px-5 py-2.5 text-xs text-ink3">
          <span>
            {changes.length} {changes.length === 1 ? 'change' : 'changes'} proposed ·{' '}
            <strong className="text-ink font-semibold">{totalAccepted} accepted</strong>
          </span>
          <button
            tabIndex={0}
            type="button"
            onClick={toggleAll}
            className="flex items-center gap-1 font-medium text-ink2 hover:text-ink hover:underline"
          >
            {allAccepted ? (
              <>
                <SquareIcon className="size-3.5" /> Deselect all
              </>
            ) : (
              <>
                <CheckSquareIcon className="size-3.5" /> Select all
              </>
            )}
          </button>
        </div>

        {/* Diff list */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {design && (
            <div
              className={cn(
                'rounded-xl border p-4 transition-colors',
                acceptDesign
                  ? 'border-[color-mix(in_oklab,var(--text)_35%,var(--border))] bg-panel'
                  : 'border-edge bg-panel opacity-75',
              )}
            >
              <div className="flex items-start justify-between gap-3">
                <label className="flex items-center gap-2 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={acceptDesign}
                    onChange={() => setAcceptDesign((prev) => !prev)}
                    className="size-4 rounded border-edge accent-[var(--accent)]"
                  />
                  <PaletteIcon className="size-4 text-ink3" />
                  <span className="text-xs font-semibold text-ink">
                    Visual & Layout Redesign Recommendation
                  </span>
                </label>
                <span className="rounded-md bg-[var(--jobs-muted-fill)] px-1.5 py-0.5 text-[12px] font-medium text-ink2">
                  Design Upgrade
                </span>
              </div>
              {design.rationale && (
                <p className="mt-1.5 text-[12px] text-ink2 ps-6">{design.rationale}</p>
              )}
              <div className="mt-3 ps-6 flex flex-wrap gap-2 text-[12px]">
                {design.templateId && (
                  <span className="rounded-md border border-edge bg-panel px-2 py-1 text-ink">
                    Template: <strong className="capitalize">{design.templateId}</strong>
                  </span>
                )}
                {design.fontFamily && (
                  <span className="rounded-md border border-edge bg-panel px-2 py-1 text-ink">
                    Font: <strong className="capitalize">{design.fontFamily}</strong>
                  </span>
                )}
                {design.skillLayout && (
                  <span className="rounded-md border border-edge bg-panel px-2 py-1 text-ink">
                    Skills: <strong className="capitalize">{design.skillLayout}</strong>
                  </span>
                )}
                {design.accentColor && (
                  <span className="inline-flex items-center gap-1.5 rounded-md border border-edge bg-panel px-2 py-1 text-ink">
                    Accent:
                    <span
                      className="inline-block size-3 rounded-full border border-black/10"
                      style={{ backgroundColor: design.accentColor }}
                    />
                    <code>{design.accentColor}</code>
                  </span>
                )}
                {design.sectionOrder && design.sectionOrder.length > 0 && (
                  <span className="rounded-md border border-edge bg-panel px-2 py-1 text-ink">
                    Order: <strong>{design.sectionOrder.slice(0, 4).join(' → ')}</strong>
                  </span>
                )}
              </div>
            </div>
          )}

          {changes.length === 0 && !design ? (
            <div className="py-12 text-center text-xs text-ink3">
              No differences found. Your résumé already looks polished!
            </div>
          ) : (
            changes.map((change) => {
              const checked = acceptedIds.has(change.id);
              return (
                <div
                  key={change.id}
                  className={cn(
                    'rounded-xl border p-4 transition-colors',
                    checked
                      ? 'border-[color-mix(in_oklab,var(--text)_35%,var(--border))] bg-panel'
                      : 'border-edge bg-panel opacity-75',
                  )}
                >
                  {/* Top row */}
                  <div className="flex items-start justify-between gap-3">
                    <label className="flex items-center gap-2 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleChange(change.id)}
                        className="size-4 rounded border-edge accent-[var(--accent)]"
                      />
                      <span className="text-xs font-semibold text-ink">{change.title}</span>
                    </label>
                    <div className="flex items-center gap-1.5">
                      {change.placeholder && (
                        <span className="inline-flex items-center gap-1 rounded-md bg-[var(--jobs-muted-fill)] px-1.5 py-0.5 text-[12px] font-medium text-ink2 before:size-1.5 before:rounded-full before:bg-warn before:content-['']">
                          Placeholder
                        </span>
                      )}
                      <span className="rounded-md bg-[var(--jobs-muted-fill)] px-1.5 py-0.5 text-[12px] text-ink2 capitalize">
                        {change.section}
                      </span>
                    </div>
                  </div>

                  {/* Rationale */}
                  {change.reason && (
                    <p className="mt-1 text-[12px] text-ink3 italic ps-6">Why: {change.reason}</p>
                  )}

                  {/* Before / After comparison */}
                  <div className="mt-3 grid gap-2 sm:grid-cols-2 text-xs">
                    {change.before ? (
                      <div className="rounded-lg border border-bad/20 bg-bad/5 p-2.5">
                        <div className="mb-1 text-[12px] font-medium text-bad">Original</div>
                        <div className="text-ink line-through text-ink3 break-words whitespace-pre-wrap">
                          {change.before}
                        </div>
                      </div>
                    ) : (
                      <div className="rounded-lg border border-dashed border-edge p-2.5 text-ink3 italic">
                        No previous content (New addition)
                      </div>
                    )}

                    <div className="rounded-lg border border-good/20 bg-good/5 p-2.5">
                      <div className="mb-1 text-[12px] font-medium text-good">Proposed Edit</div>
                      <div className="text-ink font-medium break-words whitespace-pre-wrap">
                        {change.after}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Footer actions */}
        <div className="jobs-dialog__foot justify-between">
          <button
            tabIndex={0}
            ref={cancelBtnRef}
            type="button"
            onClick={onClose}
            className="h-8 rounded-lg border border-edge bg-panel px-3.5 text-xs font-medium text-ink2 transition-colors hover:bg-[var(--jobs-muted-fill)] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]"
          >
            Cancel
          </button>
          <button
            tabIndex={0}
            type="button"
            onClick={handleApply}
            disabled={totalAccepted === 0}
            className="flex h-8 items-center gap-1.5 rounded-lg bg-accent px-3.5 text-xs font-semibold text-[var(--accent-contrast)] transition hover:brightness-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)] disabled:opacity-50"
          >
            <CheckIcon className="size-3.5" />
            Apply {totalAccepted} {totalAccepted === 1 ? 'change' : 'changes'}
          </button>
        </div>
      </div>
    </div>
  );
}
