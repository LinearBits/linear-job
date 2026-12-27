import { useQuery } from '@tanstack/react-query';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import {
  getAnalyticsFunnel,
  getPipelineNudges,
  type SearchFunnelAnalytics,
} from '@jobs/shell/jobs/data/featuresApi';

/** The 90-day search funnel and due follow-up nudges, for the tracker's insights popover. */
export function usePipelineIntel(signedIn: boolean): {
  funnel: SearchFunnelAnalytics | null;
  nudges: number;
} {
  const runtime = useAppRuntime();
  const query = useQuery(
    {
      queryKey: ['jobs', 'pipeline-intel'],
      queryFn: async () => {
        const [fRes, nRes] = await Promise.allSettled([
          getAnalyticsFunnel(90),
          getPipelineNudges(),
        ]);
        const n = nRes.status === 'fulfilled' ? nRes.value : null;
        return {
          funnel: fRes.status === 'fulfilled' ? (fRes.value ?? null) : null,
          nudges: (n?.reminders.length ?? 0) + (n?.staleApplications.length ?? 0),
        };
      },
      enabled: signedIn,
      staleTime: 0,
    },
    runtime.queryClient,
  );
  if (!signedIn) return { funnel: null, nudges: 0 };
  return query.data ?? { funnel: null, nudges: 0 };
}
