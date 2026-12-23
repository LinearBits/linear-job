import { useQuery } from '@tanstack/react-query';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { listEventTypes, type CalendlyEventType } from '@/platform/api/calendlyApi';

type LinksState =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'ready'; links: CalendlyEventType[] };

export function useBookingLinks() {
  const runtime = useAppRuntime();
  const query = useQuery(
    {
      queryKey: ['jobs', 'booking-links'],
      queryFn: async () => {
        const types = await listEventTypes();
        if (!types) throw new Error('booking-links-load-failed');
        return types.filter(
          (type) => type.status === 'active' && type.linkEnabled && type.publicToken?.trim(),
        );
      },
      staleTime: 0,
    },
    runtime.queryClient,
  );

  const state: LinksState =
    query.isPending || query.isFetching
      ? { status: 'loading' }
      : query.isError
        ? { status: 'error' }
        : { status: 'ready', links: query.data };

  function retry() {
    void query.refetch();
  }

  return { state, retry };
}
