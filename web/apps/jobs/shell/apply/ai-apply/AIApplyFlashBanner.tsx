import {
  CheckCircle2Icon,
  ChevronDownIcon,
  CircleAlertIcon,
  XIcon,
  XCircleIcon,
} from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { APPLY_ICON_BTN } from '../applyUi';
import type { AIApplyRun, AIApplySkip } from './aiApplyApi';
import type { AIApplyFlash } from './useAIApplyActions';
import { queueSkipReason, SKIP_POSSIBLE_PREVIOUS_SUBMIT } from './aiApplyReasonCopy';

interface AIApplyFlashBannerProps {
  flash: AIApplyFlash;
  busy: string | null;
  onDismiss: () => void;
  onUndoRun: (run: AIApplyRun) => void;
  /** Overrides a skip the candidate can vouch for: a cooldown, or a run that may have submitted. */
  onForceReapply: (item: AIApplySkip) => void;
}

/** Transient action outcome banner with undo and skipped-job cooldown inspection. */
export function AIApplyFlashBanner({
  flash,
  busy,
  onDismiss,
  onUndoRun,
  onForceReapply,
}: AIApplyFlashBannerProps) {
  return (
    <div
      role={flash.kind === 'err' ? 'alert' : 'status'}
      className={cn(
        'flex items-start gap-2 rounded-xl border bg-panel px-3 py-2 text-[length:var(--fs-xs)] text-ink shadow-theme-sm',
        flash.kind === 'ok'
          ? 'border-[var(--jobs-hairline)]'
          : flash.kind === 'warn'
            ? 'border-warn/40'
            : 'border-bad/30',
      )}
    >
      {flash.kind === 'ok' ? (
        <CheckCircle2Icon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-good" aria-hidden />
      ) : flash.kind === 'warn' ? (
        <CircleAlertIcon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warn" aria-hidden />
      ) : (
        <XCircleIcon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-bad" aria-hidden />
      )}
      <div className="min-w-0 flex-1">
        <p>{flash.text}</p>
        {flash.skipped?.length ? (
          <details
            open={flash.skipped.some(
              (item) => Boolean(item.conflict) || item.reason === SKIP_POSSIBLE_PREVIOUS_SUBMIT,
            )}
            className="group mt-1.5 border-t border-[var(--jobs-hairline)] pt-1.5"
          >
            <summary className="inline-flex cursor-pointer list-none items-center gap-1 font-medium text-ink2 hover:text-ink [&::-webkit-details-marker]:hidden">
              Review {flash.skipped.length} skipped job
              {flash.skipped.length === 1 ? '' : 's'}
              <ChevronDownIcon
                className="size-3.5 transition-transform group-open:rotate-180"
                aria-hidden
              />
            </summary>
            <ul className="mt-1 max-h-48 space-y-1.5 overflow-y-auto text-[12px] text-ink3">
              {flash.skipped.map((item, index) => (
                <li
                  key={`${item.id}:${index}`}
                  className="flex min-w-0 flex-wrap items-center justify-between gap-2 break-words"
                >
                  <span className="min-w-0 flex-1">
                    <span className="font-medium text-ink">{item.title || 'a job'}</span>
                    {' · '}
                    {queueSkipReason(item.reason)}
                    {item.conflict ? (
                      <span className="block text-[11px] text-warn">
                        Cooldown: applied earlier ({item.conflict.priorStatus}) ·{' '}
                        {item.conflict.daysRemaining}d remaining · {item.conflict.matchKind}
                      </span>
                    ) : null}
                  </span>
                  {item.conflict ? (
                    <button
                      tabIndex={0}
                      type="button"
                      disabled={busy !== null}
                      onClick={() => onForceReapply(item)}
                      className="jobs-btn-soft h-6 px-2 text-[11px]"
                    >
                      Force re-apply anyway
                    </button>
                  ) : item.reason === SKIP_POSSIBLE_PREVIOUS_SUBMIT ? (
                    <button
                      tabIndex={0}
                      type="button"
                      disabled={busy !== null}
                      onClick={() => onForceReapply(item)}
                      className="jobs-btn-soft h-6 px-2 text-[11px]"
                    >
                      It was not sent · queue again
                    </button>
                  ) : null}
                </li>
              ))}
            </ul>
          </details>
        ) : null}
      </div>
      {flash.undo ? (
        <button
          tabIndex={0}
          type="button"
          className="jobs-btn-soft -my-1 h-7 shrink-0"
          disabled={busy !== null}
          onClick={() => {
            if (flash.undo) onUndoRun(flash.undo);
          }}
        >
          Undo
        </button>
      ) : null}
      <button
        tabIndex={0}
        type="button"
        className={cn(APPLY_ICON_BTN, '-my-1 -mr-1.5 size-6')}
        onClick={onDismiss}
        aria-label="Dismiss"
      >
        <XIcon className="size-3.5" aria-hidden />
      </button>
    </div>
  );
}
