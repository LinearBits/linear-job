import { useCallback, useEffect, useState } from 'react';
import { useLatestRequest } from './host';
import { fetchJobsKpis, type JobsKpis } from './jobsAdminApi';

export type JobsHealth = {
  kpis: JobsKpis | null;
  loading: boolean;
  error: string;
  /** Re-reads KPIs without the page-level reload, after a panel changes a count. */
  refresh: () => void;
};

/**
 * Reads Jobs platform KPIs once so the overview and module header tab badges
 * stay in sync without duplicate fetches.
 */
export function useJobsHealth(reload: number): JobsHealth {
  const request = useLatestRequest();
  const [nonce, setNonce] = useState(0);
  const [state, setState] = useState<Omit<JobsHealth, 'refresh'>>({
    kpis: null,
    loading: true,
    error: '',
  });

  useEffect(() => {
    const id = request.begin();
    setState((current) => ({ ...current, loading: true }));
    void fetchJobsKpis().then((kpis) => {
      if (!request.isLatest(id)) return;
      setState((current) => ({
        kpis: kpis.ok ? kpis.data : current.kpis,
        loading: false,
        error: kpis.ok ? '' : kpis.error,
      }));
    });
  }, [nonce, reload, request]);

  const refresh = useCallback(() => setNonce((n) => n + 1), []);
  return { ...state, refresh };
}
