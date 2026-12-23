import { useQuery } from '@tanstack/react-query';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { loadCompanyRadar } from '@jobs/lib/radar/radarIndex';

export function useCompanyRadar() {
  const { queryClient } = useAppRuntime();
  const query = useQuery(
    {
      queryKey: ['jobs', 'companyRadar'],
      queryFn: () => loadCompanyRadar(),
      staleTime: Infinity,
    },
    queryClient,
  );
  return {
    dataset: query.data ?? null,
    error: query.isError ? 'The company list couldn’t load.' : '',
    retry: () => {
      void query.refetch();
    },
  };
}
