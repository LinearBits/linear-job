import { useQuery } from '@tanstack/react-query';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { fetchBillingMe, isBillingMeHidden } from '@linearbits/shared/billing/api';
import { DAILY_JOBS_METER, useDailyJobLimit } from '@jobs/platform/api/dailyJobLimitSignal';

export interface DailyJobsLeft {
  left: number;
  limit: number;
}

/** Jobs a capped plan can still add today; null when unlimited or unknown. */
export function useDailyJobsLeft(signedIn: boolean): DailyJobsLeft | null {
  const { queryClient } = useAppRuntime();
  const refused = useDailyJobLimit() !== null;
  const query = useQuery(
    {
      queryKey: ['jobs', 'dailyJobsLeft'],
      enabled: signedIn,
      staleTime: 0,
      gcTime: 0,
      queryFn: async (): Promise<DailyJobsLeft | null> => {
        try {
          const me = await fetchBillingMe();
          if (!me || isBillingMeHidden(me)) return null;
          const limit = me.limits?.[DAILY_JOBS_METER];
          const left = me.balances?.[DAILY_JOBS_METER];
          if (limit === undefined || left === undefined || limit < 0 || left < 0) return null;
          return { left, limit };
        } catch {
          // The server still enforces the limit; the count is only a hint.
          return null;
        }
      },
    },
    queryClient,
  );
  const value = signedIn ? (query.data ?? null) : null;
  return value && refused ? { ...value, left: 0 } : value;
}
