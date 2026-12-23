/**
 * Compact footer explaining how an analysis / ML / heuristic signal was produced.
 * Renders nothing outside analysis-debug mode (local Vite DEV only).
 *
 * Only the Debug · method row stays in-flow; the detail opens in a hover/focus
 * popover so cards stay dense.
 */

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { BugIcon } from 'lucide-react';
import { useAnchoredPopover } from '@linearbits/shared/ui/useAnchoredPopover';
import { cn } from '@/lib/utils/cn';
import { isAnalysisDebug } from '@jobs/lib/analysisDebug';

const CLOSE_DELAY_MS = 120;

export function AnalysisDebugFooter({
  method,
  detail,
  className,
}: {
  /** Short path label, e.g. "Heuristic · Go ingest". */
  method: string;
  /** One or two sentences on the trick / model / blend used. */
  detail: string;
  className?: string;
}) {
  if (!import.meta.env.DEV || !isAnalysisDebug()) return null;

  return <AnalysisDebugFooterActive method={method} detail={detail} className={className} />;
}

function AnalysisDebugFooterActive({
  method,
  detail,
  className,
}: {
  method: string;
  detail: string;
  className?: string | undefined;
}) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const close = useCallback(() => setOpen(false), []);
  const cancelClose = useCallback(() => {
    if (closeTimer.current != null) {
      clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
  }, []);

  const openNow = useCallback(() => {
    cancelClose();
    setOpen(true);
  }, [cancelClose]);

  const scheduleClose = useCallback(() => {
    cancelClose();
    closeTimer.current = setTimeout(() => {
      closeTimer.current = null;
      setOpen(false);
    }, CLOSE_DELAY_MS);
  }, [cancelClose]);

  useEffect(
    () => () => {
      if (closeTimer.current != null) clearTimeout(closeTimer.current);
    },
    [],
  );

  const { anchorRef, panelRef, pos, panelStyle } = useAnchoredPopover({
    open,
    onClose: close,
    align: 'left',
    placement: 'above',
    panelWidth: 288,
    gap: 6,
  });

  return (
    <footer
      data-analysis-debug="true"
      className={cn('mt-2.5 border-t border-dashed border-warn/35 pt-2', className)}
    >
      <button
        tabIndex={0}
        ref={anchorRef}
        type="button"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        aria-haspopup="dialog"
        onMouseEnter={openNow}
        onMouseLeave={scheduleClose}
        onFocus={openNow}
        onBlur={scheduleClose}
        className={cn(
          'flex w-full items-center gap-1.5 rounded-md text-left text-[length:var(--fs-2xs)] font-semibold uppercase tracking-wide text-warn',
          'outline-none transition hover:bg-warn/10 focus-visible:ring-2 focus-visible:ring-warn/40',
          open && 'bg-warn/10',
        )}
      >
        <BugIcon className="size-3 shrink-0" aria-hidden />
        <span>Debug</span>
        <span className="truncate font-medium normal-case tracking-normal text-warn/80">
          · {method}
        </span>
      </button>

      {open &&
        pos &&
        panelStyle &&
        createPortal(
          <div
            ref={panelRef}
            id={panelId}
            role="tooltip"
            style={panelStyle}
            onMouseEnter={cancelClose}
            onMouseLeave={scheduleClose}
            className="fixed z-[200] rounded-lg border border-warn/35 bg-panel px-2.5 py-2 shadow-theme-xl ring-1 ring-warn/15 animate-auth-popover-in"
          >
            <p className="mb-1 flex items-center gap-1 text-[length:var(--fs-2xs)] font-semibold uppercase tracking-wide text-warn">
              <BugIcon className="size-3 shrink-0" aria-hidden />
              {method}
            </p>
            <p className="text-[length:var(--fs-2xs)] leading-relaxed text-ink3">{detail}</p>
          </div>,
          document.body,
        )}
    </footer>
  );
}
