import { useQuery } from '@tanstack/react-query';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { listInterviewEvents, type InterviewEvent } from '@jobs/shell/hub/auto-apply/autoApplyApi';

const NONE: InterviewEvent[] = [];

/**
 * Interview events (including handled ones) for the tracker's stats and
 * upcoming-interview pills. Private: callers pass false while impersonating.
 * A failed read leaves the tracker on its stage-only numbers.
 */
export function useTrackerInterviews(enabled: boolean): InterviewEvent[] {
  const runtime = useAppRuntime();
  const query = useQuery(
    {
      queryKey: ['jobs', 'tracker-interviews'],
      queryFn: async () => {
        const list = await listInterviewEvents(true);
        return Array.isArray(list) ? list : NONE;
      },
      enabled,
      staleTime: 0,
    },
    runtime.queryClient,
  );
  return enabled ? (query.data ?? NONE) : NONE;
}
