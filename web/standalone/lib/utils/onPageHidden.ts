import { useEffect, useRef } from 'react';

interface PageHiddenInfo {
  /** `pagehide` — the document is going away — rather than a tab switch. */
  final: boolean;
}

export type PageHiddenHandler = (info: PageHiddenInfo) => void;

/**
 * Run `handler` whenever the page may be about to lose its chance to write:
 * on `pagehide` (`final: true`) and on `visibilitychange` → hidden
 * (`final: false`). Mobile background / tab hide often skips pagehide, so a
 * flush needs both; only a teardown-scoped action (abandoning a retry backoff)
 * keys on `final`. Returns a disposer; a no-op without a document.
 */
export function onPageHidden(handler: PageHiddenHandler): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return () => undefined;
  const onPageHide = (): void => handler({ final: true });
  const onVisibility = (): void => {
    if (document.visibilityState === 'hidden') handler({ final: false });
  };
  window.addEventListener('pagehide', onPageHide);
  document.addEventListener('visibilitychange', onVisibility);
  return () => {
    window.removeEventListener('pagehide', onPageHide);
    document.removeEventListener('visibilitychange', onVisibility);
  };
}

/** Hook form of {@link onPageHidden}: subscribed for the component's lifetime, latest handler wins. */
export function useOnPageHidden(handler: PageHiddenHandler): void {
  const handlerRef = useRef(handler);
  handlerRef.current = handler;
  useEffect(() => onPageHidden((info) => handlerRef.current(info)), []);
}
