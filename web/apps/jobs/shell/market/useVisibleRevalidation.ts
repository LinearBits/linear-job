import { useCallback, useEffect, useRef } from 'react';

export function useVisibleRevalidation(
  refreshAfterMs: number,
  onRefresh: () => void,
  enabled = true,
): () => void {
  const lastReadAt = useRef(Date.now());
  const refreshRef = useRef(onRefresh);
  refreshRef.current = onRefresh;
  const markRead = useCallback(() => {
    lastReadAt.current = Date.now();
  }, []);

  useEffect(() => {
    if (!enabled) return;
    const revalidate = () => {
      if (document.visibilityState !== 'visible') return;
      if (Date.now() - lastReadAt.current < refreshAfterMs) return;
      markRead();
      refreshRef.current();
    };
    const timer = window.setInterval(revalidate, Math.min(60_000, refreshAfterMs));
    window.addEventListener('focus', revalidate);
    document.addEventListener('visibilitychange', revalidate);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', revalidate);
      document.removeEventListener('visibilitychange', revalidate);
    };
  }, [enabled, markRead, refreshAfterMs]);

  return markRead;
}
