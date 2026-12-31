import { useEffect, useRef } from 'react';

function isFocusableNavigationControl(element: HTMLElement) {
  return (
    element.isConnected &&
    element.getClientRects().length > 0 &&
    !element.closest('[inert], [hidden], [aria-hidden="true"]')
  );
}

export function useNavigationFocusHandoff(group: string, targets: readonly string[]) {
  const lastControl = useRef<HTMLElement | null>(null);
  const previousTargets = useRef(targets);

  useEffect(() => {
    const rememberFocus = (event: FocusEvent) => {
      const el = event.target;
      lastControl.current = el instanceof HTMLElement && el.closest(group) ? el : null;
    };
    const clearOutside = (event: PointerEvent) => {
      if (event.target instanceof Element && !event.target.closest(group))
        lastControl.current = null;
    };
    document.addEventListener('focusin', rememberFocus);
    document.addEventListener('pointerdown', clearOutside, true);
    return () => {
      document.removeEventListener('focusin', rememberFocus);
      document.removeEventListener('pointerdown', clearOutside, true);
    };
  }, [group]);

  useEffect(() => {
    if (targets === previousTargets.current) return;
    previousTargets.current = targets;
    const frame = requestAnimationFrame(() => {
      const prior = lastControl.current;
      if (!prior || isFocusableNavigationControl(prior)) return;
      if (
        document.activeElement &&
        document.activeElement !== document.body &&
        document.activeElement !== prior
      )
        return;
      for (const selector of targets) {
        const next = Array.from(document.querySelectorAll<HTMLElement>(selector)).find(
          isFocusableNavigationControl,
        );
        if (next) {
          next.focus({ preventScroll: true });
          return;
        }
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [targets]);
}
