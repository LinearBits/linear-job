import { useEffect, useRef } from 'react';
import { isTypingTarget } from '@jobs/lib/dom/typingTarget';

export interface ResumeShortcutHandlers {
  palette?: (() => void) | undefined;
  save?: (() => void) | undefined;
  exportPdf?: (() => void) | undefined;
  find?: (() => void) | undefined;
  focusMode?: (() => void) | undefined;
  snapshot?: (() => void) | undefined;
  /** Alt+1…9: the dock panels, in order. */
  sideTab?: ((index: number) => void) | undefined;
  help?: (() => void) | undefined;
}

/**
 * The editor's keyboard layer. Modifier shortcuts work anywhere in the
 * workspace (⌘S inside a textarea should still save); bare keys (`?`) stand
 * down while the user is typing. Disabled while any modal dialog is open.
 */
export function useResumeShortcuts(handlers: ResumeShortcutHandlers, enabled = true): void {
  const ref = useRef(handlers);
  ref.current = handlers;

  useEffect(() => {
    if (!enabled) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      const h = ref.current;
      const mod = event.metaKey || event.ctrlKey;
      const key = event.key.toLowerCase();
      const run = (fn: (() => void) | undefined) => {
        if (!fn) return false;
        event.preventDefault();
        fn();
        return true;
      };

      if (mod && !event.altKey) {
        if (key === '/' && run(h.palette)) return;
        if (key === 's' && event.shiftKey && run(h.snapshot)) return;
        if (key === 's' && !event.shiftKey && run(h.save)) return;
        if (key === 'e' && event.shiftKey && run(h.exportPdf)) return;
        if (key === 'f' && event.shiftKey && run(h.find)) return;
        if (key === '.' && run(h.focusMode)) return;
        return;
      }
      if (event.altKey && !mod && /^Digit[1-9]$/.test(event.code) && h.sideTab) {
        // On a Mac, Option+digit types a character (¡ ™ £ ¢ ∞): let it reach the field.
        if (isTypingTarget(event.target) && !/^\d$/.test(event.key)) return;
        event.preventDefault();
        h.sideTab(Number(event.code.slice(5)) - 1);
        return;
      }
      if (!mod && !event.altKey && event.key === '?' && !isTypingTarget(event.target)) {
        run(h.help);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [enabled]);
}
