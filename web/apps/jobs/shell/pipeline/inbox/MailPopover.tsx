import { useEffect, useId, useLayoutEffect, useRef, type ReactNode } from 'react';
import { cn } from '@/lib/utils/cn';

/**
 * A small anchored panel for one toolbar button: opens under its trigger,
 * takes focus, and closes on Escape or a press outside, handing focus back.
 */
export function MailPopover({
  open,
  onClose,
  trigger,
  label,
  align = 'left',
  className,
  children,
}: {
  open: boolean;
  onClose: () => void;
  /** Renders the trigger; spread the props onto the button. */
  trigger: (props: { 'aria-expanded': boolean; 'aria-controls': string }) => ReactNode;
  label: string;
  align?: 'left' | 'right';
  className?: string;
  children: ReactNode;
}) {
  const id = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const wasOpen = useRef(false);

  useEffect(() => {
    if (open) {
      const first = panelRef.current?.querySelector<HTMLElement>(
        'button:not(:disabled), input, select, textarea, [tabindex="0"]',
      );
      (first ?? panelRef.current)?.focus();
    } else if (wasOpen.current) {
      rootRef.current?.querySelector<HTMLElement>('[aria-controls]')?.focus();
    }
    wasOpen.current = open;
  }, [open]);

  // Anchored to its trigger, a 20rem panel ran off a phone's edge (Settings
  // opened 80px past the left), and an inbox column cuts off what leaves it.
  // Nudge it back inside whichever is narrower.
  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!open || !panel) return;
    panel.style.transform = '';
    const rect = panel.getBoundingClientRect();
    const margin = 8;
    const column = panel.closest('.mx-col')?.getBoundingClientRect();
    const viewport = document.documentElement.clientWidth || window.innerWidth;
    const right = Math.min(viewport, column?.right ?? viewport) - margin;
    const left = Math.max(0, column?.left ?? 0) + margin;
    let dx = 0;
    if (rect.right > right) dx = right - rect.right;
    if (rect.left + dx < left) dx = left - rect.left;
    if (dx !== 0) panel.style.transform = `translateX(${Math.round(dx)}px)`;
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
      }
    };
    const onPointer = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) onClose();
    };
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('pointerdown', onPointer);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('pointerdown', onPointer);
    };
  }, [open, onClose]);

  return (
    <div ref={rootRef} className="relative">
      {trigger({ 'aria-expanded': open, 'aria-controls': id })}
      {open ? (
        <div
          ref={panelRef}
          id={id}
          role="dialog"
          aria-label={label}
          tabIndex={-1}
          className={cn('mx-pop', align === 'right' ? 'right-0' : 'left-0', className)}
        >
          {children}
        </div>
      ) : null}
    </div>
  );
}
