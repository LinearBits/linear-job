import { useCallback, useEffect, useState } from 'react';
import { useJobsUiPrefs } from '@jobs/hooks/useJobsUiPrefs';
import type { JobSummary } from '@jobs/shell/jobs/data/jobsApi';
import type { JobStats } from '@jobs/lib/types/jobTypes';
import type { DirectoryCompany } from '@jobs/shell/companies/companyDirectoryApi';
import { loadCompanyRadar, loadRadarWatchlist } from '@jobs/lib/radar/radarIndex';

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

const TOP_COMPANIES = 8;
const NO_MATCHES: Readonly<Record<string, number>> = {};
const NO_SAVED: ReadonlySet<string> = new Set();

type DiscoverSlot<T> = { status: 'loading' } | { status: 'ready'; data: T } | { status: 'error' };

export interface HomeDiscoverData {
  stats: JobStats | null;
  newest: DiscoverSlot<JobSummary[]>;
  companies: DiscoverSlot<{ items: DirectoryCompany[]; total: number }>;
  matches: Readonly<Record<string, number>>;
  savedJobIds: ReadonlySet<string>;
  saveRole: ((job: JobSummary) => Promise<string | null>) | null;
  retry: () => void;
}

/**
 * Zero-Crawl Home discovery hook: reads the static 2,325-employer Company Radar
 * bundle client-side (zero central catalog requests or 404s).
 */
export function useHomeDiscover(_opts: {
  resumeId?: string | null;
  onSaved?: () => void;
} = {}): HomeDiscoverData {
  const { prefs } = useJobsUiPrefs();
  const hiddenKey = prefs.hiddenCompanies.join('\n');
  const [attempt, setAttempt] = useState(0);
  const [stats, setStats] = useState<JobStats | null>(null);
  const [companies, setCompanies] = useState<HomeDiscoverData['companies']>({
    status: 'loading',
  });

  useEffect(() => {
    let live = true;
    const hidden = new Set(hiddenKey ? hiddenKey.split('\n') : []);
    const watched = new Set(loadRadarWatchlist());
    void loadCompanyRadar()
      .then((dataset) => {
        if (!live) return;
        const prioritized = [
          ...dataset.companies.filter((c) => watched.has(c.s)),
          ...dataset.companies.filter((c) => !watched.has(c.s)),
        ]
          .filter((c) => !hidden.has(c.n.trim().toLowerCase()))
          .slice(0, TOP_COMPANIES)
          .map<DirectoryCompany>((c) => ({
            id: c.s,
            name: c.n,
            slug: c.s,
            logoUrl: '',
            openRoles: 0,
            newRoles7d: 0,
            topRoles: [],
            remoteShare: 0,
            hasProfile: false,
          }));
        setStats({
          newToday: 0,
          updatedToday: 0,
          activeTotal: dataset.count,
          highGhost: 0,
        });
        setCompanies({ status: 'ready', data: { items: prioritized, total: dataset.count } });
      })
      .catch(() => {
        if (live) setCompanies({ status: 'error' });
      });
    return () => {
      live = false;
    };
  }, [attempt, hiddenKey]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return {
    stats,
    newest: { status: 'ready', data: [] },
    companies,
    matches: NO_MATCHES,
    savedJobIds: NO_SAVED,
    saveRole: null,
    retry,
  };
}
