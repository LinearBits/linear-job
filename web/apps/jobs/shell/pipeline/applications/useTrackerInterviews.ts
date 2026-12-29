import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { listInterviewEvents, type InterviewEvent } from '@jobs/shell/hub/auto-apply/autoApplyApi';
import { subscribeApplicationEvents } from './applicationEvents';

const NONE: InterviewEvent[] = [];

export function useInterviewChanges(enabled: boolean, refresh: () => void) {
  const runtime = useAppRuntime();
  useEffect(() => {
    if (!enabled) return;
    return subscribeApplicationEvents((event) => {
      if (
        event.kind === 'resync' ||
        event.change.status === 'interviewing' ||
        event.change.source === 'mail' ||
        event.change.source === 'interview'
      ) {
        refresh();
      }
    }, runtime);
  }, [enabled, refresh, runtime]);
}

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
  useInterviewChanges(enabled, query.refetch);
  return enabled ? (query.data ?? NONE) : NONE;
}
