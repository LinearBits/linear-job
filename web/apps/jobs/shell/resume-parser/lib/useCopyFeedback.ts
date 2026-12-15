import { useCallback, useEffect, useRef, useState } from 'react';

export type CopyState = 'idle' | 'copied' | 'error';

/**
 * Copies text to the clipboard and reports how it went (the copy also resolves
 * to whether it worked). "copied" falls back to "idle" after `resetMs`; the
 * timer is dropped on unmount and on the next copy.
 */
export function useCopyFeedback(
  resetMs = 1800,
): readonly [CopyState, (text: string) => Promise<boolean>, () => void] {
  const [state, setState] = useState<CopyState>('idle');
  const timer = useRef<number | undefined>(undefined);
  const alive = useRef(true);

  const clearTimer = useCallback(() => {
    window.clearTimeout(timer.current);
    timer.current = undefined;
  }, []);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      clearTimer();
    };
  }, [clearTimer]);

  const copy = useCallback(
    async (text: string) => {
      clearTimer();
      try {
        await navigator.clipboard.writeText(text);
        if (!alive.current) return true;
        // An overlapping copy may have settled first and started its own timer.
        clearTimer();
        setState('copied');
        timer.current = window.setTimeout(() => setState('idle'), resetMs);
        return true;
      } catch {
        if (!alive.current) return false;
        clearTimer();
        setState('error');
        return false;
      }
    },
    [clearTimer, resetMs],
  );

  const reset = useCallback(() => {
    clearTimer();
    setState('idle');
  }, [clearTimer]);

  return [state, copy, reset] as const;
}
