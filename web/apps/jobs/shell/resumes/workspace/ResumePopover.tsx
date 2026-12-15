import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import { listFocusables } from '@linearbits/shared/ui/focusable';
import { useAnchoredPopover } from '@linearbits/shared/ui/useAnchoredPopover';
import { cn } from '@/lib/utils/cn';
import type { JobsHue } from '@jobs/design/jobsHue';
import { useJobsDensity } from '@jobs/shell/layout/useJobsDensity';

export interface ResumePopoverTriggerProps {
  ref: RefObject<HTMLButtonElement | null>;
  type: 'button';
  'aria-expanded': boolean;
  'aria-haspopup': 'dialog';
  onClick: () => void;
}

/**
 * The studio's one anchored popover: any trigger (a ring, a pill, the résumé
 * switcher), a panel portalled to `<body>` inside a `.jobs-app` host so the
 * scoped styles and the hue apply. Opening moves focus into the panel; Escape
 * or tabbing out closes it and hands focus back to the trigger.
 */
export function ResumePopover({
  label,
  trigger,
  children,
  width = 320,
  align = 'right',
  hue = 'indigo',
  open: controlledOpen,
  onOpenChange,
  className,
}: {
  /** The panel's accessible name. */
  label: string;
  trigger: (props: ResumePopoverTriggerProps) => ReactNode;
  /** `close()` hands focus back to the trigger; `close(false)` leaves it where the action put it. */
  children: (close: (restoreFocus?: boolean) => void) => ReactNode;
  width?: number;
  align?: 'left' | 'right' | 'center';
  hue?: JobsHue;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  className?: string;
}) {
  const [ownOpen, setOwnOpen] = useState(false);
  const open = controlledOpen ?? ownOpen;
  const onOpenChangeRef = useRef(onOpenChange);
  onOpenChangeRef.current = onOpenChange;
  const setOpen = useCallback((next: boolean) => {
    setOwnOpen(next);
    onOpenChangeRef.current?.(next);
  }, []);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const density = useJobsDensity();

  const close = useCallback(
    (restoreFocus = true) => {
      setOpen(false);
      if (restoreFocus) window.requestAnimationFrame(() => triggerRef.current?.focus());
    },
    [setOpen],
  );
  const dismiss = useCallback(() => close(false), [close]);
  const { panelRef, pos, panelStyle } = useAnchoredPopover({
    open,
    onClose: dismiss,
    anchorRef: triggerRef,
    align,
    placement: 'below',
    panelWidth: width,
    gap: 6,
  });
  const placed = open && pos !== null;

  useEffect(() => {
    if (!placed) return;
    const panel = panelRef.current;
    if (!panel || panel.contains(document.activeElement)) return;
    const target =
      panel.querySelector<HTMLElement>('[data-autofocus]') ?? listFocusables(panel)[0] ?? panel;
    target.focus({ preventScroll: true });
  }, [panelRef, placed]);

  const onPanelKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    if (event.key !== 'Tab' || !panelRef.current) return;
    const focusables = listFocusables(panelRef.current);
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (
      !first ||
      (event.shiftKey && document.activeElement === first) ||
      (!event.shiftKey && document.activeElement === last)
    ) {
      event.preventDefault();
      close();
    }
  };

  return (
    <>
      {trigger({
        ref: triggerRef,
        type: 'button',
        'aria-expanded': open,
        'aria-haspopup': 'dialog',
        onClick: () => setOpen(!open),
      })}
      {placed && panelStyle
        ? createPortal(
            <div className="jobs-app" data-density={density} data-hue={hue}>
              <div
                ref={panelRef}
                role="dialog"
                aria-label={label}
                tabIndex={-1}
                data-surface="resumes"
                data-jobs-popover=""
                onKeyDown={onPanelKeyDown}
                style={{ ...panelStyle, width: `min(${width}px, calc(100vw - 16px))` }}
                className={cn(
                  'resume-pop fixed z-[60] flex flex-col overflow-y-auto overscroll-contain rounded-2xl border border-edge bg-panel text-ink shadow-theme-xl outline-none [scrollbar-width:thin]',
                  className,
                )}
              >
                {children(close)}
              </div>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
