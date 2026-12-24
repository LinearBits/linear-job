import { useMemo } from 'react';
import { useJobsUiPrefs } from '@jobs/hooks/useJobsUiPrefs';
import { useCompanyRadar } from '@jobs/hooks/useCompanyRadar';
import { useExcludedCompanies } from '@jobs/hooks/useExcludedCompanies';
import { useRadarWatchlist } from '@jobs/hooks/useRadarWatchlist';
import type { JobSummary } from '@jobs/shell/jobs/data/jobsApi';

/**
 * One tile per role: kept as a pure helper for callers & tests.
 */
export function distinctRoles(jobs: readonly JobSummary[], limit: number): JobSummary[] {
  const seen = new Set<string>();
  const out: JobSummary[] = [];
  for (const job of jobs) {
    const key = `${(job.companySlug || job.companyName).trim().toLowerCase()}\u0000${job.title
      .trim()
      .toLowerCase()
      .replace(/\s+/g, ' ')}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(job);
    if (out.length >= limit) break;
  }
  return out;
}

export function useHomeDiscover() {
  const { dataset, error, retry } = useCompanyRadar();
  const { prefs } = useJobsUiPrefs();
  const excluded = useExcludedCompanies();
  const pinned = useRadarWatchlist().pins.join('\n');
  const hiddenKey = prefs.hiddenCompanies.join('\n');
  const groups = useMemo(() => {
    const hidden = new Set(hiddenKey.split('\n').map((name) => name.trim().toLowerCase()));
    const companies =
      dataset?.companies.filter(
        (c) => !excluded.has(c.s) && !hidden.has(c.n.trim().toLowerCase()),
      ) ?? [];
    const pins = new Set(pinned.split('\n'));
    const watching = companies.filter((c) => pins.has(c.s));
    const others = companies.filter((c) => !pins.has(c.s));
    return {
      watching,
      companies,
      featured: [...watching, ...others].slice(0, 8),
    };
  }, [dataset, excluded, pinned, hiddenKey]);
  return { ...groups, total: dataset?.count, error, retry };
}

export type HomeDiscoverData = ReturnType<typeof useHomeDiscover>;
