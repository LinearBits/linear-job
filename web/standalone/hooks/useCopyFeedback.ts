import { useCallback, useEffect, useRef, useState } from 'react';
import { copyText } from '@/platform/clipboard';

export function useKeyedCopyFeedback<K>(durationMs = 1_800) {
  const [copiedKey, setCopiedKey] = useState<K | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const reset = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setCopiedKey(null);
  }, []);

  const markCopied = useCallback(
    (key: K) => {
      if (timerRef.current !== null) clearTimeout(timerRef.current);
      setCopiedKey(key);
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        setCopiedKey(null);
      }, durationMs);
    },
    [durationMs],
  );

  const copy = useCallback(
    async (key: K, text: string) => {
      const ok = await copyText(text);
      if (!ok) return false;
      markCopied(key);
      return true;
    },
    [markCopied],
  );

  useEffect(() => () => reset(), [reset]);

  return { copiedKey, copy, markCopied, reset };
}

export function useCopyFeedback(durationMs = 1_800) {
  const keyed = useKeyedCopyFeedback<true>(durationMs);
  const { copy: copyKey, markCopied: markKeyCopied } = keyed;
  const copy = useCallback((text: string) => copyKey(true, text), [copyKey]);
  const markCopied = useCallback(() => markKeyCopied(true), [markKeyCopied]);
  return { copied: keyed.copiedKey !== null, copy, markCopied, reset: keyed.reset };
}
