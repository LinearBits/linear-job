import { useCallback, useEffect, useRef, useState } from 'react';
import { platformFetchResult } from '@jobs/platform/api/platformClient';
import { isLocalId } from '@jobs/lib/persistence/localId';
import type { ResumeJobMatchRow, ResumeMatchesPage } from '@jobs/shell/jobs/data/jobsApi';

type Ranking = {
  phase: 'idle' | 'dirty' | 'loading' | 'ready' | 'connect' | 'error';
  rows: ResumeJobMatchRow[];
  message?: string;
};
export type StudioMatches = Ranking & { rank: () => void };

const empty: Ranking = { phase: 'idle', rows: [] };
const failed: Ranking = {
  phase: 'error',
  rows: [],
  message: 'Couldn’t rank jobs. Please try again.',
};

/** One explicit request shared by the editor button and dock. Switching
 * panels keeps the results. Changing the saved version invalidates them. */
export function useResumeMatches(
  id: string | null,
  version: string,
  dirty: boolean,
): StudioMatches {
  const key = id && !isLocalId(id) && !dirty ? `${id}:${version}` : null;
  const [result, setResult] = useState<{ key: string; ranking: Ranking } | null>(null);
  const active = useRef<AbortController | null>(null);
  useEffect(() => {
    setResult(null);
    return () => {
      active.current?.abort();
      active.current = null;
    };
  }, [key]);

  const rank = useCallback(async () => {
    if (!key || !id || active.current) return;
    const controller = new AbortController();
    active.current = controller;
    const apply = (ranking: Ranking, retainRows = false) => {
      if (active.current !== controller) return;
      setResult((previous) => ({
        key,
        ranking:
          retainRows && previous?.key === key
            ? { ...ranking, rows: previous.ranking.rows }
            : ranking,
      }));
    };
    apply({ phase: 'loading', rows: [] }, true);
    try {
      const res = await platformFetchResult<ResumeMatchesPage>(
        `/api/jobs/resumes/${encodeURIComponent(id)}/matches`,
        { method: 'POST', signal: controller.signal, timeoutMs: 45_000 },
      );
      if (!res.ok) {
        if (res.status === 412) apply({ phase: 'connect', rows: [] });
        else if (res.status === 422)
          apply({ ...failed, message: 'Add skills or experience to your résumé first.' });
        else if (res.status === 403)
          apply({ ...failed, message: 'This account doesn’t have access to résumé AI.' });
        else apply(failed, !res.status || res.status >= 500 || res.status === 429);
        return;
      }
      const page = res.data;
      if (
        page?.resumeId !== id ||
        page.scoring !== 'ready' ||
        !Array.isArray(page.matches) ||
        !page.matches.every(
          (row) =>
            row?.job?.id &&
            row.match?.scorerVersion === 'llm-v1' &&
            Number.isFinite(row.match.score),
        )
      ) {
        apply(failed);
        return;
      }
      apply({ phase: 'ready', rows: page.matches });
    } catch {
      apply(failed, true);
    } finally {
      if (active.current === controller) active.current = null;
    }
  }, [key, id]);

  const ranking = result?.key === key ? result.ranking : empty;
  return { ...ranking, phase: dirty ? 'dirty' : ranking.phase, rank };
}
