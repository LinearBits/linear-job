import { useCallback, useEffect, useState } from 'react';
import { listResumeMatches, type ResumeJobMatchRow } from '@jobs/shell/jobs/data/jobsApi';

export const MATCHES_LIMIT = 20;
const POLL_MS = 1500;
const POLL_MAX_MS = 20_000;

/**
 * - `scoring`: the board is still scoring this résumé (polled).
 * - `slow`: scoring outlasted the poll window; the user can check again.
 * - `unavailable`: the match service did not answer.
 */
export type ResumeMatchesPhase = 'loading' | 'scoring' | 'slow' | 'ready' | 'unavailable';

/**
 * Catalog-wide matches for one saved résumé: polls while board scoring is
 * pending, then stops. Changing résumé or calling `retry` starts a fresh window.
 */
export function useResumeMatches(resumeId: string | null): {
  phase: ResumeMatchesPhase;
  rows: ResumeJobMatchRow[];
  retry: () => void;
} {
  const [phase, setPhase] = useState<ResumeMatchesPhase>('loading');
  const [rows, setRows] = useState<ResumeJobMatchRow[]>([]);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    if (!resumeId) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const startedAt = Date.now();
    setPhase('loading');
    setRows([]);

    const poll = async () => {
      const page = await listResumeMatches(resumeId, { limit: MATCHES_LIMIT }).catch(() => null);
      if (!alive) return;
      if (!page) {
        setPhase('unavailable');
        return;
      }
      if (page.scoring === 'pending') {
        if (Date.now() - startedAt >= POLL_MAX_MS) {
          setPhase('slow');
          return;
        }
        setPhase('scoring');
        timer = setTimeout(() => void poll(), POLL_MS);
        return;
      }
      setRows(page.matches ?? []);
      setPhase('ready');
    };

    void poll();
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
    };
  }, [resumeId, nonce]);

  const retry = useCallback(() => setNonce((n) => n + 1), []);
  return { phase, rows, retry };
}
