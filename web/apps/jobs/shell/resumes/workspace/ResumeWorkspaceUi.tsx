import { type ReactNode, type RefObject, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { listFocusables } from '@linearbits/shared/ui/focusable';
import { cn } from '@/lib/utils/cn';
import '@jobs/design/components/jobsDialogs.css';
import './resume-workspace.css';
import './resume-studio.css';

const IS_MAC =
  typeof navigator !== 'undefined' &&
  /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent);

/** The platform's modifier: ⌘ on Apple devices, Ctrl elsewhere. */
const MOD_LABEL = IS_MAC ? '⌘' : 'Ctrl';

/** One key cap. Keys are spelled `Mod`, `Shift`, `Alt`, or a character. */
export function Kbd({ keys }: { keys: readonly string[] }) {
  return (
    <>
      {keys.map((key) => (
        <kbd key={key} className="resume-kbd">
          {key === 'Mod'
            ? MOD_LABEL
            : key === 'Shift'
              ? '⇧'
              : key === 'Alt'
                ? IS_MAC
                  ? '⌥'
                  : 'Alt'
                : key}
        </kbd>
      ))}
    </>
  );
}

/**
 * A modal shell for the workspace's dialogs: Escape closes, Tab stays inside,
 * focus returns to whatever opened it. Rendered inline (inside `.jobs-app`)
 * so the scoped styles apply.
 */
export function ResumeDialog({
  open,
  onClose,
  labelledBy,
  className,
  initialFocusRef,
  children,
}: {
  open: boolean;
  onClose: () => void;
  labelledBy: string;
  className?: string;
  initialFocusRef?: RefObject<HTMLElement | null>;
  children: ReactNode;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useLayoutEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    const target = initialFocusRef?.current ?? listFocusables(dialogRef.current!)[0];
    (target ?? dialogRef.current)?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      const own = dialogRef.current;
      const focused = document.activeElement?.closest('[aria-modal="true"]');
      // A question asked over this dialog answers its own keys.
      if (own && focused && !focused.contains(own) && !own.contains(focused)) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab' || !dialogRef.current) return;
      const focusable = listFocusables(dialogRef.current);
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!first || !last) {
        event.preventDefault();
        return;
      }
      // The focused control unmounted (Upload ⇄ Paste swaps the body): focus fell
      // to <body>, and the next Tab would leave the modal for the page behind it.
      const active = document.activeElement;
      if (!active || active === document.body) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
        return;
      }
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      if (previous?.isConnected) previous.focus();
    };
  }, [initialFocusRef, open]);

  if (!open) return null;
  const content = (
    <div
      data-hue="indigo"
      className="jobs-app jobs-dialog-backdrop fixed inset-0 z-[70] flex items-start justify-center p-4 pt-[min(10vh,5rem)]"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        tabIndex={-1}
        data-hue="indigo"
        className={cn(
          'jobs-app jobs-dialog max-h-[calc(100dvh-min(10vh,5rem)-1.5rem)] w-full overflow-y-auto overscroll-contain outline-none',
          className,
        )}
      >
        {children}
      </div>
    </div>
  );
  return typeof document === 'undefined' ? content : createPortal(content, document.body);
}

function quoteAttr(value: string): string {
  return value.replace(/["\\]/g, '\\$&');
}

/** Scrolls to, focuses and briefly highlights an editor field by its dotted path. */
export function flashResumeField(root: HTMLElement | null, fieldPath: string): boolean {
  if (!root) return false;
  const exact = root.querySelector<HTMLElement>(`[data-resume-field="${quoteAttr(fieldPath)}"]`);
  // Fall back to the nearest tagged ancestor path (`experience.0.bullets.2` → `experience.0`).
  let node = exact;
  if (!node) {
    const parts = fieldPath.split('.');
    while (!node && parts.length > 1) {
      parts.pop();
      node =
        root.querySelector<HTMLElement>(`[data-resume-field="${quoteAttr(parts.join('.'))}"]`) ??
        null;
    }
  }
  if (!node) {
    const section = fieldPath.split('.', 1)[0] ?? '';
    node = root.querySelector<HTMLElement>(`[data-resume-section="${quoteAttr(section)}"]`);
  }
  if (!node) return false;
  node.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
  const focusable = node.matches('input, textarea, select, button')
    ? node
    : (node.querySelector<HTMLElement>('input:not([disabled]), textarea:not([disabled])') ?? node);
  focusable.focus({ preventScroll: true });
  focusable.classList.remove('resume-field-flash');
  void focusable.offsetWidth;
  focusable.classList.add('resume-field-flash');
  window.setTimeout(() => focusable.classList.remove('resume-field-flash'), 1500);
  return true;
}
