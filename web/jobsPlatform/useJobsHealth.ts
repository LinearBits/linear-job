import { useCallback, useEffect, useState } from 'react';
import { useLatestRequest } from './host';
import { fetchJobsKpis, fetchWorkerStatus, type JobsKpis, type WorkerLoop } from './jobsAdminApi';

export type JobsHealth = {
  kpis: JobsKpis | null;
  /** Null when the worker status could not be read (not the same as no loops). */
  loops: WorkerLoop[] | null;
  loading: boolean;
  error: string;
  /** Re-reads both without the page-level reload, after a panel changes a count. */
  refresh: () => void;
};

/**
 * The KPI payload and the poll loops, read together: the overview renders them
 * and the module header turns them into tab badges, so one read serves both.
 */
export function useJobsHealth(reload: number): JobsHealth {
  const request = useLatestRequest();
  const [nonce, setNonce] = useState(0);
  const [state, setState] = useState<Omit<JobsHealth, 'refresh'>>({
    kpis: null,
    loops: null,
    loading: true,
    error: '',
  });

  useEffect(() => {
    const id = request.begin();
    setState((current) => ({ ...current, loading: true }));
    void Promise.all([fetchJobsKpis(), fetchWorkerStatus()]).then(([kpis, loops]) => {
      if (!request.isLatest(id)) return;
      setState((current) => ({
        kpis: kpis.ok ? kpis.data : current.kpis,
        loops: loops.ok ? loops.data : null,
        loading: false,
        error: kpis.ok ? '' : kpis.error,
      }));
    });
  }, [nonce, reload, request]);

  const refresh = useCallback(() => setNonce((n) => n + 1), []);
  return { ...state, refresh };
}
