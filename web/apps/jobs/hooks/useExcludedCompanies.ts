import { useMemo } from 'react';
import { accountQuery, platformData, useAccountQuery } from '@/platform/api/query/accountQuery';
import { platformFetchResult } from '@jobs/platform/api/platformClient';
import { useSignedIn } from './useSignedIn';

const excludedCompanies = accountQuery(['jobs', 'excluded-companies'], async () => {
  const data = await platformData(
    platformFetchResult<{ companies: string[] }>('/api/jobs/companies/excluded'),
  );
  return data?.companies ?? [];
});

/**
 * The directory slugs of the employers on the member's "Excluded companies"
 * list. The server matches the names, so every list leaves out the same ones.
 */
export function useExcludedCompanies(): ReadonlySet<string> {
  const { data } = useAccountQuery(useSignedIn() ? excludedCompanies : null);
  return useMemo(() => new Set(data), [data]);
}
