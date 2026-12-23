import { useCallback, type Dispatch, type SetStateAction } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { listCompanyWatches, type CompanyWatchRecord } from '@jobs/shell/jobs/data/featuresApi';

const WATCHES_KEY = ['jobs', 'companyWatches'] as const;

/**
 * The account's company watches: null until they load (signed in only), with
 * `failed` set when the read did not answer and `retry` to read again.
 */
export function useCompanyWatches(signedIn: boolean) {
  const { queryClient } = useAppRuntime();
  const query = useQuery(
    {
      // Alerts are an account feature: a guest would only collect a 401.
      queryKey: WATCHES_KEY,
      enabled: signedIn,
      staleTime: 0,
      queryFn: async () => {
        const rows = await listCompanyWatches();
        if (!rows) throw new Error('Company watches unavailable');
        return rows;
      },
    },
    queryClient,
  );
  const setWatches: Dispatch<SetStateAction<CompanyWatchRecord[] | null>> = useCallback(
    (next) => {
      queryClient.setQueryData<CompanyWatchRecord[] | null>(WATCHES_KEY, (previous) =>
        typeof next === 'function' ? next(previous ?? null) : next,
      );
    },
    [queryClient],
  );
  return {
    watches: signedIn ? (query.data ?? null) : null,
    setWatches,
    failed: signedIn && query.isError,
    retry: () => {
      void query.refetch();
    },
  };
}
